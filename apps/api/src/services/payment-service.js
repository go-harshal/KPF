// Razorpay payments (D-0117; PRD 13.1-13.2; Blueprint 5.3.10).
//  - A payment is created only for an approved order waiting for payment, at exactly the price hash the customer saw.
//  - Money is never trusted from the browser. The webhook is verified over the raw bytes, stored once by its event id, and a capture is
//    confirmed against the provider's own record (server-to-server) before anything changes.
//  - A verified capture deducts stock ONCE (inventory deductSale, same transaction) and moves the order to PROCESSING. If stock is short,
//    the money stays captured, the order goes to STOCK_EXCEPTION and an exception row is opened for staff. If the order can no longer be
//    paid (cancelled or rejected meanwhile) the payment is marked refundRequired for the Super Admin.
import { Long, ObjectId } from 'mongodb';
import { ApiError } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { COUPON_REDEMPTIONS } from '../db/coupons.js';
import { executeIdempotent, parseIdempotencyKey, requestHash } from '../db/idempotency.js';
import { INVENTORY_BALANCES, LOCATION_CODE } from '../db/inventory.js';
import { ORDERS } from '../db/orders.js';
import { PAYMENT_EVENTS, PAYMENTS, STOCK_EXCEPTIONS } from '../db/payments.js';
import { runInTransaction } from '../db/transaction.js';
import { verifyWebhookSignature } from './razorpay-gateway.js';

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const conflict = (code, detail, meta) => new ApiError(409, code, 'Not allowed', detail, meta ? { meta } : undefined);
const validation = (errors) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', { meta: { errors } });
const oidOf = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);
const L = (n) => Long.fromBigInt(BigInt(n));
const big = (v) => (typeof v === 'bigint' ? v : BigInt(Long.isLong(v) ? v.toString() : v));
const iso = (d) => (d ? new Date(d).toISOString() : undefined);
const SYSTEM = Object.freeze({ id: null, role: 'SYSTEM', fullName: 'Payment webhook' });

export function toPaymentResource(p) {
  return {
    id: String(p._id),
    orderId: String(p.orderId),
    provider: 'RAZORPAY',
    providerOrderId: p.providerOrderId,
    ...(p.providerPaymentId ? { providerPaymentId: p.providerPaymentId } : {}),
    status: p.status,
    amountPaise: Number(p.amountPaise),
    currency: 'INR',
    ...(p.capturedAt ? { capturedAt: iso(p.capturedAt) } : {}),
    ...(p.providerFeePaise !== null && p.providerFeePaise !== undefined ? { providerFeePaise: Number(p.providerFeePaise) } : {}),
    createdAt: iso(p.createdAt),
    version: p.version,
  };
}

