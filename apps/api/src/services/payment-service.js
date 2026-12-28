// Razorpay payments (D-0117; PRD 13.1-13.2; Blueprint 5.3.10).
//  - A payment is created only for an approved order waiting for payment, at exactly the price hash the customer saw.
//  - Money is never trusted from the browser. The webhook is verified over the raw bytes, stored once by its event id, and a capture is
//    confirmed against the provider's own record (server-to-server) before anything changes.
//  - A verified capture deducts stock ONCE (inventory deductSale, same transaction) and moves the order to PROCESSING. If stock is short,
//    the money stays captured, the order goes to STOCK_EXCEPTION and an exception row is opened for staff. If the order can no longer be
//    paid (cancelled or rejected meanwhile) the payment is marked refundRequired for the Super Admin.
import { ObjectId } from 'mongodb';
import { ApiError } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { executeIdempotent, parseIdempotencyKey, requestHash } from '../db/idempotency.js';
import { ORDERS } from '../db/orders.js';
import { CASH_HOLDS, PAYMENT_EVENTS, PAYMENTS, REFUNDS } from '../db/payments.js';
import { runInTransaction } from '../db/transaction.js';
import { decodeCursor, encodeCursor } from './onboarding-service.js';
import { postReceipt, postRefund } from './ledger-posting.js';
import { parseLimit } from './session-service.js';
import { settlePaidOrder } from './paid-order.js';
import { verifyWebhookSignature } from './razorpay-gateway.js';

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const conflict = (code, detail, meta) => new ApiError(409, code, 'Not allowed', detail, meta ? { meta } : undefined);
const validation = (errors) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', { meta: { errors } });
const oidOf = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);
const iso = (d) => (d ? new Date(d).toISOString() : undefined);
const SYSTEM = Object.freeze({ id: null, role: 'SYSTEM', fullName: 'Payment webhook' });
// The provider has no more to say about a payment in one of these: a later message about the same attempt changes nothing.
const SETTLED = ['CAPTURED', 'REFUND_PENDING', 'PARTIALLY_REFUNDED', 'REFUNDED', 'DISPUTED'];
const UNSETTLED = ['CREATED', 'PENDING', 'AUTHORIZED', 'FAILED'];
const PAYABLE_AGAIN = ['CREATED', 'PENDING', 'FAILED'];
const RECHECK_AFTER_MS = 10 * 1000;
export const MIN_REFUND_PAISE = 100;

export function toRefundResource(r) {
  return {
    id: String(r._id),
    paymentId: String(r.paymentId),
    ...(r.providerRefundId ? { providerRefundId: r.providerRefundId } : {}),
    status: r.status,
    amountPaise: Number(r.amountPaise),
    currency: 'INR',
    reason: r.reason,
    approvedBy: r.approvedBy,
    ...(r.processedAt ? { processedAt: iso(r.processedAt) } : {}),
  };
}

export function toPaymentResource(p, { keyId = null, orderNumber = null } = {}) {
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
    ...(orderNumber ? { orderNumber } : {}),
    ...(p.refundRequired ? { refundRequired: true } : {}),
    ...(p.refundedPaise ? { refundedPaise: Number(p.refundedPaise) } : {}),
    // The public key id the app hands to the provider's checkout. Not a secret; sent only while the payment can still be made.
    ...(keyId && PAYABLE_AGAIN.includes(p.status) ? { checkoutKeyId: keyId } : {}),
    version: p.version,
  };
}

