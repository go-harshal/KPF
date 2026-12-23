// What a customer sees of the catalogue, and the price for one line (D-0114). The server decides everything:
//  - a customer shops as ONE of the types the account is approved for, at ONE of their own active addresses; both come from the
//    request (customerType, addressId) or, when left out, from the account (the one approved type; the default address). A type
//    the account is not approved for is refused. The PIN code is that address's.
//  - only PUBLISHED, VISIBLE products of a PUBLISHED category that serve that PIN code for that type are listed or readable;
//    anything else is a 404, as if it did not exist. A management session sees every published, visible product (no customer data)
//    and, for a price, must name previewCustomerType and previewPin.
//  - the price is the published rule that applies now (shared price-resolver). No rule, no price: 409 PRICE_NOT_AVAILABLE
//    ("Contact Us"). Nothing is defaulted or guessed.
import { ObjectId } from 'mongodb';
import { ApiError, orderRules, priceResolver as resolver } from '@kpf/shared';
import { CATEGORIES, PRICE_CLASS_DEFAULTS, PRICE_RULES, PRICING_CLASSES, PRODUCTS, UNITS } from '../db/catalogue.js';
import { CUSTOMER_ADDRESSES, CUSTOMER_PROFILES } from '../db/customers.js';
import { INVENTORY_BALANCES, LOCATION_CODE } from '../db/inventory.js';
import { decodeCursor, encodeCursor } from './onboarding-service.js';
import { parseLimit } from './session-service.js';

const TYPES = ['TRADER', 'RESTAURANT', 'SHOP_OWNER', 'CUSTOMER'];
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const invalid = (path, message, status = 422) =>
  new ApiError(status, status === 400 ? 'BAD_REQUEST' : 'VALIDATION_ERROR', 'Validation failed', 'The request is not valid.', {
    meta: { errors: [{ path, message }] },
  });
const oidOf = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);

export function toCustomerProductResource(p) {
  return {
    id: String(p._id),
    sku: p.sku,
    name: p.name,
    ...(p.description ? { description: p.description } : {}),
    ...(p.storageInstructions ? { storageInstructions: p.storageInstructions } : {}),
    ...(p.qualityInformation ? { qualityInformation: p.qualityInformation } : {}),
    categoryId: String(p.categoryId),
    unitCode: p.unitCode,
    variants: p.variants
      .filter((v) => v.isActive)
      .map((v) => ({
        id: String(v._id),
        code: v.code,
        name: v.name,
        ...(v.attributes && Object.keys(v.attributes).length > 0 ? { attributes: v.attributes } : {}),
        ...(v.attributesHi && Object.keys(v.attributesHi).length > 0 ? { attributesHi: v.attributesHi } : {}),
        unitCode: p.unitCode,
      })),
    visibility: p.visibility,
    orderable: p.orderable !== false,
    status: p.status,
    imageAssetIds: p.imageAssetIds.map(String),
  };
}
const toCustomerCategoryResource = (c) => ({
  id: String(c._id),
  code: c.code,
  name: c.name,
  ...(c.description ? { description: c.description } : {}),
  ...(c.parentId ? { parentId: String(c.parentId) } : {}),
  sortOrder: c.sortOrder,
  status: c.status,
});