export function createPaymentService({ client, db, clock = () => new Date(), gateway = null, webhookSecret = null, inventory }) {
  const payments = db.collection(PAYMENTS);
  const events = db.collection(PAYMENT_EVENTS);
  const exceptions = db.collection(STOCK_EXCEPTIONS);
  const orders = db.collection(ORDERS);
  const balances = db.collection(INVENTORY_BALANCES);

  const notConfigured = () =>
    new ApiError(503, 'PAYMENTS_NOT_CONFIGURED', 'Payments unavailable', 'Online payment is not set up yet. Please try again later.');
  const history = (status, at, note) => ({ status, at, by: null, note });

  const audit = (action, target, before, after, actor, { ip, requestId } = {}, session, reason = null) =>
    appendAuditEvent(
      db,
      {
        actorUserId: actor.id ? String(actor.id) : null,
        actorRole: actor.role,
        actorName: actor.fullName,
        action,
        module: 'payments',
        targetType: 'payment',
        targetId: String(target._id),
        before,
        after,
        ip: ip ?? null,
        requestId: requestId ?? null,
        reason,
      },
      { session, clock },
    );

  return Object.freeze({
    configured: () => Boolean(gateway && webhookSecret),

    async ownerOf(id) {
      const _id = oidOf(id);
      const p = _id ? await payments.findOne({ _id }, { projection: { customerUserId: 1 } }) : null;
      return p ? { ownerId: String(p.customerUserId) } : null;
    },

    async get({ user, id }) {
      const _id = oidOf(id);
      const p = _id ? await payments.findOne({ _id, customerUserId: user._id }) : null;
      if (!p) throw notFound();
      return { status: 200, data: toPaymentResource(p), version: p.version };
    },

    async createRazorpay({ user, id, body, idempotencyKey, ip, requestId }) {
      if (!gateway) throw notConfigured();
      const idem = parseIdempotencyKey(idempotencyKey);
      if (typeof body.quoteHash !== 'string' || !/^[0-9a-f]{64}$/.test(body.quoteHash))
        throw validation([{ path: 'quoteHash', message: 'HASH_NOT_VALID' }]);
      const orderId = oidOf(id);
      if (!orderId) throw notFound();
      const result = await executeIdempotent(
        { client, db },
        {
          scope: `post_orders_id_payments_razorpay:${user._id}:${id}`,
          key: idem,
          requestHash: requestHash({ operationId: 'post_orders_id_payments_razorpay', id, body: { quoteHash: body.quoteHash } }),
        },
        async (session) => {
          const o = await orders.findOne({ _id: orderId, customerUserId: user._id }, { session });
          if (!o) throw notFound();
          if (o.status !== 'PAYMENT_PENDING') throw conflict('ORDER_NOT_PAYABLE', 'This order is not waiting for payment.');
          if (!o.priceHash || o.priceHash !== body.quoteHash)
            throw conflict('PRICE_HASH_MISMATCH', 'The price you are paying does not match this order. Reload the order.');
          const amountPaise = Number(o.totalPaise);
          if (!Number.isInteger(amountPaise) || amountPaise < 100) throw conflict('ORDER_NOT_PAYABLE', 'This order has no payable amount.');
          // One open payment per order: a repeated call with a new key returns the open one instead of creating a second.
          const open = await payments.findOne({ orderId, status: { $in: ['CREATED', 'PENDING'] } }, { session });
          if (open && Number(open.amountPaise) === amountPaise && open.priceHash === o.priceHash)
            return { status: 200, body: toPaymentResource(open) };
          const provider = await gateway.createOrder({
            amountPaise,
            receipt: String(o.orderNumber),
            notes: { orderNumber: String(o.orderNumber) },
          });
          const at = clock();
          const doc = {
            orderId,
            customerUserId: user._id,
            provider: 'RAZORPAY',
            providerOrderId: provider.id,
            providerPaymentId: null,
            status: 'CREATED',
            amountPaise,
            currency: 'INR',
            priceHash: o.priceHash,
            capturedAt: null,
            providerFeePaise: null,
            failureCode: null,
            refundRequired: null,
            version: 1,
            createdAt: at,
            updatedAt: at,
          };
          const { insertedId } = await payments.insertOne(doc, { session });
          const actor = { id: user._id, role: 'CUSTOMER', fullName: user.fullName ?? 'Customer' };
          await audit(
            'PAYMENT_CREATED',
            { _id: insertedId },
            null,
            { orderId: String(orderId), amountPaise, status: 'CREATED' },
            actor,
            { ip, requestId },
            session,
          );
          return { status: 201, body: toPaymentResource({ _id: insertedId, ...doc }) };
        },
        { clock },
      );
      return { status: result.status, data: result.body, version: result.body.version };
    },

    /**
     * Provider webhook. `raw` is the exact request bytes. Returns the acknowledgement. A bad signature is 401 and nothing is stored.
     * Anything the provider could not know is checked before it is believed: a capture is confirmed with the provider's own record.
     */
    async handleWebhook({ raw, signature, eventId, body, requestId }) {
      if (!gateway || !webhookSecret) throw notConfigured();
      if (!verifyWebhookSignature(raw, signature, webhookSecret))
        throw new ApiError(401, 'INVALID_SIGNATURE', 'Not accepted', 'The signature is not valid.');
      if (typeof eventId !== 'string' || !eventId || eventId.length > 200)
        throw validation([{ path: 'X-Razorpay-Event-Id', message: 'EVENT_ID_NOT_VALID' }]);
      if (await events.findOne({ eventId }, { projection: { _id: 1 } })) return { accepted: true, eventId, duplicate: true };

      const type = typeof body?.event === 'string' ? body.event.slice(0, 80) : 'unknown';
      const entity = body?.payload?.payment?.entity ?? {};
      const providerPaymentId = typeof entity.id === 'string' ? entity.id : null;
      const providerOrderId = typeof entity.order_id === 'string' ? entity.order_id : null;
      const base = { eventId, eventType: type, providerOrderId, providerPaymentId };
      const record = (outcome, session) => events.insertOne({ ...base, outcome, receivedAt: clock() }, { session });
      const isCapture = type === 'payment.captured' || type === 'order.paid';
      const isFailure = type === 'payment.failed';
      const ack = { accepted: true, eventId };

      const payment = providerOrderId ? await payments.findOne({ providerOrderId }) : null;
      if (!payment || !providerPaymentId || (!isCapture && !isFailure)) {
        await recordOnce(record, 'IGNORED');
        return ack;
      }

      if (isFailure) {
        await recordIn(client, async (session) => {
          const at = clock();
          const done = await payments.findOneAndUpdate(
            { _id: payment._id, status: { $in: ['CREATED', 'PENDING'] } },
            {
              $set: {
                status: 'FAILED',
                providerPaymentId,
                failureCode: String(entity.error_code ?? 'UNKNOWN').slice(0, 60),
                updatedAt: at,
              },
              $inc: { version: 1 },
            },
            { session, returnDocument: 'after' },
          );
          if (done)
            await audit('PAYMENT_FAILED', payment, { status: payment.status }, { status: 'FAILED' }, SYSTEM, { requestId }, session);
          await record(done ? 'APPLIED' : 'IGNORED', session);
        });
        return ack;
      }

      // Capture: ask the provider itself before believing it.
      const remote = await gateway.fetchPayment(providerPaymentId);
      const agrees =
        remote.status === 'captured' && remote.orderId === payment.providerOrderId && remote.amountPaise === Number(payment.amountPaise);
      if (!agrees) {
        await recordOnce(record, 'MISMATCH');
        await appendAuditEvent(
          db,
          {
            actorUserId: null,
            actorRole: 'SYSTEM',
            actorName: SYSTEM.fullName,
            action: 'PAYMENT_CAPTURE_MISMATCH',
            module: 'payments',
            targetType: 'payment',
            targetId: String(payment._id),
            before: null,
            after: { eventId },
            ip: null,
            requestId: requestId ?? null,
            reason: null,
          },
          { clock },
        );
        return ack;
      }
      const fee = remote.feePaise;
      try {
        await recordIn(client, (session) => applyCapture(session, { payment, providerPaymentId, fee, record, requestId, shortage: null }));
      } catch (err) {
        if (!(err instanceof ApiError) || err.code !== 'INSUFFICIENT_STOCK') throw err;
        // Short of stock: the transaction above rolled back whole. Keep the money, park the order, tell staff exactly what is short.
        const shortage = await shortageOf(payment.orderId);
        await recordIn(client, (session) => applyCapture(session, { payment, providerPaymentId, fee, record, requestId, shortage }));
      }
      return ack;
    },
  });

  // A duplicate delivery racing us loses on the unique event id: that is a normal "already done", not an error.
  async function recordOnce(record, outcome) {
    try {
      await record(outcome, undefined);
    } catch (err) {
      if (err?.code !== 11000) throw err;
    }
  }
  async function recordIn(c, fn) {
    try {
      await runInTransaction(c, fn);
    } catch (err) {
      if (err?.code === 11000 && /uniq_event/.test(String(err.message))) return;
      throw err;
    }
  }

  async function shortageOf(orderId) {
    const o = await orders.findOne({ _id: orderId });
    const out = [];
    for (const l of o.lines) {
      const bal = await balances.findOne({ locationCode: LOCATION_CODE, productId: l.productId, variantId: l.variantId ?? null });
      const have = bal ? big(bal.onHandMicro) : 0n;
      if (have < big(l.quantityMicro))
        out.push({
          productId: l.productId,
          variantId: l.variantId ?? null,
          requiredMicro: big(l.quantityMicro),
          availableMicro: have,
          unitCode: l.unitCode,
        });
    }
    return out;
  }

  async function applyCapture(session, { payment, providerPaymentId, fee, record, requestId, shortage }) {
    const at = clock();
    const fresh = await payments.findOne({ _id: payment._id }, { session });
    if (!fresh || fresh.status === 'CAPTURED') return record('IGNORED', session);
    const o = await orders.findOne({ _id: payment.orderId }, { session });
    const payable = o && o.status === 'PAYMENT_PENDING';
    await payments.updateOne(
      { _id: payment._id, version: fresh.version },
      {
        $set: {
          status: 'CAPTURED',
          providerPaymentId,
          capturedAt: at,
          providerFeePaise: fee === null || fee === undefined ? null : fee,
          refundRequired: payable ? null : true,
          updatedAt: at,
        },
        $inc: { version: 1 },
      },
      { session },
    );
    await audit(
      'PAYMENT_CAPTURED',
      payment,
      { status: fresh.status },
      { status: 'CAPTURED', orderPayable: Boolean(payable) },
      SYSTEM,
      { requestId },
      session,
    );
    if (payable) {
      // Paid: the coupon uses this order was holding are now final (PRD 15.2: not given back after payment).
      await db
        .collection(COUPON_REDEMPTIONS)
        .updateMany({ orderId: o._id, status: 'HELD' }, { $set: { status: 'CONSUMED', updatedAt: at } }, { session });
      if (shortage === null) {
        await inventory.deductSale(session, {
          lines: o.lines.map((l) => ({ productId: l.productId, variantId: l.variantId ?? null, quantityMicro: big(l.quantityMicro) })),
          referenceType: 'ORDER',
          referenceId: String(o._id),
          requestId: requestId ?? null,
          postedAt: at,
        });
        await orders.updateOne(
          { _id: o._id, version: o.version },
          {
            $set: { status: 'PROCESSING', paymentStatus: 'CAPTURED', updatedAt: at },
            $inc: { version: 1 },
            $push: { statusHistory: { $each: [history('PROCESSING', at, 'payment captured, stock deducted')], $slice: -60 } },
          },
          { session },
        );
      } else {
        await orders.updateOne(
          { _id: o._id, version: o.version },
          {
            $set: {
              status: 'STOCK_EXCEPTION',
              paymentStatus: 'CAPTURED',
              statusReason: 'Payment received but stock is short.',
              updatedAt: at,
            },
            $inc: { version: 1 },
            $push: { statusHistory: { $each: [history('STOCK_EXCEPTION', at, 'payment captured, stock short')], $slice: -60 } },
          },
          { session },
        );
        if (shortage.length)
          await exceptions.insertMany(
            shortage.map((s) => ({
              orderId: o._id,
              productId: s.productId,
              variantId: s.variantId,
              requiredMicro: L(s.requiredMicro),
              availableMicro: L(s.availableMicro),
              unitCode: s.unitCode,
              status: 'OPEN',
              version: 1,
              createdAt: at,
              updatedAt: at,
            })),
            { session },
          );
      }
    } else if (o) {
      await orders.updateOne({ _id: o._id }, { $set: { paymentStatus: 'CAPTURED_REFUND_REQUIRED', updatedAt: at } }, { session });
    }
    return record('APPLIED', session);
  }
}