export function createPaymentService({
  client,
  db,
  clock = () => new Date(),
  gateway = null,
  webhookSecret = null,
  inventory,
  onPaid = null,
  onRefunded = null,
}) {
  const payments = db.collection(PAYMENTS);
  const refunds = db.collection(REFUNDS);
  const events = db.collection(PAYMENT_EVENTS);
  const orders = db.collection(ORDERS);

  const notConfigured = () =>
    new ApiError(503, 'PAYMENTS_NOT_CONFIGURED', 'Payments unavailable', 'Online payment is not set up yet. Please try again later.');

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

    // For the engine's self-approval check: who the money belongs to.
    async recordOf(id) {
      const _id = oidOf(id);
      const p = _id ? await payments.findOne({ _id }, { projection: { customerUserId: 1 } }) : null;
      return p ? { id: String(p._id), createdBy: String(p.customerUserId) } : null;
    },

    /** The customer's own payment. While the outcome is open the provider is asked, so a late or lost webhook does not strand it. */
    async get({ user, id, requestId }) {
      const _id = oidOf(id);
      let p = _id ? await payments.findOne({ _id, customerUserId: user._id }) : null;
      if (!p) throw notFound();
      const stale = !p.lastCheckedAt || clock().getTime() - p.lastCheckedAt.getTime() > RECHECK_AFTER_MS;
      if (gateway && UNSETTLED.includes(p.status) && stale) {
        try {
          p = await syncWithProvider(p, { requestId });
        } catch (err) {
          if (!(err instanceof ApiError)) throw err; // the provider being away is not the customer's error: show what is stored
        }
      }
      return { status: 200, data: toPaymentResource(p, { keyId: gateway?.keyId }), version: p.version };
    },

    /** Staff list for reconciliation, newest first. `status` narrows it. */
    async list({ query }) {
      const limit = parseLimit(query.limit);
      const where = {};
      if (query.status !== undefined) where.status = String(query.status);
      if (query.cursor !== undefined) {
        const c = decodeCursor(query.cursor);
        where.$or = [{ createdAt: { $lt: c.createdAt } }, { createdAt: c.createdAt, _id: { $lt: c._id } }];
      }
      const rows = await payments
        .find(where)
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit + 1)
        .toArray();
      const page = rows.slice(0, limit);
      const numbers = new Map(
        (await orders.find({ _id: { $in: page.map((x) => x.orderId) } }, { projection: { orderNumber: 1 } }).toArray()).map((o) => [
          String(o._id),
          o.orderNumber,
        ]),
      );
      return {
        items: page.map((x) => toPaymentResource(x, { orderNumber: numbers.get(String(x.orderId)) })),
        nextCursor: rows.length > limit ? encodeCursor(page[page.length - 1]) : null,
      };
    },

    /** Super Admin: bring one payment, and its refunds still waiting, up to the provider's record. */
    async reconcile({ actor, id, body, ip, requestId }) {
      if (!gateway) throw notConfigured();
      const _id = oidOf(id);
      let p = _id ? await payments.findOne({ _id }) : null;
      if (!p) throw notFound();
      if (body.expectedVersion !== p.version) throw conflict('VERSION_MISMATCH', 'This payment changed. Reload and try again.');
      const note = typeof body.note === 'string' ? body.note.trim() || null : null;
      const before = p.status;
      if (UNSETTLED.includes(p.status)) await syncWithProvider(p, { requestId });
      for (const refund of await refunds.find({ paymentId: _id, status: 'PENDING' }).toArray()) await sendRefund(refund, { requestId });
      p = await payments.findOne({ _id });
      await audit('PAYMENT_RECONCILED', p, { status: before }, { status: p.status }, actor, { ip, requestId }, undefined, note);
      return { status: 200, data: toPaymentResource(p), version: p.version };
    },

    /** The scheduled status check (PRD 13.2): payments still open, asked about for a few days. Never marked failed by a timer. */
    async checkPending({ olderThanMs = 5 * 60 * 1000, everyMs = 60 * 60 * 1000, days = 4, limit = 100 } = {}) {
      if (!gateway) return { checked: 0 };
      const now = clock().getTime();
      const requestId = `job-payments-${clock().toISOString()}`;
      const due = await payments
        .find({
          status: { $in: ['CREATED', 'PENDING', 'AUTHORIZED'] },
          createdAt: { $lt: new Date(now - olderThanMs), $gt: new Date(now - days * 86400 * 1000) },
          $or: [{ lastCheckedAt: null }, { lastCheckedAt: { $lt: new Date(now - everyMs) } }],
        })
        .sort({ createdAt: 1 })
        .limit(limit)
        .toArray();
      let checked = 0;
      for (const p of due) {
        try {
          await syncWithProvider(p, { requestId });
          checked += 1;
        } catch (err) {
          if (!(err instanceof ApiError)) throw err;
        }
      }
      for (const refund of await refunds
        .find({ status: 'PENDING', createdAt: { $lt: new Date(now - olderThanMs) } })
        .limit(limit)
        .toArray()) {
        try {
          await sendRefund(refund, { requestId });
        } catch (err) {
          if (!(err instanceof ApiError)) throw err;
        }
      }
      return { checked };
    },

    /** Super Admin only (PRD 13.4). The record is written first, so the amount is held before the provider is asked. */
    async refund({ actor, body, idempotencyKey, ip, requestId }) {
      if (!gateway) throw notConfigured();
      const idem = parseIdempotencyKey(idempotencyKey);
      const paymentId = oidOf(body.paymentId);
      if (!paymentId) throw validation([{ path: 'paymentId', message: 'ID_NOT_VALID' }]);
      const amountPaise = body.amountPaise;
      if (!Number.isInteger(amountPaise) || amountPaise < MIN_REFUND_PAISE)
        throw validation([{ path: 'amountPaise', message: 'AMOUNT_TOO_SMALL' }]);
      const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
      if (reason.length < 5 || reason.length > 1000) throw validation([{ path: 'reason', message: 'TEXT_LENGTH' }]);
      const result = await executeIdempotent(
        { client, db },
        {
          scope: `post_admin_refunds:${actor.id}`,
          key: idem,
          requestHash: requestHash({ operationId: 'post_admin_refunds', body: { paymentId: body.paymentId, amountPaise, reason } }),
        },
        async (session) => {
          const p = await payments.findOne({ _id: paymentId }, { session });
          if (!p) throw notFound();
          if (!['CAPTURED', 'REFUND_PENDING', 'PARTIALLY_REFUNDED'].includes(p.status))
            throw conflict('PAYMENT_NOT_REFUNDABLE', 'Only money that has been received can be refunded.');
          const held = await refunds.find({ paymentId, status: { $ne: 'FAILED' } }, { session }).toArray();
          const left = Number(p.amountPaise) - held.reduce((n, r) => n + Number(r.amountPaise), 0);
          if (amountPaise > left) throw conflict('REFUND_TOO_LARGE', 'This is more than what is left of the payment.', { leftPaise: left });
          const at = clock();
          const doc = {
            _id: new ObjectId(),
            paymentId,
            orderId: p.orderId,
            customerUserId: p.customerUserId,
            amountPaise,
            currency: 'INR',
            reason,
            status: 'PENDING',
            providerRefundId: null,
            approvedBy: { id: String(actor.id), displayName: actor.fullName, role: actor.role },
            processedAt: null,
            version: 1,
            createdAt: at,
            updatedAt: at,
          };
          await refunds.insertOne(doc, { session });
          // Touching the payment makes two refunds of the same money collide instead of both passing the check above.
          await payments.updateOne(
            { _id: paymentId },
            { $set: { status: 'REFUND_PENDING', updatedAt: at }, $inc: { version: 1 } },
            { session },
          );
          await audit(
            'REFUND_REQUESTED',
            p,
            { status: p.status },
            { status: 'REFUND_PENDING', refundId: String(doc._id), amountPaise },
            actor,
            { ip, requestId },
            session,
            reason,
          );
          return { status: 200, body: toRefundResource(doc) };
        },
        { clock },
      );
      const stored = await refunds.findOne({ _id: new ObjectId(result.body.id) });
      if (stored.status === 'PENDING' && !stored.providerRefundId) {
        try {
          await sendRefund(stored, { requestId });
        } catch (err) {
          // It stays PENDING and is sent again by the status check: the same refund, never a second one.
          if (!(err instanceof ApiError)) throw err;
        }
      }
      return { status: result.status, data: toRefundResource(await refunds.findOne({ _id: stored._id })) };
    },

    async listRefunds({ query, creditStateOf = null }) {
      const limit = parseLimit(query.limit);
      const where = {};
      if (query.status !== undefined) where.status = String(query.status);
      if (query.cursor !== undefined) {
        const c = decodeCursor(query.cursor);
        where.$or = [{ createdAt: { $lt: c.createdAt } }, { createdAt: c.createdAt, _id: { $lt: c._id } }];
      }
      const rows = await refunds
        .find(where)
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit + 1)
        .toArray();
      const page = rows.slice(0, limit);
      const credit = creditStateOf ? await creditStateOf(page) : new Map();
      const items = page.map((r) => {
        const state = credit.get(String(r._id));
        return {
          ...toRefundResource(r),
          ...(state?.invoice ? { invoiceNumber: state.invoice.invoiceNumber } : {}),
          ...(state?.note ? { creditNoteId: String(state.note._id), creditNoteNumber: state.note.creditNoteNumber } : {}),
          ...(state ? { creditNoteDue: state.due } : {}),
        };
      });
      return { items, nextCursor: rows.length > limit ? encodeCursor(page[page.length - 1]) : null };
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
          if (CASH_HOLDS.includes(o.paymentStatus))
            throw conflict('ORDER_NOT_PAYABLE', 'Cash has been recorded for this order, so it cannot be paid online.');
          if (!o.priceHash || o.priceHash !== body.quoteHash)
            throw conflict('PRICE_HASH_MISMATCH', 'The price you are paying does not match this order. Reload the order.');
          const amountPaise = Number(o.totalPaise);
          if (!Number.isInteger(amountPaise) || amountPaise < 100) throw conflict('ORDER_NOT_PAYABLE', 'This order has no payable amount.');
          // One open payment per order: a repeated call with a new key returns the open one instead of creating a second.
          const open = await payments.findOne({ orderId, status: { $in: ['CREATED', 'PENDING', 'AUTHORIZED'] } }, { session });
          if (open && Number(open.amountPaise) === amountPaise && open.priceHash === o.priceHash)
            return { status: 200, body: toPaymentResource(open, { keyId: gateway.keyId }) };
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
          return { status: 200, body: toPaymentResource({ _id: insertedId, ...doc }, { keyId: gateway.keyId }) };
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
      if (type.startsWith('refund.')) {
        const told = body?.payload?.refund?.entity ?? {};
        const ourId = oidOf(told.notes?.kpfRefundId);
        const refund = ourId
          ? await refunds.findOne({ _id: ourId })
          : typeof told.id === 'string'
            ? await refunds.findOne({ providerRefundId: told.id })
            : null;
        // The message only says "look": what happened is read from the provider's own record.
        if (refund?.status === 'PENDING') await sendRefund(refund, { requestId });
        await recordOnce(
          (outcome) =>
            events.insertOne({
              eventId,
              eventType: type,
              providerOrderId: null,
              providerPaymentId: typeof told.payment_id === 'string' ? told.payment_id : null,
              outcome,
              receivedAt: clock(),
            }),
          refund ? 'APPLIED' : 'IGNORED',
        );
        return { accepted: true, eventId };
      }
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
      await capture({ payment, providerPaymentId, fee, record, requestId });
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

  async function capture({ payment, providerPaymentId, fee, record, requestId }) {
    let paid = false;
    await recordIn(client, async (session) => {
      paid = await applyCapture(session, { payment, providerPaymentId, fee, record, requestId });
    });
    // Told after the money is safely recorded; a notice that cannot be written changes nothing.
    if (paid && onPaid) await Promise.resolve(onPaid(String(payment.orderId))).catch(() => {});
  }

  /** Ask the provider about an open payment and act on what it says. Returns the payment as now stored. */
  async function syncWithProvider(payment, { requestId }) {
    const attempts = await gateway.fetchOrderPayments(payment.providerOrderId);
    const captured = attempts.find((a) => a.status === 'captured' && a.amountPaise === Number(payment.amountPaise));
    if (captured) await capture({ payment, providerPaymentId: captured.id, fee: captured.feePaise, record: async () => {}, requestId });
    else {
      const authorised = payment.status !== 'AUTHORIZED' && attempts.some((a) => a.status === 'authorized');
      await payments.updateOne(
        { _id: payment._id, status: payment.status },
        {
          $set: { lastCheckedAt: clock(), ...(authorised ? { status: 'AUTHORIZED' } : {}) },
          ...(authorised ? { $inc: { version: 1 } } : {}),
        },
      );
    }
    return payments.findOne({ _id: payment._id });
  }

  /** Find this refund at the provider, or ask for it (the same request again is the same refund), and record what it says. */
  async function sendRefund(refund, { requestId }) {
    if (!gateway) return;
    const payment = await payments.findOne({ _id: refund.paymentId });
    const ourId = String(refund._id);
    let remote = (await gateway.fetchRefunds(payment.providerPaymentId)).find((r) => r.ourId === ourId || r.id === refund.providerRefundId);
    if (!remote) {
      try {
        remote = await gateway.createRefund({ paymentId: payment.providerPaymentId, amountPaise: Number(refund.amountPaise), ourId });
      } catch (err) {
        if (!err.refused) throw err;
        await finishRefund(refund, { status: 'failed', id: null }, { requestId });
        return;
      }
    }
    await finishRefund(refund, remote, { requestId });
  }

  async function finishRefund(refund, remote, { requestId }) {
    let processed = false;
    await runInTransaction(client, async (session) => {
      processed = false; // the transaction may be tried again
      const at = clock();
      const r = await refunds.findOne({ _id: refund._id }, { session });
      if (r.status !== 'PENDING') return;
      const status = remote.status === 'processed' ? 'PROCESSED' : remote.status === 'failed' ? 'FAILED' : 'PENDING';
      await refunds.updateOne(
        { _id: r._id },
        {
          $set: {
            status,
            ...(remote.id ? { providerRefundId: remote.id } : {}),
            processedAt: status === 'PROCESSED' ? at : null,
            updatedAt: at,
          },
          $inc: { version: 1 },
        },
        { session },
      );
      if (status === 'PENDING') return;
      const p = await payments.findOne({ _id: r.paymentId }, { session });
      const all = await refunds.find({ paymentId: r.paymentId }, { session }).toArray();
      const total = (s) => all.filter((x) => x.status === s).reduce((n, x) => n + Number(x.amountPaise), 0);
      const done = total('PROCESSED');
      const next =
        done >= Number(p.amountPaise) ? 'REFUNDED' : total('PENDING') > 0 ? 'REFUND_PENDING' : done > 0 ? 'PARTIALLY_REFUNDED' : 'CAPTURED';
      await payments.updateOne(
        { _id: p._id },
        {
          $set: { status: next, refundedPaise: done, ...(next === 'REFUNDED' ? { refundRequired: null } : {}), updatedAt: at },
          $inc: { version: 1 },
        },
        { session },
      );
      await audit(`REFUND_${status}`, p, { status: p.status }, { status: next, refundId: String(r._id) }, SYSTEM, { requestId }, session);
      if (status !== 'PROCESSED') return;
      const o = await orders.findOne({ _id: r.orderId }, { session });
      if (!o) return;
      await postRefund(db, session, o, { refundId: r._id, amountPaise: Number(r.amountPaise), at });
      processed = true;
      // The order's own payment state follows only the money that paid for it, not a second payment made by mistake.
      const secondPayment = p.refundRequired === true && o.paymentStatus === 'CAPTURED';
      if (!secondPayment && (next === 'REFUNDED' || next === 'PARTIALLY_REFUNDED'))
        await orders.updateOne({ _id: o._id }, { $set: { paymentStatus: next, updatedAt: at }, $inc: { version: 1 } }, { session });
    });
    // told only once the refund is on record; a notice that fails does not touch it
    if (processed && onRefunded) await Promise.resolve(onRefunded(String(refund._id))).catch(() => {});
  }

  async function applyCapture(session, { payment, providerPaymentId, fee, record, requestId }) {
    const at = clock();
    const fresh = await payments.findOne({ _id: payment._id }, { session });
    if (!fresh || SETTLED.includes(fresh.status)) {
      await record('IGNORED', session);
      return false;
    }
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
          // whether this money is what paid the order: only its return can change what the order's invoice says was charged
          settledOrder: Boolean(payable),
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
      // Counter cash still waiting on this order: the money came online instead, so the cash (if taken) must be given back.
      if (CASH_HOLDS.includes(o.paymentStatus))
        await db.collection('cashCollectionRequests').updateMany(
          { orderId: o._id, status: { $in: ['PENDING_CUSTOMER_CONFIRMATION', 'PENDING_APPROVAL'] } },
          {
            $set: { status: 'DISPUTED', rejectionReason: 'Paid online while this cash entry was waiting. Return the cash.', updatedAt: at },
            $inc: { version: 1 },
          },
          { session },
        );
      const receipt = { method: 'ONLINE', id: payment._id, amountPaise: Number(payment.amountPaise) };
      await settlePaidOrder({ db, inventory, session, order: o, at, requestId, note: 'payment captured', receipt });
    } else if (o) {
      // A second payment on an order that is already paid is flagged on the payment alone.
      if (!['CAPTURED', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(o.paymentStatus))
        await orders.updateOne({ _id: o._id }, { $set: { paymentStatus: 'CAPTURED_REFUND_REQUIRED', updatedAt: at } }, { session });
      // The money arrived although there is nothing to sell for it: it shows on the statement until it is returned.
      await postReceipt(db, session, o, { method: 'ONLINE', receiptId: payment._id, amountPaise: Number(payment.amountPaise), at });
    }
    await record('APPLIED', session);
    return Boolean(payable);
  }
}