export function createCatalogueReadService({ db, clock = () => new Date() }) {
  const products = db.collection(PRODUCTS);
  const categories = db.collection(CATEGORIES);
  const units = db.collection(UNITS);
  const rulesCol = db.collection(PRICE_RULES);
  const classes = db.collection(PRICING_CLASSES);
  const defaults = db.collection(PRICE_CLASS_DEFAULTS);
  const profiles = db.collection(CUSTOMER_PROFILES);
  const addresses = db.collection(CUSTOMER_ADDRESSES);
  const geo = db.collection('geoNodes');
  const balances = db.collection(INVENTORY_BALANCES);
  const isCustomer = (user) => user.principalType === 'CUSTOMER';

  // Who is shopping, as which type, at which PIN code, and with which account class. Management: the preview values, nothing else.
  async function selection({ user, query, needsPreview }) {
    if (isCustomer(user)) {
      for (const f of ['previewCustomerType', 'previewPin']) if (query[f] !== undefined) throw invalid(f, 'NOT_FOR_CUSTOMERS', 400);
      const profile = await profiles.findOne({ userId: user._id });
      const approved = profile?.customerTypes ?? [];
      let type = query.customerType;
      if (type === undefined) {
        if (approved.length !== 1) throw invalid('customerType', 'CUSTOMER_TYPE_REQUIRED');
        type = approved[0];
      } else if (!TYPES.includes(type) || !approved.includes(type)) throw invalid('customerType', 'CUSTOMER_TYPE_NOT_APPROVED');
      let address;
      if (query.addressId !== undefined) {
        const id = oidOf(query.addressId);
        address = id ? await addresses.findOne({ _id: id, customerUserId: user._id, isActive: true }) : null;
        if (!address) throw invalid('addressId', 'ADDRESS_NOT_FOUND');
      } else {
        address = await addresses.findOne({ customerUserId: user._id, isActive: true }, { sort: { isDefault: -1, createdAt: 1, _id: 1 } });
        if (!address) throw invalid('addressId', 'ADDRESS_REQUIRED');
      }
      return { customer: true, type, address, pinCodeId: address.pinCodeId, accountClassId: profile?.pricingClassId ?? null };
    }
    for (const f of ['customerType', 'addressId']) if (query[f] !== undefined) throw invalid(f, 'NOT_FOR_MANAGEMENT', 400);
    if (!needsPreview) return { customer: false };
    if (query.previewCustomerType === undefined || !TYPES.includes(query.previewCustomerType))
      throw invalid('previewCustomerType', 'REQUIRED');
    if (typeof query.previewPin !== 'string' || !/^[0-9]{6}$/.test(query.previewPin)) throw invalid('previewPin', 'REQUIRED');
    const pin = await geo.findOne({ type: 'PIN_CODE', code: query.previewPin, active: true }, { projection: { _id: 1 } });
    if (!pin) throw invalid('previewPin', 'PIN_CODE_NOT_SERVED');
    return { customer: false, type: query.previewCustomerType, pinCodeId: pin._id, accountClassId: null };
  }

  const visibleFilter = async (sel) => {
    const published = await categories.find({ status: 'PUBLISHED' }, { projection: { _id: 1 } }).toArray();
    const filter = { status: 'PUBLISHED', visibility: 'VISIBLE', categoryId: { $in: published.map((c) => c._id) } };
    if (sel.customer) {
      filter['serviceability.pinCodeIds'] = sel.pinCodeId;
      filter['serviceability.customerTypes'] = sel.type;
    }
    return filter;
  };

  // The pricing class in force: the account's own when active, else the default for this type and PIN code when active, else none.
  async function classFor(sel) {
    for (const candidate of [
      sel.accountClassId,
      (await defaults.findOne({ pinCodeId: sel.pinCodeId, customerType: sel.type }))?.pricingClassId ?? null,
    ]) {
      if (!candidate) continue;
      const c = await classes.findOne({ _id: candidate }, { projection: { status: 1 } });
      if (c?.status === 'ACTIVE') return candidate;
    }
    return null;
  }

  /**
   * Price a basket of lines for a customer (cart, quote, order). Returns { sel, items } with one item per line, in order. An item is
   * either priced ({ ok: true, productId, productName, variantId, variantName, quantity, quantityMicro, unitCode, unitPricePaise,
   * lineTotalPaise, gstRateBps, gstIncludedPaise, priceRuleId, priceRuleVersion }) or failed ({ ok: false, kind: 'invalid' | 'noprice',
   * reason }). 'invalid' means the line cannot be sold to this customer at all (not served, wrong unit, bad quantity); 'noprice' means
   * it is sold but has no price now. Eligibility is decided here, on the server, from the account and the address.
   */
  async function priceLines({ user, addressId, customerType, lines, existingOrder = false }) {
    const sel = await selection({ user, query: { addressId, customerType }, needsPreview: false });
    if (!sel.customer) throw new TypeError('priceLines is for customers');
    const now = clock();
    const ids = [...new Set(lines.map((l) => l.productId))].map((x) => new ObjectId(x));
    const filter = await visibleFilter(sel);
    const prods = new Map((await products.find({ ...filter, _id: { $in: ids } }).toArray()).map((p) => [String(p._id), p]));
    const unitDocs = new Map();
    for (const p of prods.values())
      if (!unitDocs.has(String(p.unitId)))
        unitDocs.set(String(p.unitId), await units.findOne({ _id: p.unitId }, { projection: { precision: 1 } }));
    const classId = await classFor(sel);
    const stored = ids.length
      ? await rulesCol.find({ productId: { $in: ids }, state: 'PUBLISHED', customerType: sel.type, pinCodeId: sel.pinCodeId }).toArray()
      : [];
    const items = lines.map((l) => {
      const fail = (kind, reason) => ({ ok: false, kind, reason, productId: l.productId });
      const p = prods.get(l.productId);
      if (!p) return fail('invalid', 'PRODUCT_NOT_AVAILABLE');
      // Switching ordering off stops new carts and orders; staff can still approve and correct an order already placed.
      // the name goes with the refusal so a saved cart can still say which line it is
      if (p.orderable === false && !existingOrder) return { ...fail('invalid', 'NOT_ORDERABLE'), productName: p.name };
      if (l.unitCode !== p.unitCode) return fail('invalid', 'UNIT_DIFFERS_FROM_PRODUCT');
      const active = p.variants.filter((v) => v.isActive);
      let variant = null;
      if (l.variantId !== null) {
        variant = active.find((v) => String(v._id) === l.variantId);
        if (!variant) return fail('invalid', 'VARIANT_NOT_FOUND_OR_INACTIVE');
      } else if (active.length > 0) return fail('invalid', 'VARIANT_REQUIRED');
      const q = resolver.quantityMicro(l.quantity, unitDocs.get(String(p.unitId))?.precision ?? 0);
      if (!q.ok) return fail('invalid', q.reason);
      const hit = resolver.resolvePrice({
        rules: stored.filter((r) => String(r.productId) === l.productId),
        variantId: variant ? variant._id : null,
        classId,
        qty: q.micro,
        now,
      });
      const base = {
        productId: l.productId,
        categoryId: p.categoryId ? String(p.categoryId) : null,
        productName: p.name,
        variantId: variant ? String(variant._id) : null,
        variantName: variant ? variant.name : null,
        quantity: l.quantity,
        quantityMicro: q.micro,
        unitCode: p.unitCode,
      };
      if (!hit) return { ...base, ok: false, kind: 'noprice', reason: 'PRICE_NOT_AVAILABLE' };
      const total = resolver.lineTotalPaise(hit.unitPricePaise, q.micro);
      if (total === null) return fail('invalid', 'QUANTITY_TOO_LARGE');
      const gstRateBps = p.gstRateBps ?? null;
      return {
        ...base,
        ok: true,
        unitPricePaise: hit.unitPricePaise,
        lineTotalPaise: total,
        gstRateBps,
        taxCode: p.taxCode ?? null, // the HSN the invoice will print
        // A rule cannot be published without a GST rate, so a priced line has one; the guard keeps a bad record from crashing a cart.
        gstIncludedPaise: gstRateBps === null ? 0 : orderRules.gstIncludedPaise(total, gstRateBps),
        priceRuleId: String(hit.rule._id),
        priceRuleVersion: hit.rule.version,
      };
    });
    return { sel, items };
  }

  // PRD 9.3: customers see Available or Unavailable, never a quantity. A product with variants is available when any option that
  // can still be bought has stock; otherwise its own balance counts. No balance recorded means no saleable stock.
  async function withAvailability(rows) {
    if (rows.length === 0) return [];
    const stocked = await balances
      .find(
        { locationCode: LOCATION_CODE, productId: { $in: rows.map((p) => p._id) }, onHandMicro: { $gt: 0 } },
        { projection: { _id: 0, productId: 1, variantId: 1 } },
      )
      .toArray();
    const keys = new Set(stocked.map((b) => `${b.productId}:${b.variantId ?? ''}`));
    return rows.map((p) => {
      const active = p.variants.filter((v) => v.isActive);
      const available = active.length > 0 ? active.some((v) => keys.has(`${p._id}:${v._id}`)) : keys.has(`${p._id}:`);
      return { ...toCustomerProductResource(p), availability: available ? 'AVAILABLE' : 'UNAVAILABLE' };
    });
  }

  return Object.freeze({
    priceLines,
    async listCategories({ query = {} }) {
      const limit = parseLimit(query.limit);
      const filter = { status: 'PUBLISHED' };
      if (query.cursor !== undefined) {
        const c = decodeCursor(query.cursor);
        filter.$and = [{ $or: [{ createdAt: { $gt: c.t } }, { createdAt: c.t, _id: { $gt: c.i } }] }];
      }
      const rows = await categories
        .find(filter)
        .sort({ createdAt: 1, _id: 1 })
        .limit(limit + 1)
        .toArray();
      const more = rows.length > limit;
      const shown = more ? rows.slice(0, limit) : rows;
      return { items: shown.map(toCustomerCategoryResource), nextCursor: more ? encodeCursor(shown[shown.length - 1]) : null };
    },

    async listProducts({ user, query = {} }) {
      const limit = parseLimit(query.limit);
      const sel = await selection({ user, query, needsPreview: false });
      const filter = await visibleFilter(sel);
      if (query.categoryId !== undefined) {
        const c = oidOf(query.categoryId);
        if (!c) throw invalid('categoryId', 'ID_NOT_VALID');
        filter.categoryId = { $in: filter.categoryId.$in.filter((x) => String(x) === String(c)) };
      }
      if (query.cursor !== undefined) {
        const c = decodeCursor(query.cursor);
        filter.$and = [{ $or: [{ createdAt: { $gt: c.t } }, { createdAt: c.t, _id: { $gt: c.i } }] }];
      }
      const rows = await products
        .find(filter)
        .sort({ createdAt: 1, _id: 1 })
        .limit(limit + 1)
        .toArray();
      const more = rows.length > limit;
      const shown = more ? rows.slice(0, limit) : rows;
      return { items: await withAvailability(shown), nextCursor: more ? encodeCursor(shown[shown.length - 1]) : null };
    },

    async getProduct({ user, id, query = {} }) {
      const sel = await selection({ user, query, needsPreview: false });
      const _id = oidOf(id);
      const p = _id ? await products.findOne({ ...(await visibleFilter(sel)), _id }) : null;
      if (!p) throw notFound();
      return { status: 200, data: (await withAvailability([p]))[0] };
    },

    async price({ user, id, query = {} }) {
      const sel = await selection({ user, query, needsPreview: true });
      const _id = oidOf(id);
      const p = _id ? await products.findOne({ ...(await visibleFilter(sel)), _id }) : null;
      if (!p) throw notFound();
      if (!sel.customer) {
        const served =
          p.serviceability.pinCodeIds.some((x) => String(x) === String(sel.pinCodeId)) && p.serviceability.customerTypes.includes(sel.type);
        if (!served) throw notFound();
      }
      if (query.unitCode !== undefined && query.unitCode !== p.unitCode) throw invalid('unitCode', 'UNIT_DIFFERS_FROM_PRODUCT');
      const active = p.variants.filter((v) => v.isActive);
      let variantId = null;
      if (query.variantId !== undefined) {
        const v = active.find((x) => String(x._id) === query.variantId);
        if (!v) throw invalid('variantId', 'VARIANT_NOT_FOUND_OR_INACTIVE');
        variantId = v._id;
      } else if (active.length > 0) throw invalid('variantId', 'VARIANT_REQUIRED');
      const unit = await units.findOne({ _id: p.unitId }, { projection: { precision: 1 } });
      const q = resolver.quantityMicro(query.quantity ?? '1', unit?.precision ?? 0);
      if (!q.ok) throw invalid('quantity', q.reason);
      // The class: the account's own when active, else the default for this type and PIN code when active, else none.
      let classId = null;
      for (const candidate of [
        sel.accountClassId,
        (await defaults.findOne({ pinCodeId: sel.pinCodeId, customerType: sel.type }))?.pricingClassId ?? null,
      ]) {
        if (!candidate) continue;
        const c = await classes.findOne({ _id: candidate }, { projection: { status: 1 } });
        if (c?.status === 'ACTIVE') {
          classId = candidate;
          break;
        }
      }
      const now = clock();
      const stored = await rulesCol
        .find({ productId: p._id, state: 'PUBLISHED', customerType: sel.type, pinCodeId: sel.pinCodeId })
        .limit(200)
        .toArray();
      const hit = resolver.resolvePrice({ rules: stored, variantId, classId, qty: q.micro, now });
      if (!hit) throw new ApiError(409, 'PRICE_NOT_AVAILABLE', 'No price', 'There is no price for this item. Contact us.');
      const total = resolver.lineTotalPaise(hit.unitPricePaise, q.micro);
      if (total === null) throw invalid('quantity', 'QUANTITY_TOO_LARGE');
      return {
        status: 200,
        data: {
          productId: String(p._id),
          ...(variantId ? { variantId: String(variantId) } : {}),
          unitCode: p.unitCode,
          quantity: query.quantity ?? '1',
          unitPricePaise: hit.unitPricePaise,
          lineSubtotalPaise: total,
          discountPaise: 0,
          gstIncluded: true,
          ...(p.gstRateBps !== null && p.gstRateBps !== undefined ? { gstRateBps: p.gstRateBps } : {}),
          lineTotalPaise: total,
          currency: 'INR',
          priceRuleId: String(hit.rule._id),
          priceVersion: hit.rule.version,
        },
      };
    },
  });
}
