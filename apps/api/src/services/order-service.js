// Cart, quote, place order, order reads, cancel, approve, reject and price acceptance (D-0116; PRD 10.5, 12.1, 12.2).
//  - The cart holds what the customer wants; prices are always worked out fresh. A quote prices it and is good for 15 minutes.
//  - Placing an order needs an unused, unexpired quote with the right hash and the same prices now; the order is PENDING_APPROVAL and is
//    never auto-approved. No stock is reserved or deducted here: stock is deducted once, after approval and verified payment.
//  - Super Admin or General Manager approve or reject. At approval prices are re-read; unchanged -> PAYMENT_PENDING, changed -> CONFIRMED
//    with pendingPrice that the customer must accept first (PRD 10.5).
//  - Every change writes the order, its status history, the audit event and the stored idempotent answer in one transaction.
import crypto from 'node:crypto';
import { Long, ObjectId } from 'mongodb';
import { ApiError, orderRules as rules, billingAddressOf } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { CUSTOMER_PROFILES } from '../db/customers.js';
import { executeIdempotent, parseIdempotencyKey, requestHash } from '../db/idempotency.js';
import { INVENTORY_BALANCES, LOCATION_CODE } from '../db/inventory.js';
import { CARTS, COUNTERS, ORDER_NUMBER_PREFIX, ORDER_QUOTES, ORDERS } from '../db/orders.js';
import { INVOICES } from '../db/invoices.js';
import { CASH_HOLDS, PAYMENTS, STOCK_EXCEPTIONS } from '../db/payments.js';
import { decodeCursor } from './onboarding-service.js';
import { parseLimit } from './session-service.js';
import { contains, searchText } from './search-text.js';
import { postSale } from './ledger-posting.js';
import { indiaDay } from './ledger-service.js';

export const QUOTE_TTL_MS = 15 * 60 * 1000;
const QUOTE_KEEP_MS = 24 * 60 * 60 * 1000;
const NOT_PAID = [null, undefined, 'CREATED', 'PENDING', 'FAILED', 'CANCELLED'];
// Money that was never received or has all gone back: such an order is only cancelled (or, once collected, closed).
const MONEY_GONE = ['REFUNDED', 'CASH_REVERSED'];
const invoicedAlready = () =>
  conflict('ORDER_INVOICED', 'An invoice has been issued for this order, so it cannot be changed. Cancel it and place a new one.');
// Cancelling an order that was invoiced but not paid cancels the invoice too; its number stays used (D-0336).
const cancelInvoice = (db, session, order, at) =>
  order.invoiceId && order.paymentStatus !== 'REFUNDED'
    ? db.collection(INVOICES).updateOne({ _id: order.invoiceId }, { $set: { cancelledAt: at } }, { session })
    : null;

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const validation = (errors) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', { meta: { errors } });
const conflict = (code, detail, meta) => new ApiError(409, code, 'Not allowed', detail, meta ? { meta } : undefined);
const stale = () =>
  new ApiError(412, 'VERSION_MISMATCH', 'Record changed', 'This order was changed by someone else. Reload and try again.');
const oidOf = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);
const L = (n) => Long.fromBigInt(BigInt(n));
const big = (v) => (typeof v === 'bigint' ? v : BigInt(Long.isLong(v) ? v.toString() : v));
const iso = (d) => (d ? new Date(d).toISOString() : undefined);
const sha256 = (t) => crypto.createHash('sha256').update(t).digest('hex');
const actorDoc = (a) => ({ id: String(a.id), role: a.role, fullName: a.fullName });
const actorRes = (a) => (a ? { id: String(a.id), displayName: a.fullName } : undefined);

const microText = (m) => {
  const v = big(m);
  const whole = v / 1_000_000n;
  const frac = String(v % 1_000_000n)
    .padStart(6, '0')
    .replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : String(whole);
};

// The Marketing record scope the engine returned: onboarded by me AND an assigned PIN code. null means everything.
export function marketingQuery(scope) {
  if (scope === null || scope === undefined) return {};
  const filters = (Array.isArray(scope) ? scope : [[scope]]).flatMap((g) => (Array.isArray(g) ? g : [g]));
  for (const f of filters) if (f?.kind !== 'marketingScope') throw new TypeError(`unexpected scope filter ${String(f?.kind)}`);
  if (filters.length === 0) return {};
  if (filters.length > 1) throw new TypeError('more than one scope filter is not supported');
  const owner = oidOf(String(filters[0].onboardedBy));
  const pins = (filters[0].pins ?? []).map((p) => oidOf(String(p))).filter(Boolean);
  if (!owner || pins.length === 0) return { _id: { $in: [] } };
  return { onboardedBy: owner, pinCodeId: { $in: pins } };
}

export function toOrderLineResource(l) {
  return {
    productId: String(l.productId),
    ...(l.productName ? { productName: l.productName } : {}),
    ...(l.variantId ? { variantId: String(l.variantId) } : {}),
    ...(l.variantName ? { variantName: l.variantName } : {}),
    quantity: microText(l.quantityMicro),
    unitCode: l.unitCode,
    unitPricePaise: Number(l.unitPricePaise),
    discountPaise: Number(l.discountPaise ?? 0),
    ...(l.gstRateBps !== null && l.gstRateBps !== undefined ? { gstRateBps: l.gstRateBps } : {}),
    lineTotalPaise: Number(l.lineTotalPaise),
    priceSnapshotId: `${l.priceRuleId}:${l.priceRuleVersion}`,
  };
}
export function toOrderResource(o) {
  return {
    id: String(o._id),
    orderNumber: o.orderNumber,
    status: o.status,
    customerId: String(o.customerUserId),
    addressId: String(o.addressId),
    pinCode: o.pinCode,
    selectedCustomerType: o.selectedCustomerType,
    lines: o.lines.map(toOrderLineResource),
    subtotalPaise: Number(o.subtotalPaise),
    discountPaise: Number(o.discountPaise),
    gstIncludedPaise: Number(o.gstIncludedPaise),
    totalPaise: Number(o.totalPaise),
    currency: 'INR',
    ...((o.appliedCoupons ?? []).length ? { couponCodes: o.appliedCoupons.map((c) => c.code) } : {}),
    ...(o.paymentStatus ? { paymentStatus: o.paymentStatus } : {}),
    ...(o.invoiceId ? { invoiceId: String(o.invoiceId), invoiceNumber: o.invoiceNumber } : {}),
    // What a payment must quote (PRD 13.1): the price this order was approved at.
    ...(o.status === 'PAYMENT_PENDING' && o.priceHash && !CASH_HOLDS.includes(o.paymentStatus) ? { priceHash: o.priceHash } : {}),
    ...(o.approvedBy ? { approvedBy: actorRes(o.approvedBy) } : {}),
    ...(o.approvedAt ? { approvedAt: iso(o.approvedAt) } : {}),
    ...(o.statusReason ? { statusReason: o.statusReason } : {}),
    ...(o.collectionDate ? { collectionDate: o.collectionDate } : {}),
    ...(o.requestedDate ? { requestedDate: o.requestedDate } : {}),
    ...(o.buyerGstin ? { buyerGstin: o.buyerGstin } : {}),
    ...(o.billingAddress ? { billingAddress: { ...o.billingAddress } } : {}),
    ...(o.cashConfirmation
      ? { cashConfirmation: { id: String(o.cashConfirmation.id), amountPaise: Number(o.cashConfirmation.amountPaise) } }
      : {}),
    ...(o.pendingPrice
      ? {
          pendingPrice: {
            quoteId: o.pendingPrice.quoteId,
            quoteHash: o.pendingPrice.quoteHash,
            previousTotalPaise: o.pendingPrice.previousTotalPaise,
            totalPaise: o.pendingPrice.totalPaise,
            lines: o.pendingPrice.lines.map(toOrderLineResource),
          },
        }
      : {}),
    createdAt: iso(o.createdAt),
    updatedAt: iso(o.updatedAt),
    version: o.version,
  };
}

const storedLine = (i) => ({
  productId: new ObjectId(i.productId),
  productName: i.productName,
  variantId: i.variantId ? new ObjectId(i.variantId) : null,
  variantName: i.variantName ?? null,
  quantity: i.quantity,
  quantityMicro: L(i.quantityMicro),
  unitCode: i.unitCode,
  unitPricePaise: i.unitPricePaise,
  lineTotalPaise: i.lineTotalPaise,
  discountPaise: i.discountPaise ?? 0,
  gstRateBps: i.gstRateBps,
  taxCode: i.taxCode ?? null,
  gstIncludedPaise: i.gstIncludedPaise,
  priceRuleId: i.priceRuleId,
  priceRuleVersion: i.priceRuleVersion,
});
// A stored line read back holds its micro-quantity as a plain number; it must go back in as int64 or the validator refuses it.
const relong = (lines) => lines.map((l) => ({ ...l, quantityMicro: L(l.quantityMicro) }));
// The same line, in the shape the pure comparison wants (bigint micro-units, string ids).
const comparable = (l) => ({
  productId: String(l.productId),
  variantId: l.variantId ? String(l.variantId) : null,
  quantityMicro: big(l.quantityMicro),
  unitPricePaise: Number(l.unitPricePaise),
  lineTotalPaise: Number(l.lineTotalPaise),
});
const hashOf = ({ customerId, addressId, type, items, coupons = [] }) =>
  sha256(
    JSON.stringify({
      customerId,
      addressId,
      type,
      lines: items.map((i) => [
        i.productId,
        i.variantId,
        String(i.quantityMicro),
        i.unitPricePaise,
        i.lineTotalPaise,
        i.discountPaise ?? 0,
      ]),
      coupons: coupons.map((c) => [String(c.couponId), c.discountPaise]),
    }),
  );

export function createOrderService({ client, db, clock = () => new Date(), catalogueRead, inventory, coupons }) {
  const carts = db.collection(CARTS);
  const quotes = db.collection(ORDER_QUOTES);
  const orders = db.collection(ORDERS);
  const counters = db.collection(COUNTERS);
  const profiles = db.collection(CUSTOMER_PROFILES);
  const balances = db.collection(INVENTORY_BALANCES);
  const paymentsCol = db.collection(PAYMENTS);
  const exceptionsCol = db.collection(STOCK_EXCEPTIONS);

  const audit = (action, order, before, after, actor, { ip, requestId }, session, reason = null) =>
    appendAuditEvent(
      db,
      {
        actorUserId: String(actor.id),
        actorRole: actor.role,
        actorName: actor.fullName,
        action,
        module: 'orders',
        targetType: 'order',
        targetId: String(order._id),
        before,
        after,
        ip: ip ?? null,
        requestId,
        reason,
      },
      { session, clock },
    );

  // Structural problems (not served, wrong unit, bad quantity) are 422 with the line named; a missing price is 409.
  function refuseUnsellable(items, { allowNoPrice }) {
    const invalid = items.flatMap((i, n) => (i.ok || i.kind !== 'invalid' ? [] : [{ path: `lines[${n}]`, message: i.reason }]));
    if (invalid.length > 0) throw validation(invalid);
    if (allowNoPrice) return;
    const noPrice = items.flatMap((i, n) => (i.ok ? [] : [{ path: `lines[${n}]`, message: i.reason }]));
    if (noPrice.length > 0)
      throw conflict('PRICE_NOT_AVAILABLE', 'One or more items have no price right now. Remove them or contact us.', { errors: noPrice });
  }
  const checkedBasket = (body, opts) => {
    const r = rules.checkBasket(body, opts);
    if (!r.ok) throw validation([{ path: r.field, message: r.reason }]);
    return r.value;
  };

  // ------------------------------------------------------------------ cart
  async function availabilityOf(items) {
    const out = [];
    for (const i of items) {
      if (!i.ok) {
        out.push(undefined);
        continue;
      }
      const b = await balances.findOne(
        { locationCode: LOCATION_CODE, productId: new ObjectId(i.productId), variantId: i.variantId ? new ObjectId(i.variantId) : null },
        { projection: { onHandMicro: 1 } },
      );
      out.push(b && big(b.onHandMicro) >= i.quantityMicro ? 'AVAILABLE' : 'UNAVAILABLE');
    }
    return out;
  }
  async function toCartResource(cart, user) {
    const base = {
      id: String(cart._id),
      addressId: String(cart.addressId),
      selectedCustomerType: cart.selectedCustomerType,
      currency: 'INR',
      priceVersion: cart.version,
      updatedAt: iso(cart.updatedAt),
    };
    const input = cart.lines.map((l) => ({
      productId: String(l.productId),
      variantId: l.variantId ? String(l.variantId) : null,
      quantity: l.quantity,
      unitCode: l.unitCode,
    }));
    let items = null;
    let sel = null;
    if (input.length > 0) {
      try {
        ({ items, sel } = await catalogueRead.priceLines({
          user,
          addressId: base.addressId,
          customerType: base.selectedCustomerType,
          lines: input,
        }));
      } catch (err) {
        // The saved address was removed or the type is no longer approved: show the cart without prices rather than fail.
        if (!(err instanceof ApiError) || err.status !== 422) throw err;
      }
    }
    const avail = items ? await availabilityOf(items) : [];
    const lines = input.map((l, n) => {
      const i = items?.[n];
      return {
        productId: l.productId,
        ...(i?.productName ? { productName: i.productName } : {}),
        ...(i?.reason === 'NOT_ORDERABLE' ? { orderable: false } : {}),
        ...(l.variantId ? { variantId: l.variantId } : {}),
        ...(i?.variantName ? { variantName: i.variantName } : {}),
        quantity: l.quantity,
        unitCode: l.unitCode,
        ...(avail[n] ? { availability: avail[n] } : {}),
        ...(i?.ok ? { unitPricePaise: i.unitPricePaise, lineTotalPaise: i.lineTotalPaise } : {}),
      };
    });
    let priced = (items ?? []).filter((i) => i.ok);
    // Cart changes recalculate the coupons (PRD 15.2). A saved code that no longer applies is left out of what is shown and taken off nothing.
    let couponCodes = [];
    if ((cart.couponCodes ?? []).length > 0 && priced.length > 0) {
      const ev = await coupons.evaluate({
        user,
        customerType: base.selectedCustomerType,
        pinCodeId: sel.pinCodeId,
        codes: cart.couponCodes,
        items: priced,
      });
      priced = ev.priced.lines;
      couponCodes = ev.snapshots.map((x) => x.code);
    }
    const totals = rules.totalsOf(priced);
    return { ...base, lines, couponCodes, ...totals };
  }

  // ------------------------------------------------------------------ order creation helpers
  async function nextOrderNumber(session) {
    const c = await counters.findOneAndUpdate(
      { _id: 'orderNumber' },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: 'after', session },
    );
    return `${ORDER_NUMBER_PREFIX}${String(c.seq).padStart(8, '0')}`;
  }
  const history = (status, at, by, note = null) => ({ status, at, by: by ? actorDoc(by) : null, note });

  // Staff lists and details also carry the customer's name and business name (D-0149), read from the customer's profile in one query.
  async function withCustomerNames(resources) {
    const ids = [...new Set(resources.map((r) => r.customerId))].filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));
    if (ids.length === 0) return resources;
    const found = await profiles.find({ userId: { $in: ids } }, { projection: { userId: 1, fullName: 1, businessName: 1 } }).toArray();
    const by = new Map(found.map((p) => [String(p.userId), p]));
    return resources.map((r) => {
      const p = by.get(r.customerId);
      return p ? { ...r, customerName: p.fullName, customerBusinessName: p.businessName } : r;
    });
  }

  // Newest first. The cursor carries createdAt and the id.
  async function pageOf(filter, query, { names = false } = {}) {
    const limit = parseLimit(query.limit);
    const f = { ...filter };
    if (query.cursor !== undefined) {
      const c = decodeCursor(query.cursor);
      f.$and = [{ $or: [{ createdAt: { $lt: c.t } }, { createdAt: c.t, _id: { $lt: c.i } }] }];
    }
    const rows = await orders
      .find(f)
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .toArray();
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      items: names ? await withCustomerNames(page.map(toOrderResource)) : page.map(toOrderResource),
      nextCursor:
        rows.length > limit
          ? Buffer.from(JSON.stringify({ t: last.createdAt.getTime(), i: String(last._id) })).toString('base64url')
          : null,
    };
  }
  // The collection date a customer asks for (D-0326), checked against the Super Admin's advance-order window, closed days and cut-off.
  async function askedDate(value, at, session) {
    if (value === null) return null;
    const read = async (key) => (await db.collection('settings').findOne({ key }, { session }))?.value;
    const [advance, closures, hours] = await Promise.all([read('ADVANCE_ORDERS'), read('FARM_CLOSURES'), read('PICKUP_HOURS')]);
    const checked = rules.checkRequestedDate(value, {
      today: indiaDay(at),
      time: new Date(at.getTime() + 330 * 60 * 1000).toISOString().slice(11, 16),
      advance,
      closedDates: closures?.dates ?? [],
      sameDayCutoff: hours?.sameDayCutoff ?? null,
    });
    if (!checked.ok) throw validation([{ path: checked.field, message: checked.reason }]);
    return checked.value;
  }

  return Object.freeze({
    async getCart({ user }) {
      const cart = await carts.findOne({ customerUserId: user._id });
      if (!cart) throw new ApiError(404, 'CART_NOT_FOUND', 'Not found', 'No cart has been saved yet.');
      return { status: 200, data: await toCartResource(cart, user) };
    },

    /**
     * Check codes against the saved cart without changing anything (post_cart_coupons_validate). The answer is the cart as it would be
     * with exactly these codes. A code that cannot be used is a 422 naming it and the reasons (the cart resource has no place for them).
     */
    async validateCoupons({ user, body }) {
      const extra = Object.keys(body).filter((k) => !['codes', 'addressId', 'customerType'].includes(k));
      if (extra.length) throw validation(extra.map((k) => ({ path: k, message: 'NOT_ALLOWED' })));
      const c = rules.checkCouponCodes(body.codes, 'codes');
      if (!c.ok) throw validation([{ path: c.field, message: c.reason }]);
      if (c.value.length === 0) throw validation([{ path: 'codes', message: 'CODES_REQUIRED' }]);
      const addressId = oidOf(body.addressId);
      if (!addressId) throw validation([{ path: 'addressId', message: 'ID_NOT_VALID' }]);
      if (!rules.CUSTOMER_TYPE_LIST.includes(body.customerType))
        throw validation([{ path: 'customerType', message: 'CUSTOMER_TYPE_NOT_VALID' }]);
      const cart = await carts.findOne({ customerUserId: user._id });
      if (!cart) throw new ApiError(404, 'CART_NOT_FOUND', 'Not found', 'No cart has been saved yet.');
      const virtual = { ...cart, addressId, selectedCustomerType: body.customerType, couponCodes: c.value };
      const input = cart.lines.map((l) => ({
        productId: String(l.productId),
        variantId: l.variantId ? String(l.variantId) : null,
        quantity: l.quantity,
        unitCode: l.unitCode,
      }));
      const { sel, items } = await catalogueRead.priceLines({
        user,
        addressId: String(addressId),
        customerType: body.customerType,
        lines: input,
      });
      try {
        await coupons.evaluateStrict({ user, customerType: body.customerType, pinCodeId: sel.pinCodeId, codes: c.value, items });
      } catch (err) {
        if (err instanceof ApiError && err.status === 422)
          throw validation((err.meta?.errors ?? []).map((e) => ({ ...e, path: e.path.replace('couponCodes', 'codes') })));
        throw err;
      }
      return { status: 200, data: await toCartResource(virtual, user) };
    },

    async putCart({ user, body }) {
      const v = checkedBasket(body, { allowEmpty: true });
      if (body.expectedVersion !== undefined && (!Number.isInteger(body.expectedVersion) || body.expectedVersion < 1))
        throw validation([{ path: 'expectedVersion', message: 'VERSION_NOT_VALID' }]);
      // An empty cart still names a real address and an approved type.
      const { sel, items } = await catalogueRead.priceLines({
        user,
        addressId: v.addressId,
        customerType: v.selectedCustomerType,
        lines: v.lines,
      });
      if (v.lines.length > 0) refuseUnsellable(items, { allowNoPrice: true });
      // A code that cannot be used is refused now, with its reasons. One that is fine but covers no line yet is kept.
      if (v.couponCodes.length > 0)
        await coupons.evaluateStrict(
          { user, customerType: v.selectedCustomerType, pinCodeId: sel.pinCodeId, codes: v.couponCodes, items },
          { lenient: true },
        );
      const at = clock();
      const stored = v.lines.map((l) => ({
        productId: new ObjectId(l.productId),
        variantId: l.variantId ? new ObjectId(l.variantId) : null,
        quantity: l.quantity,
        unitCode: l.unitCode,
      }));
      const existing = await carts.findOne({ customerUserId: user._id });
      let cart;
      if (!existing) {
        if (body.expectedVersion !== undefined) throw stale();
        try {
          const doc = {
            customerUserId: user._id,
            addressId: new ObjectId(v.addressId),
            selectedCustomerType: v.selectedCustomerType,
            lines: stored,
            couponCodes: v.couponCodes,
            version: 1,
            createdAt: at,
            updatedAt: at,
          };
          const { insertedId } = await carts.insertOne(doc);
          cart = { _id: insertedId, ...doc };
        } catch (err) {
          if (err?.code === 11000) throw stale();
          throw err;
        }
      } else {
        if (body.expectedVersion !== undefined && body.expectedVersion !== existing.version) throw stale();
        cart = await carts.findOneAndUpdate(
          { _id: existing._id, version: existing.version },
          {
            $set: {
              addressId: new ObjectId(v.addressId),
              selectedCustomerType: v.selectedCustomerType,
              lines: stored,
              couponCodes: v.couponCodes,
              updatedAt: at,
            },
            $inc: { version: 1 },
          },
          { returnDocument: 'after' },
        );
        if (!cart) throw stale();
      }
      return { status: 200, data: await toCartResource(cart, user) };
    },

    async quote({ user, body }) {
      const v = checkedBasket(body, { allowEmpty: false });
      // The buyer's GSTIN is optional (PRD 12.1, owner 2026-12-19). Only its shape is checked (15 letters and digits); no checksum is claimed.
      let buyerGstin = null;
      if (body.gstin !== undefined && body.gstin !== null && body.gstin !== '') {
        const g = typeof body.gstin === 'string' ? body.gstin.trim().toUpperCase() : '';
        if (!/^[0-9A-Z]{15}$/.test(g)) throw validation([{ path: 'gstin', message: 'GSTIN_NOT_VALID' }]);
        buyerGstin = g;
      }
      const billing = billingAddressOf(body.billingAddress);
      if (billing.field) throw validation([{ path: `billingAddress.${billing.field}`, message: 'BILLING_ADDRESS_NOT_VALID' }]);
      const { sel, items: plain } = await catalogueRead.priceLines({
        user,
        addressId: v.addressId,
        customerType: v.selectedCustomerType,
        lines: v.lines,
      });
      refuseUnsellable(plain, { allowNoPrice: false });
      let items = plain;
      let applied = [];
      if (v.couponCodes.length > 0) {
        const ev = await coupons.evaluateStrict({
          user,
          customerType: v.selectedCustomerType,
          pinCodeId: sel.pinCodeId,
          codes: v.couponCodes,
          items: plain,
        });
        items = ev.priced.lines;
        applied = ev.snapshots;
      }
      const totals = rules.totalsOf(items);
      if (!Number.isSafeInteger(totals.totalPaise)) throw validation([{ path: 'lines', message: 'TOTAL_TOO_LARGE' }]);
      const at = clock();
      const hash = hashOf({ customerId: String(user._id), addressId: v.addressId, type: v.selectedCustomerType, items, coupons: applied });
      const doc = {
        customerUserId: user._id,
        hash,
        addressId: new ObjectId(v.addressId),
        selectedCustomerType: v.selectedCustomerType,
        lines: items.map(storedLine),
        totalPaise: totals.totalPaise,
        appliedCoupons: applied,
        buyerGstin,
        billingAddress: billing.value,
        expiresAt: new Date(at.getTime() + QUOTE_TTL_MS),
        usedAt: null,
        orderId: null,
        createdAt: at,
        purgeAt: new Date(at.getTime() + QUOTE_KEEP_MS),
      };
      const { insertedId } = await quotes.insertOne(doc);
      return {
        status: 200,
        data: {
          quoteId: String(insertedId),
          quoteHash: hash,
          expiresAt: iso(doc.expiresAt),
          lines: doc.lines.map(toOrderLineResource),
          ...totals,
          currency: 'INR',
          priceChanged: false,
          requiresAcceptance: false,
        },
      };
    },

    async placeOrder({ user, body, idempotencyKey, ip, requestId }) {
      const idem = parseIdempotencyKey(idempotencyKey);
      if (
        typeof body.acceptedTermsVersion !== 'string' ||
        body.acceptedTermsVersion.trim().length < 1 ||
        body.acceptedTermsVersion.length > 50
      )
        throw validation([{ path: 'acceptedTermsVersion', message: 'TERMS_VERSION_NOT_VALID' }]);
      const quoteId = oidOf(body.quoteId);
      if (!quoteId || typeof body.quoteHash !== 'string') throw validation([{ path: 'quoteId', message: 'ID_NOT_VALID' }]);
      const result = await executeIdempotent(
        { client, db },
        { scope: `post_orders:${user._id}`, key: idem, requestHash: requestHash({ operationId: 'post_orders', body }) },
        async (session) => {
          const q = await quotes.findOne({ _id: quoteId, customerUserId: user._id }, { session });
          if (!q) throw notFound();
          if (q.hash !== body.quoteHash) throw conflict('QUOTE_HASH_MISMATCH', 'The quote does not match. Ask for a new quote.');
          if (q.usedAt) throw conflict('QUOTE_ALREADY_USED', 'This quote has already been used to place an order.');
          const at = clock();
          if (q.expiresAt <= at) throw conflict('QUOTE_EXPIRED', 'This quote has expired. Ask for a new quote.');
          // Price the same lines again: the order may only be placed at what the customer saw.
          const { sel, items: plain } = await catalogueRead.priceLines({
            user,
            addressId: String(q.addressId),
            customerType: q.selectedCustomerType,
            lines: q.lines.map((l) => ({
              productId: String(l.productId),
              variantId: l.variantId ? String(l.variantId) : null,
              quantity: l.quantity,
              unitCode: l.unitCode,
            })),
          });
          if (plain.some((i) => !i.ok) || !rules.samePricedLines(q.lines.map(comparable), plain.map(comparable)))
            throw conflict('QUOTE_STALE', 'Prices changed since this quote. Ask for a new quote.');
          // The coupons on the quote are checked again now (they may have ended or run out) and must take off the same amounts.
          let items = plain;
          let applied = [];
          if ((q.appliedCoupons ?? []).length > 0) {
            let ev;
            try {
              ev = await coupons.evaluateStrict({
                user,
                customerType: q.selectedCustomerType,
                pinCodeId: sel.pinCodeId,
                codes: q.appliedCoupons.map((c) => c.code),
                items: plain,
                session,
              });
            } catch (err) {
              if (err instanceof ApiError && err.status === 422)
                throw conflict('QUOTE_STALE', 'A coupon on this quote can no longer be used. Ask for a new quote.', {
                  errors: err.meta?.errors ?? [],
                });
              throw err;
            }
            const sig = (list) => JSON.stringify(list.map((c) => [String(c.couponId), Number(c.discountPaise)]));
            if (sig(ev.snapshots) !== sig(q.appliedCoupons))
              throw conflict('QUOTE_STALE', 'A coupon amount changed since this quote. Ask for a new quote.');
            items = ev.priced.lines;
            applied = ev.snapshots;
          }
          const requestedDate = await askedDate(body.requestedDate ?? null, at, session);
          const profile = await profiles.findOne({ userId: user._id }, { session, projection: { createdByMarketingUserId: 1 } });
          const totals = rules.totalsOf(items);
          const doc = {
            orderNumber: await nextOrderNumber(session),
            customerUserId: user._id,
            onboardedBy: profile?.createdByMarketingUserId ?? null,
            addressId: q.addressId,
            pinCodeId: sel.pinCodeId,
            pinCode: sel.address.pinCode,
            selectedCustomerType: q.selectedCustomerType,
            lines: relong(q.lines),
            ...totals,
            appliedCoupons: applied,
            status: 'PENDING_APPROVAL',
            requestedDate,
            paymentStatus: null,
            acceptedTermsVersion: body.acceptedTermsVersion.trim(),
            buyerGstin: q.buyerGstin ?? null,
            billingAddress: q.billingAddress ?? null,
            quoteId,
            // The hash of the priced basket the customer saw; payment is created only against this exact hash (D-0117).
            priceHash: q.hash,
            approvedBy: null,
            approvedAt: null,
            approvalNotes: null,
            statusReason: null,
            pendingPrice: null,
            statusHistory: [history('PLACED', at, null), history('PENDING_APPROVAL', at, null)],
            version: 1,
            createdAt: at,
            updatedAt: at,
          };
          const { insertedId } = await orders.insertOne(doc, { session });
          // Count the coupon uses against the caps in this same transaction: a cap that has just run out rolls the order back.
          await coupons.reserve(session, { orderId: insertedId, customerId: user._id, applied, at });
          await quotes.updateOne({ _id: quoteId }, { $set: { usedAt: at, orderId: insertedId } }, { session });
          await carts.updateOne({ customerUserId: user._id }, { $set: { lines: [], updatedAt: at }, $inc: { version: 1 } }, { session });
          const actor = { id: user._id, role: 'CUSTOMER', fullName: user.fullName ?? 'Customer' };
          await audit(
            'ORDER_PLACED',
            { _id: insertedId },
            null,
            {
              orderNumber: doc.orderNumber,
              totalPaise: totals.totalPaise,
              lines: doc.lines.length,
              status: doc.status,
              ...(requestedDate ? { requestedDate } : {}),
            },
            actor,
            { ip, requestId },
            session,
          );
          return { status: 201, body: toOrderResource({ _id: insertedId, ...doc }) };
        },
        { clock },
      );
      return { status: result.status, data: result.body, version: result.body.version };
    },

    // ------------------------------------------------------------------ reads
    async ownerOf(id) {
      const _id = oidOf(id);
      const o = _id ? await orders.findOne({ _id }, { projection: { customerUserId: 1 } }) : null;
      return o ? { ownerId: String(o.customerUserId) } : null;
    },
    // PRD 11.3 as amended (owner, D-0177): a paid order short of stock is fulfilled once stock is back, never in part. A refund is the
    // other way out, made from Refunds, after which the order can be cancelled.
    async resolveStockException({ exceptionId, body, actor, idempotencyKey, ip, requestId }) {
      if (body.resolution !== 'ADJUST_AND_FULFIL')
        throw conflict(
          'RESOLUTION_NOT_OFFERED',
          'A paid order is fulfilled in full once stock is back, or refunded. Add the stock, then choose "adjust and fulfil".',
        );
      const row = await exceptionsCol.findOne({ _id: oidOf(exceptionId) });
      if (!row) throw notFound();
      if (row.status === 'OPEN' && row.version !== body.expectedVersion) throw stale();
      const order = await orders.findOne({ _id: row.orderId }, { projection: { version: 1 } });
      if (!order) throw notFound();
      // The key is scoped to the exception, so a repeat after success is answered from the stored result.
      return this.staffMove(
        {
          op: `post_admin_inventory_exceptions_id_resolve:${exceptionId}`,
          from: ['STOCK_EXCEPTION'],
          to: 'PROCESSING',
          resumes: true,
          deducts: true,
        },
        {
          id: String(row.orderId),
          body: { expectedVersion: order.version, ...(body.note ? { notes: body.note } : {}) },
          actor,
          idempotencyKey,
          ip,
          requestId,
        },
      );
    },
    // What the engine needs to judge a Marketing caller (and the self-approval check): the onboarder and PIN code, and the creator.
    async scopeRecordOf(id) {
      const _id = oidOf(id);
      const o = _id ? await orders.findOne({ _id }, { projection: { onboardedBy: 1, pinCodeId: 1, customerUserId: 1, status: 1 } }) : null;
      if (!o) return null;
      return {
        scopeRecord: { onboardedBy: o.onboardedBy ? String(o.onboardedBy) : '', pins: [String(o.pinCodeId)] },
        resource: { id: String(o._id), createdBy: String(o.customerUserId), status: o.status },
      };
    },
    async listMine({ user, query = {} }) {
      const filter = { customerUserId: user._id };
      if (query.status !== undefined) {
        if (!rules.ORDER_STATUSES.includes(query.status)) throw validation([{ path: 'status', message: 'STATUS_NOT_VALID' }]);
        filter.status = query.status;
      }
      return pageOf(filter, query);
    },
    async getMine({ user, id }) {
      const _id = oidOf(id);
      const o = _id ? await orders.findOne({ _id, customerUserId: user._id }) : null;
      if (!o) throw notFound();
      return { status: 200, data: toOrderResource(o), version: o.version };
    },
    async listAdmin({ query = {}, scope = null }) {
      const filter = marketingQuery(scope);
      const text = searchText(query.q);
      if (text !== null) filter.orderNumber = contains(text);
      if (query.status !== undefined) {
        if (!rules.ORDER_STATUSES.includes(query.status)) throw validation([{ path: 'status', message: 'STATUS_NOT_VALID' }]);
        filter.status = query.status;
      }
      for (const [name, field] of [
        ['pinCodeId', 'pinCodeId'],
        ['customerId', 'customerUserId'],
      ]) {
        if (query[name] === undefined) continue;
        const v = oidOf(query[name]);
        if (!v) throw validation([{ path: name, message: 'ID_NOT_VALID' }]);
        if (field === 'pinCodeId' && filter.pinCodeId) {
          filter.pinCodeId = { $in: filter.pinCodeId.$in.filter((x) => String(x) === String(v)) };
        } else filter[field] = field === 'pinCodeId' ? v : v;
      }
      const when = (name) => {
        const raw = query[name];
        const d = typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(raw) ? new Date(raw) : null;
        if (!d || Number.isNaN(d.getTime())) throw validation([{ path: name, message: 'DATE_TIME_NOT_VALID' }]);
        return d;
      };
      const range = {};
      if (query.from !== undefined) range.$gte = when('from');
      if (query.to !== undefined) range.$lt = when('to');
      if (Object.keys(range).length > 0) filter.createdAt = range;
      return pageOf(filter, query, { names: true });
    },
    async getAdmin({ id, scope = null }) {
      const _id = oidOf(id);
      const o = _id ? await orders.findOne({ ...marketingQuery(scope), _id }) : null;
      if (!o) throw notFound();
      const [data] = await withCustomerNames([toOrderResource(o)]);
      return { status: 200, data, version: o.version };
    },

    // ------------------------------------------------------------------ customer cancel and price acceptance
    async cancel({ user, id, body, idempotencyKey, ip, requestId }) {
      const idem = parseIdempotencyKey(idempotencyKey);
      const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
      if (reason.length < 3 || reason.length > 500) throw validation([{ path: 'reason', message: 'REASON_LENGTH' }]);
      if (!Number.isInteger(body.expectedVersion) || body.expectedVersion < 1)
        throw validation([{ path: 'expectedVersion', message: 'VERSION_NOT_VALID' }]);
      const _id = oidOf(id);
      if (!_id) throw notFound();
      const result = await executeIdempotent(
        { client, db },
        {
          scope: `post_orders_id_cancel:${user._id}:${id}`,
          key: idem,
          requestHash: requestHash({ operationId: 'post_orders_id_cancel', id, body }),
        },
        async (session) => {
          const o = await orders.findOne({ _id, customerUserId: user._id }, { session });
          if (!o) throw notFound();
          if (o.version !== body.expectedVersion) throw stale();
          if (!rules.CUSTOMER_CANCELLABLE.includes(o.status) || !NOT_PAID.includes(o.paymentStatus))
            throw conflict(
              'ORDER_NOT_CANCELLABLE',
              'An order can be cancelled by the customer only before payment. Contact us for later changes.',
            );
          const at = clock();
          const actor = { id: user._id, role: 'CUSTOMER', fullName: user.fullName ?? 'Customer' };
          const done = await orders.findOneAndUpdate(
            { _id, version: o.version },
            {
              $set: { status: 'CANCELLED', statusReason: reason, pendingPrice: null, updatedAt: at },
              $inc: { version: 1 },
              $push: { statusHistory: { $each: [history('CANCELLED', at, actor, reason)], $slice: -60 } },
            },
            { session, returnDocument: 'after' },
          );
          if (!done) throw stale();
          await cancelInvoice(db, session, o, at);
          await coupons.release(session, { orderId: _id, at });
          await audit(
            'ORDER_CANCELLED_BY_CUSTOMER',
            o,
            { status: o.status, version: o.version },
            { status: 'CANCELLED', version: done.version },
            actor,
            { ip, requestId },
            session,
            reason,
          );
          return { status: 200, body: toOrderResource(done) };
        },
        { clock },
      );
      return { status: result.status, data: result.body, version: result.body.version };
    },

    async acceptPrice({ user, id, body, idempotencyKey, ip, requestId }) {
      const idem = parseIdempotencyKey(idempotencyKey);
      if (body.accepted !== true || typeof body.quoteId !== 'string' || typeof body.quoteHash !== 'string')
        throw validation([{ path: 'accepted', message: 'MUST_BE_TRUE' }]);
      const _id = oidOf(id);
      if (!_id) throw notFound();
      const result = await executeIdempotent(
        { client, db },
        {
          scope: `post_orders_id_price_acceptance:${user._id}:${id}`,
          key: idem,
          requestHash: requestHash({ operationId: 'post_orders_id_price_acceptance', id, body }),
        },
        async (session) => {
          const o = await orders.findOne({ _id, customerUserId: user._id }, { session });
          if (!o) throw notFound();
          if (o.status !== 'CONFIRMED' || !o.pendingPrice)
            throw conflict('NOTHING_TO_ACCEPT', 'This order has no changed price waiting for your acceptance.');
          if (o.pendingPrice.quoteId !== body.quoteId || o.pendingPrice.quoteHash !== body.quoteHash)
            throw conflict('PRICE_QUOTE_MISMATCH', 'The price you accepted is not the current one. Reload the order.');
          const at = clock();
          const lines = relong(o.pendingPrice.lines);
          const totals = rules.totalsOf(lines);
          const appliedCoupons = o.pendingPrice.appliedCoupons ?? o.appliedCoupons ?? [];
          const actor = { id: user._id, role: 'CUSTOMER', fullName: user.fullName ?? 'Customer' };
          const done = await orders.findOneAndUpdate(
            { _id, version: o.version, status: 'CONFIRMED' },
            {
              $set: {
                lines,
                ...totals,
                appliedCoupons,
                status: 'PAYMENT_PENDING',
                priceHash: o.pendingPrice.quoteHash,
                pendingPrice: null,
                updatedAt: at,
              },
              $inc: { version: 1 },
              $push: { statusHistory: { $each: [history('PAYMENT_PENDING', at, actor, 'price accepted')], $slice: -60 } },
            },
            { session, returnDocument: 'after' },
          );
          if (!done) throw stale();
          await coupons.settle(session, { orderId: _id, applied: appliedCoupons, at });
          await audit(
            'ORDER_PRICE_ACCEPTED',
            o,
            { totalPaise: Number(o.totalPaise), version: o.version },
            { totalPaise: totals.totalPaise, version: done.version },
            actor,
            { ip, requestId },
            session,
          );
          return { status: 200, body: toOrderResource(done) };
        },
        { clock },
      );
      return { status: result.status, data: result.body, version: result.body.version };
    },

    // ------------------------------------------------------------------ management decisions
    async approve({ id, body, actor, idempotencyKey, ip, requestId }) {
      const idem = parseIdempotencyKey(idempotencyKey);
      if (!Number.isInteger(body.expectedVersion) || body.expectedVersion < 1)
        throw validation([{ path: 'expectedVersion', message: 'VERSION_NOT_VALID' }]);
      if (body.notes !== undefined && (typeof body.notes !== 'string' || body.notes.length > 500))
        throw validation([{ path: 'notes', message: 'NOTES_LENGTH' }]);
      const _id = oidOf(id);
      if (!_id) throw notFound();
      const first = await orders.findOne({ _id });
      if (!first) throw notFound();
      // Prices are read again now (PRD 10.5), outside the transaction: they are reads, and the guarded write below decides.
      let items;
      try {
        ({ items } = await catalogueRead.priceLines({
          user: { _id: first.customerUserId, principalType: 'CUSTOMER' },
          existingOrder: true,
          addressId: String(first.addressId),
          customerType: first.selectedCustomerType,
          lines: first.lines.map((l) => ({
            productId: String(l.productId),
            variantId: l.variantId ? String(l.variantId) : null,
            quantity: l.quantity,
            unitCode: l.unitCode,
          })),
        }));
      } catch (err) {
        if (err instanceof ApiError && err.status === 422)
          throw conflict(
            'ORDER_CANNOT_BE_REPRICED',
            'The customer’s address or customer type can no longer be used for this order. Reject it or contact the customer.',
          );
        throw err;
      }
      if (items.some((i) => !i.ok))
        throw conflict(
          'ORDER_CANNOT_BE_REPRICED',
          'An item in this order is no longer sold to this customer or has no price. Reject the order or contact the customer.',
          {
            errors: items.flatMap((i, n) => (i.ok ? [] : [{ path: `lines[${n}]`, message: i.reason }])),
          },
        );
      const result = await executeIdempotent(
        { client, db },
        {
          scope: `post_admin_orders_id_approve:${actor.id}:${id}`,
          key: idem,
          requestHash: requestHash({ operationId: 'post_admin_orders_id_approve', id, body }),
        },
        async (session) => {
          const o = await orders.findOne({ _id }, { session });
          if (!o) throw notFound();
          if (o.status !== 'PENDING_APPROVAL') throw conflict('ORDER_NOT_PENDING', 'Only an order waiting for approval can be approved.');
          if (o.version !== body.expectedVersion) throw stale();
          const at = clock();
          const same = rules.samePricedLines(o.lines.map(comparable), items.map(comparable));
          const entries = [history('CONFIRMED', at, actor, body.notes ?? null)];
          const set = { approvedBy: actorDoc(actor), approvedAt: at, approvalNotes: body.notes ?? null, updatedAt: at };
          if (same) {
            set.status = 'PAYMENT_PENDING';
            entries.push(history('PAYMENT_PENDING', at, null, 'prices unchanged'));
          } else {
            const pendingId = String(new ObjectId());
            // The order's own coupons are applied again to the new prices (their snapshots, not the live coupons).
            const re = coupons.reapply(items, o.appliedCoupons);
            const totals = rules.totalsOf(re.lines);
            set.status = 'CONFIRMED';
            set.pendingPrice = {
              quoteId: pendingId,
              quoteHash: sha256(
                `${pendingId}:${hashOf({ customerId: String(o.customerUserId), addressId: String(o.addressId), type: o.selectedCustomerType, items: re.lines, coupons: re.applied })}`,
              ),
              previousTotalPaise: Number(o.totalPaise),
              totalPaise: totals.totalPaise,
              lines: re.lines.map(storedLine),
              appliedCoupons: re.applied,
              createdAt: at,
            };
          }
          const done = await orders.findOneAndUpdate(
            { _id, version: o.version, status: 'PENDING_APPROVAL' },
            { $set: set, $inc: { version: 1 }, $push: { statusHistory: { $each: entries, $slice: -60 } } },
            { session, returnDocument: 'after' },
          );
          if (!done) throw stale();
          await audit(
            'ORDER_APPROVED',
            o,
            { status: o.status, version: o.version },
            { status: done.status, version: done.version, repriced: !same },
            actor,
            { ip, requestId },
            session,
            body.notes ?? null,
          );
          return { status: 200, body: toOrderResource(done) };
        },
        { clock },
      );
      return { status: result.status, data: result.body, version: result.body.version };
    },

    /**
     * A staff move along the pickup path (D-0118): PROCESSING -> READY_FOR_PICKUP -> COLLECTED -> COMPLETED, or an unpaid order cancelled.
     * `rule` is { op, from: [statuses], to, reasonRequired }. The old status is checked inside the guarded write, so two people
     * pressing the button cannot both move the same order.
     */
    // The customer marks their own order collected (D-0043; contract post_orders_id_collected). No proof of pickup is needed.
    async collect({ user, id, body, idempotencyKey, ip, requestId }) {
      const idem = parseIdempotencyKey(idempotencyKey);
      if (!Number.isInteger(body.expectedVersion) || body.expectedVersion < 1)
        throw validation([{ path: 'expectedVersion', message: 'VERSION_NOT_VALID' }]);
      const _id = oidOf(id);
      if (!_id) throw notFound();
      const result = await executeIdempotent(
        { client, db },
        {
          scope: `post_orders_id_collected:${user._id}:${id}`,
          key: idem,
          requestHash: requestHash({ operationId: 'post_orders_id_collected', id, body }),
        },
        async (session) => {
          const o = await orders.findOne({ _id, customerUserId: user._id }, { session });
          if (!o) throw notFound();
          if (o.status !== 'READY_FOR_PICKUP')
            throw conflict('ORDER_STATUS_NOT_ALLOWED', `This step is not allowed while the order is ${o.status}.`);
          if (o.paymentStatus === 'REFUNDED') throw conflict('ORDER_REFUNDED', 'This order has been refunded.');
          if (o.paymentStatus === 'CASH_REVERSED' || CASH_HOLDS.includes(o.paymentStatus))
            throw conflict('CASH_ENTRY_OPEN', 'The payment for this order is being checked. Contact us.');
          if (o.version !== body.expectedVersion) throw stale();
          const at = clock();
          const actor = { id: user._id, role: 'CUSTOMER', fullName: user.fullName ?? 'Customer' };
          const done = await orders.findOneAndUpdate(
            { _id, version: o.version, status: 'READY_FOR_PICKUP' },
            {
              $set: { status: 'COLLECTED', updatedAt: at },
              $inc: { version: 1 },
              $push: { statusHistory: { $each: [history('COLLECTED', at, actor, null)], $slice: -60 } },
            },
            { session, returnDocument: 'after' },
          );
          if (!done) throw stale();
          await audit(
            'ORDER_COLLECTED_BY_CUSTOMER',
            o,
            { status: o.status, version: o.version },
            { status: 'COLLECTED', version: done.version },
            actor,
            { ip, requestId },
            session,
          );
          return { status: 200, body: toOrderResource(done) };
        },
        { clock },
      );
      return { status: result.status, data: result.body, version: result.body.version };
    },

    async staffMove(rule, { id, body, actor, idempotencyKey, ip, requestId }) {
      const idem = parseIdempotencyKey(idempotencyKey);
      if (!Number.isInteger(body.expectedVersion) || body.expectedVersion < 1)
        throw validation([{ path: 'expectedVersion', message: 'VERSION_NOT_VALID' }]);
      const raw = rule.reasonRequired ? body.reason : body.notes;
      const note = typeof raw === 'string' ? raw.trim() : null;
      if (rule.reasonRequired ? !note || note.length < 3 || note.length > 500 : note !== null && note.length > 500)
        throw validation([{ path: rule.reasonRequired ? 'reason' : 'notes', message: 'TEXT_LENGTH' }]);
      if (body.customerConsentConfirmed !== undefined && typeof body.customerConsentConfirmed !== 'boolean')
        throw validation([{ path: 'customerConsentConfirmed', message: 'MUST_BE_BOOLEAN' }]);
      const _id = oidOf(id);
      if (!_id) throw notFound();
      const result = await executeIdempotent(
        { client, db },
        { scope: `${rule.op}:${actor.id}:${id}`, key: idem, requestHash: requestHash({ operationId: rule.op, id, body }) },
        async (session) => {
          const o = await orders.findOne({ _id }, { session });
          if (!o) throw notFound();
          const refunded = MONEY_GONE.includes(o.paymentStatus);
          if (!rule.from.includes(o.status) && !(refunded && rule.refundedFrom?.includes(o.status)))
            throw conflict('ORDER_STATUS_NOT_ALLOWED', `This step is not allowed while the order is ${o.status}.`);
          const to = typeof rule.to === 'function' ? rule.to(o) : rule.to;
          // A cash entry under decision keeps the order where it is; only one already collected is closed.
          if (CASH_HOLDS.includes(o.paymentStatus) && !(o.status === 'COLLECTED' && to === 'COMPLETED'))
            throw conflict('CASH_ENTRY_OPEN', 'A cash entry for this order is still open. Decide or withdraw it first.');
          if (rule.unpaidOnly && !NOT_PAID.includes(o.paymentStatus) && !refunded)
            throw conflict('PAID_ORDER_NEEDS_REFUND', 'Refund the whole payment first (Refunds), then cancel the order.');
          // Money that has all gone back: the order is not prepared or handed over any more. One already collected is still closed.
          const closing = to === 'CANCELLED' || (o.status === 'COLLECTED' && to === 'COMPLETED');
          if (refunded && !closing) throw conflict('ORDER_REFUNDED', 'The money for this order was returned or never received. Cancel it.');
          if (o.version !== body.expectedVersion) throw stale();
          const at = clock();
          const set = { status: to, updatedAt: at };
          if (rule.holds) set.heldFrom = o.status;
          if (rule.resumes) {
            set.heldFrom = null;
            set.statusReason = null;
          }
          if (rule.deducts && o.status === 'STOCK_EXCEPTION') {
            // Staff have put stock back (a receipt or an approved adjustment): take it for this order now, once, or stay where we are.
            await inventory.deductSale(session, {
              lines: o.lines.map((l) => ({ productId: l.productId, variantId: l.variantId ?? null, quantityMicro: big(l.quantityMicro) })),
              referenceType: 'ORDER',
              referenceId: String(o._id),
              requestId: requestId ?? null,
              postedAt: at,
            });
            await postSale(db, session, o, { at });
            await exceptionsCol.updateMany(
              { orderId: o._id, status: 'OPEN' },
              { $set: { status: 'RESOLVED', resolution: 'ADJUST_AND_FULFIL', resolvedAt: at, updatedAt: at }, $inc: { version: 1 } },
              { session },
            );
          }
          if (rule.reasonRequired || rule.holds) {
            set.statusReason = note;
            set.pendingPrice = null;
          }
          const done = await orders.findOneAndUpdate(
            { _id, version: o.version, status: o.status },
            { $set: set, $inc: { version: 1 }, $push: { statusHistory: { $each: [history(to, at, actor, note)], $slice: -60 } } },
            { session, returnDocument: 'after' },
          );
          if (!done) throw stale();
          // A cancelled unpaid order gives its coupon uses back (PRD 15.2 keeps them only after payment).
          if (to === 'CANCELLED') {
            await cancelInvoice(db, session, o, at);
            await coupons.release(session, { orderId: _id, at });
            await exceptionsCol.updateMany(
              { orderId: _id, status: 'OPEN' },
              { $set: { status: 'RESOLVED', resolution: 'CANCEL_LINE', resolvedAt: at, updatedAt: at }, $inc: { version: 1 } },
              { session },
            );
          }
          await audit(
            `ORDER_${to}`,
            o,
            { status: o.status, version: o.version },
            { status: to, version: done.version },
            actor,
            { ip, requestId },
            session,
            note,
          );
          return { status: 200, body: toOrderResource(done) };
        },
        { clock },
      );
      return { status: result.status, data: result.body, version: result.body.version };
    },

    /**
     * Change what an UNPAID, approved order costs (D-0119). Three staff operations share this: reprice (same lines, current prices),
     * set actual quantity (one line, measured quantity) and partial fulfilment (lower some lines). Nothing is applied directly: the new
     * lines wait as `pendingPrice` and the customer must accept them (PRD 12.2 step 4) before payment can be made. Any open online
     * payment for the old price is cancelled. A paid order is never changed here.
     * `change(order)` returns { quantities: [text per line], note } or throws a 422/409.
     */
    // The customer changes an unpaid order. It is priced again like a new quote (prices, coupons, caps) and goes back to PENDING_APPROVAL,
    // because what was approved is no longer what is asked for. Open payments are cancelled. Coupon uses are given back and taken again
    // in the same transaction (D-0131).
    async edit({ user, id, body, idempotencyKey, ip, requestId }) {
      const idem = parseIdempotencyKey(idempotencyKey);
      if (!Number.isInteger(body.expectedVersion) || body.expectedVersion < 1)
        throw validation([{ path: 'expectedVersion', message: 'VERSION_NOT_VALID' }]);
      if (body.reason !== undefined && (typeof body.reason !== 'string' || body.reason.length > 500))
        throw validation([{ path: 'reason', message: 'REASON_LENGTH' }]);
      const v = checkedBasket(body, { allowEmpty: false });
      const _id = oidOf(id);
      if (!_id) throw notFound();
      const result = await executeIdempotent(
        { client, db },
        {
          scope: `patch_orders_id:${user._id}:${id}`,
          key: idem,
          requestHash: requestHash({ operationId: 'patch_orders_id', id, body }),
        },
        async (session) => {
          const o = await orders.findOne({ _id, customerUserId: user._id }, { session });
          if (!o) throw notFound();
          if (o.version !== body.expectedVersion) throw stale();
          if (!rules.CUSTOMER_CANCELLABLE.includes(o.status) || !NOT_PAID.includes(o.paymentStatus))
            throw conflict(
              'ORDER_NOT_EDITABLE',
              'An order can be changed by the customer only before payment. Contact us for later changes.',
            );
          if (o.invoiceId) throw invoicedAlready();
          const at = clock();
          // Take the order's own coupon uses back first, so its caps are judged without them.
          await coupons.release(session, { orderId: _id, at });
          const { sel, items: plain } = await catalogueRead.priceLines({
            user,
            addressId: v.addressId,
            customerType: v.selectedCustomerType,
            lines: v.lines,
          });
          refuseUnsellable(plain, { allowNoPrice: false });
          let items = plain;
          let applied = [];
          if (v.couponCodes.length > 0) {
            const ev = await coupons.evaluateStrict({
              user,
              customerType: v.selectedCustomerType,
              pinCodeId: sel.pinCodeId,
              codes: v.couponCodes,
              items: plain,
              session,
            });
            items = ev.priced.lines;
            applied = ev.snapshots;
          }
          const totals = rules.totalsOf(items);
          if (!Number.isSafeInteger(totals.totalPaise)) throw validation([{ path: 'lines', message: 'TOTAL_TOO_LARGE' }]);
          const sig = (list) => JSON.stringify((list ?? []).map((c) => [String(c.couponId), Number(c.discountPaise)]));
          // Left out keeps the date already asked for; null takes it back.
          const newDate = body.requestedDate !== undefined && body.requestedDate !== (o.requestedDate ?? null);
          const requestedDate = newDate ? await askedDate(body.requestedDate, at, session) : (o.requestedDate ?? null);
          if (
            !newDate &&
            String(o.addressId) === v.addressId &&
            o.selectedCustomerType === v.selectedCustomerType &&
            sig(o.appliedCoupons) === sig(applied) &&
            rules.samePricedLines(o.lines.map(comparable), items.map(comparable))
          )
            throw conflict('NOTHING_TO_CHANGE', 'This would leave the order exactly as it is.');
          const hash = hashOf({
            customerId: String(user._id),
            addressId: v.addressId,
            type: v.selectedCustomerType,
            items,
            coupons: applied,
          });
          const actor = { id: user._id, role: 'CUSTOMER', fullName: user.fullName ?? 'Customer' };
          const note = body.reason?.trim() ? `edited by the customer: ${body.reason.trim()}` : 'edited by the customer';
          const done = await orders.findOneAndUpdate(
            { _id, version: o.version },
            {
              $set: {
                addressId: new ObjectId(v.addressId),
                pinCodeId: sel.pinCodeId,
                pinCode: sel.address.pinCode,
                selectedCustomerType: v.selectedCustomerType,
                lines: items.map(storedLine),
                ...totals,
                appliedCoupons: applied,
                status: 'PENDING_APPROVAL',
                paymentStatus: null,
                priceHash: hash,
                approvedBy: null,
                approvedAt: null,
                approvalNotes: null,
                statusReason: null,
                collectionDate: null,
                requestedDate,
                pendingPrice: null,
                updatedAt: at,
              },
              $inc: { version: 1 },
              $push: { statusHistory: { $each: [history('PENDING_APPROVAL', at, actor, note)], $slice: -60 } },
            },
            { session, returnDocument: 'after' },
          );
          if (!done) throw stale();
          await coupons.reserve(session, { orderId: _id, customerId: user._id, applied, at });
          // A payment started at the old basket must not be paid.
          await paymentsCol.updateMany(
            { orderId: _id, status: { $in: ['CREATED', 'PENDING'] } },
            { $set: { status: 'CANCELLED', updatedAt: at }, $inc: { version: 1 } },
            { session },
          );
          await audit(
            'ORDER_EDITED_BY_CUSTOMER',
            o,
            { totalPaise: Number(o.totalPaise), lines: o.lines.length, status: o.status, version: o.version },
            { totalPaise: totals.totalPaise, lines: items.length, status: 'PENDING_APPROVAL', version: done.version },
            actor,
            { ip, requestId },
            session,
            body.reason?.trim() || null,
          );
          return { status: 200, body: toOrderResource(done) };
        },
        { clock },
      );
      return { status: result.status, data: result.body, version: result.body.version };
    },

    // Management changes the quantities of an approved, unpaid order. The customer sees the new price and must accept it
    // (price acceptance), so the consent PRD 12.4 asks for is the customer's own action. A paid order is refused: it needs the refund
    // path, which is not built (D-0131).
    async adminEdit(ctx) {
      const { body } = ctx;
      const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
      if (reason.length < 3 || reason.length > 500) throw validation([{ path: 'reason', message: 'REASON_LENGTH' }]);
      if (!Number.isInteger(body.expectedVersion) || body.expectedVersion < 1)
        throw validation([{ path: 'expectedVersion', message: 'VERSION_NOT_VALID' }]);
      if (body.customerConsentConfirmed !== undefined && typeof body.customerConsentConfirmed !== 'boolean')
        throw validation([{ path: 'customerConsentConfirmed', message: 'MUST_BE_TRUE_OR_FALSE' }]);
      if (!Array.isArray(body.lines) || body.lines.length < 1 || body.lines.length > 50)
        throw validation([{ path: 'lines', message: 'LINES_COUNT' }]);
      return this.revise(
        'patch_admin_orders_id',
        (o) => {
          const keyOf = (l) => (l.variantId ? `${l.productId}:${l.variantId}` : String(l.productId));
          const quantities = o.lines.map((l) => l.quantity);
          const seen = new Set();
          body.lines.forEach((req, i) => {
            const n = o.lines.findIndex((l) => keyOf(l) === req?.orderLineId);
            if (n < 0 || seen.has(n)) throw validation([{ path: `lines[${i}].orderLineId`, message: 'LINE_NOT_IN_ORDER' }]);
            seen.add(n);
            if (typeof req.quantity !== 'string' || !/^\d+(\.\d+)?$/.test(req.quantity))
              throw validation([{ path: `lines[${i}].quantity`, message: 'QUANTITY_NOT_VALID' }]);
            quantities[n] = req.quantity;
          });
          return { expectedVersion: body.expectedVersion, quantities, note: `management edit: ${reason}` };
        },
        ctx,
      );
    },

    async revise(operationId, change, { id, body, actor, idempotencyKey, ip, requestId }) {
      const idem = parseIdempotencyKey(idempotencyKey);
      const _id = oidOf(id);
      if (!_id) throw notFound();
      const first = await orders.findOne({ _id });
      if (!first) throw notFound();
      if (!['CONFIRMED', 'PAYMENT_PENDING'].includes(first.status) || !NOT_PAID.includes(first.paymentStatus))
        throw conflict(
          'ORDER_STATUS_NOT_ALLOWED',
          first.status === 'PENDING_APPROVAL'
            ? 'Approve the order first; its price is checked again at approval.'
            : 'Only an approved order that has not been paid can be changed this way.',
        );
      // The caller's expectedVersion is checked inside the transaction, so a retry of a finished request gets the stored answer
      // and not a 412.
      const { quantities, note, onlyLower, expectedVersion } = change(first);
      let items;
      try {
        ({ items } = await catalogueRead.priceLines({
          user: { _id: first.customerUserId, principalType: 'CUSTOMER' },
          existingOrder: true,
          addressId: String(first.addressId),
          customerType: first.selectedCustomerType,
          lines: first.lines.map((l, n) => ({
            productId: String(l.productId),
            variantId: l.variantId ? String(l.variantId) : null,
            quantity: quantities[n],
            unitCode: l.unitCode,
          })),
        }));
      } catch (err) {
        if (err instanceof ApiError && err.status === 422)
          throw conflict('ORDER_CANNOT_BE_REPRICED', 'The customer address or customer type can no longer be used for this order.');
        throw err;
      }
      // A quantity the unit cannot hold (too many decimals, zero) is the caller's mistake: 422 with the line named.
      const invalid = items.flatMap((i, n) => (i.ok || i.kind !== 'invalid' ? [] : [{ path: `lines[${n}]`, message: i.reason }]));
      if (invalid.length) throw validation(invalid);
      if (onlyLower) {
        const wrong = items.flatMap((i, n) =>
          i.ok && (big(i.quantityMicro) > big(first.lines[n].quantityMicro) || big(i.quantityMicro) <= 0n)
            ? [{ path: `lines[${n}]`, message: 'MUST_BE_LOWER_AND_ABOVE_ZERO' }]
            : [],
        );
        if (wrong.length) throw validation(wrong);
      }
      const bad = items.flatMap((i, n) => (i.ok ? [] : [{ path: `lines[${n}]`, message: i.reason }]));
      if (bad.length)
        throw conflict('ORDER_CANNOT_BE_REPRICED', 'An item is no longer sold to this customer or has no price.', { errors: bad });
      const result = await executeIdempotent(
        { client, db },
        { scope: `${operationId}:${actor.id}:${id}`, key: idem, requestHash: requestHash({ operationId, id, body }) },
        async (session) => {
          const o = await orders.findOne({ _id }, { session });
          if (!o) throw notFound();
          if (!['CONFIRMED', 'PAYMENT_PENDING'].includes(o.status) || !NOT_PAID.includes(o.paymentStatus))
            throw conflict('ORDER_STATUS_NOT_ALLOWED', 'Only an approved order that has not been paid can be changed this way.');
          if (o.invoiceId) throw invoicedAlready();
          if (o.version !== first.version || (expectedVersion !== undefined && o.version !== expectedVersion)) throw stale();
          if (rules.samePricedLines(o.lines.map(comparable), items.map(comparable)))
            throw conflict('NOTHING_TO_CHANGE', 'This would leave the order exactly as it is.');
          const at = clock();
          const pendingId = String(new ObjectId());
          const re = coupons.reapply(items, o.appliedCoupons);
          const totals = rules.totalsOf(re.lines);
          const pendingPrice = {
            quoteId: pendingId,
            quoteHash: sha256(
              `${pendingId}:${hashOf({ customerId: String(o.customerUserId), addressId: String(o.addressId), type: o.selectedCustomerType, items: re.lines, coupons: re.applied })}`,
            ),
            previousTotalPaise: Number(o.totalPaise),
            totalPaise: totals.totalPaise,
            lines: re.lines.map(storedLine),
            appliedCoupons: re.applied,
            createdAt: at,
          };
          const done = await orders.findOneAndUpdate(
            { _id, version: o.version },
            {
              $set: { status: 'CONFIRMED', pendingPrice, priceHash: null, updatedAt: at },
              $inc: { version: 1 },
              $push: { statusHistory: { $each: [history('CONFIRMED', at, actor, note)], $slice: -60 } },
            },
            { session, returnDocument: 'after' },
          );
          if (!done) throw stale();
          // A payment started at the old price must not be paid: a capture that still arrives is kept and flagged for refund.
          await paymentsCol.updateMany(
            { orderId: _id, status: { $in: ['CREATED', 'PENDING'] } },
            { $set: { status: 'CANCELLED', updatedAt: at }, $inc: { version: 1 } },
            { session },
          );
          await audit(
            'ORDER_PRICE_REVISED',
            o,
            { totalPaise: Number(o.totalPaise), status: o.status, version: o.version },
            { totalPaise: totals.totalPaise, status: 'CONFIRMED', version: done.version, via: operationId },
            actor,
            { ip, requestId },
            session,
            note,
          );
          return { status: 200, body: toOrderResource(done) };
        },
        { clock },
      );
      return { status: result.status, data: result.body, version: result.body.version };
    },

    async reprice(ctx) {
      const { body } = ctx;
      const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
      if (reason.length < 3 || reason.length > 500) throw validation([{ path: 'reason', message: 'REASON_LENGTH' }]);
      if (!Number.isInteger(body.expectedVersion) || body.expectedVersion < 1)
        throw validation([{ path: 'expectedVersion', message: 'VERSION_NOT_VALID' }]);
      if (body.notes !== undefined && (typeof body.notes !== 'string' || body.notes.length > 500))
        throw validation([{ path: 'notes', message: 'NOTES_LENGTH' }]);
      return this.revise(
        'post_admin_orders_id_reprice',
        (o) => {
          return {
            expectedVersion: body.expectedVersion,
            quantities: o.lines.map((l) => l.quantity),
            note: `reprice: ${reason}${body.notes ? ` (${body.notes})` : ''}`,
          };
        },
        ctx,
      );
    },

    // The contract names one measured quantity and a unit, and no line: it applies to the one line sold in that unit. If two lines
    // share the unit the request is refused rather than guessed (D-0119).
    async setActualQuantity(ctx) {
      const { body } = ctx;
      if (typeof body.measuredQuantity !== 'string' || !/^\d+(\.\d+)?$/.test(body.measuredQuantity))
        throw validation([{ path: 'measuredQuantity', message: 'QUANTITY_NOT_VALID' }]);
      if (typeof body.unitCode !== 'string' || body.unitCode.length < 1 || body.unitCode.length > 20)
        throw validation([{ path: 'unitCode', message: 'UNIT_NOT_VALID' }]);
      if (body.measurementSource !== 'MANUAL') throw validation([{ path: 'measurementSource', message: 'MUST_BE_MANUAL' }]);
      if (body.reason !== undefined && (typeof body.reason !== 'string' || body.reason.length > 500))
        throw validation([{ path: 'reason', message: 'REASON_LENGTH' }]);
      return this.revise(
        'post_admin_orders_id_set_actual_quantity',
        (o) => {
          const hit = o.lines.map((l, n) => [l, n]).filter(([l]) => l.unitCode === body.unitCode);
          if (hit.length === 0) throw validation([{ path: 'unitCode', message: 'NO_LINE_WITH_THIS_UNIT' }]);
          if (hit.length > 1) throw validation([{ path: 'unitCode', message: 'MORE_THAN_ONE_LINE_WITH_THIS_UNIT' }]);
          const quantities = o.lines.map((l) => l.quantity);
          quantities[hit[0][1]] = body.measuredQuantity;
          return { quantities, note: `actual quantity ${body.measuredQuantity} ${body.unitCode}${body.reason ? `: ${body.reason}` : ''}` };
        },
        ctx,
      );
    },

    // A line is named by its product id, or "productId:variantId" for a variant (the contract has no line id and one product or
    // variant appears once per order). Quantities may only go down, and never to zero: to drop a line, cancel or reject (D-0119).
    async partialFulfilment(ctx) {
      const { body } = ctx;
      const ref = typeof body.customerConsentReference === 'string' ? body.customerConsentReference.trim() : '';
      if (ref.length < 1 || ref.length > 200) throw validation([{ path: 'customerConsentReference', message: 'REFERENCE_LENGTH' }]);
      if (!Array.isArray(body.lines) || body.lines.length < 1 || body.lines.length > 50)
        throw validation([{ path: 'lines', message: 'LINES_COUNT' }]);
      return this.revise(
        'post_admin_orders_id_partial_fulfilment',
        (o) => {
          const keyOf = (l) => (l.variantId ? `${l.productId}:${l.variantId}` : String(l.productId));
          const quantities = o.lines.map((l) => l.quantity);
          const seen = new Set();
          body.lines.forEach((req, i) => {
            const n = o.lines.findIndex((l) => keyOf(l) === req?.orderLineId);
            if (n < 0 || seen.has(n)) throw validation([{ path: `lines[${i}].orderLineId`, message: 'LINE_NOT_IN_ORDER' }]);
            seen.add(n);
            if (typeof req.fulfilledQuantity !== 'string' || !/^\d+(\.\d+)?$/.test(req.fulfilledQuantity))
              throw validation([{ path: `lines[${i}].fulfilledQuantity`, message: 'QUANTITY_NOT_VALID' }]);
            if (req.unitCode !== undefined && req.unitCode !== o.lines[n].unitCode)
              throw validation([{ path: `lines[${i}].unitCode`, message: 'UNIT_MISMATCH' }]);
            quantities[n] = req.fulfilledQuantity;
          });
          return { quantities, note: `partial fulfilment, customer consent: ${ref}`, onlyLower: true };
        },
        ctx,
      );
    },

    // The day the farm expects the order to be collected (PRD 3.2: the farm manages the schedule; the customer picks no slot).
    async setCollectionDate({ id, body, actor, idempotencyKey, ip, requestId }) {
      const idem = parseIdempotencyKey(idempotencyKey);
      if (!Number.isInteger(body.expectedVersion) || body.expectedVersion < 1)
        throw validation([{ path: 'expectedVersion', message: 'VERSION_NOT_VALID' }]);
      const _id = oidOf(id);
      if (!_id) throw notFound();
      const result = await executeIdempotent(
        { client, db },
        {
          scope: `put_admin_orders_id_collection_date:${actor.id}:${id}`,
          key: idem,
          requestHash: requestHash({ operationId: 'put_admin_orders_id_collection_date', id, body }),
        },
        async (session) => {
          const o = await orders.findOne({ _id }, { session });
          if (!o) throw notFound();
          if (!rules.COLLECTION_DATE_STATUSES.includes(o.status))
            throw conflict('ORDER_NOT_SCHEDULABLE', 'A collection date can be set only on an approved order that is not yet collected.');
          if (o.version !== body.expectedVersion) throw stale();
          const at = clock();
          const closures = await db.collection('settings').findOne({ key: 'FARM_CLOSURES' }, { session });
          const checked = rules.checkCollectionDate(body.date, { today: indiaDay(at), closedDates: closures?.value.dates ?? [] });
          if (!checked.ok) throw validation([{ path: checked.field, message: checked.reason }]);
          if ((o.collectionDate ?? null) === checked.value) throw conflict('NOTHING_TO_CHANGE', 'The collection date is already this.');
          const done = await orders.findOneAndUpdate(
            { _id, version: o.version },
            { $set: { collectionDate: checked.value, updatedAt: at }, $inc: { version: 1 } },
            { session, returnDocument: 'after' },
          );
          if (!done) throw stale();
          await audit(
            'ORDER_COLLECTION_DATE_SET',
            o,
            { collectionDate: o.collectionDate ?? null, version: o.version },
            { collectionDate: checked.value, version: done.version },
            actor,
            { ip, requestId },
            session,
          );
          return { status: 200, body: toOrderResource(done) };
        },
        { clock },
      );
      return { status: result.status, data: result.body, version: result.body.version };
    },

    async reject({ id, body, actor, idempotencyKey, ip, requestId }) {
      const idem = parseIdempotencyKey(idempotencyKey);
      const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
      if (reason.length < 5 || reason.length > 1000) throw validation([{ path: 'reason', message: 'REASON_LENGTH' }]);
      if (!Number.isInteger(body.expectedVersion) || body.expectedVersion < 1)
        throw validation([{ path: 'expectedVersion', message: 'VERSION_NOT_VALID' }]);
      const _id = oidOf(id);
      if (!_id) throw notFound();
      const result = await executeIdempotent(
        { client, db },
        {
          scope: `post_admin_orders_id_reject:${actor.id}:${id}`,
          key: idem,
          requestHash: requestHash({ operationId: 'post_admin_orders_id_reject', id, body }),
        },
        async (session) => {
          const o = await orders.findOne({ _id }, { session });
          if (!o) throw notFound();
          if (o.status !== 'PENDING_APPROVAL') throw conflict('ORDER_NOT_PENDING', 'Only an order waiting for approval can be rejected.');
          if (o.version !== body.expectedVersion) throw stale();
          const at = clock();
          const done = await orders.findOneAndUpdate(
            { _id, version: o.version, status: 'PENDING_APPROVAL' },
            {
              $set: { status: 'REJECTED', statusReason: reason, updatedAt: at },
              $inc: { version: 1 },
              $push: { statusHistory: { $each: [history('REJECTED', at, actor, reason)], $slice: -60 } },
            },
            { session, returnDocument: 'after' },
          );
          if (!done) throw stale();
          await coupons.release(session, { orderId: _id, at });
          await audit(
            'ORDER_REJECTED',
            o,
            { status: o.status, version: o.version },
            { status: 'REJECTED', version: done.version },
            actor,
            { ip, requestId },
            session,
            reason,
          );
          return { status: 200, body: toOrderResource(done) };
        },
        { clock },
      );
      return { status: result.status, data: result.body, version: result.body.version };
    },
  });
}
