// Counter cash (PRD 13.3; D-0281). The Super Admin records cash received at the farm for an approved, unpaid order; the customer
// confirms it in the app; only then is it approved (no second approver: owner ruling 2026-12-08), stock is deducted once and the order
// moves to processing. Off until the Super Admin switches it on. Cash collected by the Marketing team needs invoices: not built.
//  - The amount is always the order's total. A wrong entry can be withdrawn while the customer has not confirmed it.
//  - While it waits, the order cannot be cancelled, changed, repriced or paid online.
//  - Every change writes the entry, the order, the audit event (and any stored answer) in one transaction.
import { Long, ObjectId } from 'mongodb';
import { ApiError } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { executeIdempotent, parseIdempotencyKey, requestHash } from '../db/idempotency.js';
import { INVENTORY_BALANCES, LOCATION_CODE } from '../db/inventory.js';
import { ORDERS } from '../db/orders.js';
import { CASH_AWAITING } from '../db/payments.js';
import { toCashResource } from './bank-number-service.js';
import { decodeCursor } from './onboarding-service.js';
import { marketingQuery } from './order-service.js';
import { settlePaidOrder } from './paid-order.js';
import { parseLimit } from './session-service.js';

const CASH = 'cashCollectionRequests';
const NOT_PAID = [null, undefined, 'CREATED', 'PENDING', 'FAILED', 'CANCELLED'];
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const validation = (path, message) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', {
    meta: { errors: [{ path, message }] },
  });
const conflict = (code, detail) => new ApiError(409, code, 'Not allowed', detail);
const oidOf = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);
const big = (v) => (typeof v === 'bigint' ? v : BigInt(Long.isLong(v) ? v.toString() : v));
const clean = (v) => (typeof v === 'string' ? v.trim() : '');

export function createCashService({ client, db, clock = () => new Date(), inventory, enabled, onPaid = null }) {
  const cash = db.collection(CASH);
  const orders = db.collection(ORDERS);
  const balances = db.collection(INVENTORY_BALANCES);

  const audit = (action, entry, before, after, actor, ctx, session, reason = null) =>
    appendAuditEvent(
      db,
      {
        actorUserId: String(actor.id),
        actorRole: actor.role,
        actorName: actor.fullName,
        action,
        module: 'cash',
        targetType: 'cashCollectionRequest',
        targetId: String(entry._id),
        before,
        after,
        ip: ctx.ip ?? null,
        requestId: ctx.requestId ?? null,
        reason,
      },
      { session, clock },
    );

  async function idempotent(operationId, scopeId, idempotencyKey, fingerprintBody, work) {
    const key = parseIdempotencyKey(idempotencyKey);
    const result = await executeIdempotent(
      { client, db },
      { scope: `${operationId}:${scopeId}`, key, requestHash: requestHash({ operationId, id: scopeId, body: fingerprintBody }) },
      work,
      { clock },
    );
    return { status: result.status, data: result.body, version: result.body.version };
  }

  async function assertStock(session, order) {
    for (const line of order.lines) {
      const balance = await balances.findOne(
        { locationCode: LOCATION_CODE, productId: line.productId, variantId: line.variantId ?? null },
        { session },
      );
      if (!balance || big(balance.onHandMicro) < big(line.quantityMicro))
        throw conflict('INSUFFICIENT_STOCK', 'There is not enough stock on hand for this order. Do not take the money.');
    }
  }

  return Object.freeze({
    /** Whose entry this is, for the engine's ownership check. */
    async ownerOf(id) {
      const _id = oidOf(id);
      const entry = _id ? await cash.findOne({ _id }, { projection: { customerId: 1 } }) : null;
      return entry ? { ownerId: String(entry.customerId) } : null;
    },

    async record({ actor, body, idempotencyKey, ip, requestId }) {
      if (actor.role !== 'SUPER_ADMIN')
        throw new ApiError(
          501,
          'NOT_IMPLEMENTED',
          'Not implemented',
          'Cash collected by the Marketing team needs invoices, which are not available yet.',
        );
      if (body.invoiceId !== undefined) throw validation('invoiceId', 'INVOICES_NOT_SUPPORTED_YET');
      if (body.evidenceAssetIds?.length || body.location !== undefined) throw validation('evidenceAssetIds', 'NOT_SUPPORTED_YET');
      const orderId = oidOf(body.orderId);
      if (!orderId) throw validation('orderId', 'ID_NOT_VALID');
      const receiptReference = clean(body.receiptReference);
      if (!receiptReference || receiptReference.length > 60) throw validation('receiptReference', 'RECEIPT_REFERENCE_LENGTH');
      const collectedAt = new Date(body.collectedAt);
      // five minutes of difference between clocks is let through
      if (Number.isNaN(collectedAt.getTime()) || collectedAt.getTime() > clock().getTime() + 5 * 60_000)
        throw validation('collectedAt', 'COLLECTED_AT_NOT_VALID');
      if (!(await enabled())) throw conflict('COUNTER_CASH_OFF', 'Counter cash is switched off in Settings.');

      return idempotent('post_admin_cash_collections', String(actor.id), idempotencyKey, body, async (session) => {
        const order = await orders.findOne({ _id: orderId }, { session });
        if (!order) throw notFound();
        if (order.status !== 'PAYMENT_PENDING' || !NOT_PAID.includes(order.paymentStatus))
          throw conflict('ORDER_NOT_PAYABLE', 'This order is not waiting for payment.');
        if (body.customerId !== undefined && body.customerId !== String(order.customerUserId))
          throw validation('customerId', 'CUSTOMER_MISMATCH');
        if (body.amountPaise !== Number(order.totalPaise)) throw validation('amountPaise', 'AMOUNT_MISMATCH');
        await assertStock(session, order);
        const at = clock();
        const customer = await db
          .collection('customerProfiles')
          .findOne({ userId: order.customerUserId }, { session, projection: { fullName: 1 } });
        const entry = {
          _id: new ObjectId(),
          orderId,
          orderNumber: order.orderNumber,
          customerId: order.customerUserId,
          customerName: customer?.fullName ?? 'Customer',
          onboardedBy: order.onboardedBy ?? null,
          pinCodeId: order.pinCodeId ?? null,
          status: 'PENDING_CUSTOMER_CONFIRMATION',
          approvalMode: 'WAIVED_SUPER_ADMIN_COUNTER',
          reconciliationStatus: 'NOT_APPLICABLE',
          amountPaise: body.amountPaise,
          receiptReference,
          note: clean(body.note) || null,
          collectedAt,
          collectedBy: { id: String(actor.id), displayName: actor.fullName },
          customerConfirmedAt: null,
          version: 1,
          createdAt: at,
          updatedAt: at,
        };
        await cash.insertOne(entry, { session });
        const done = await orders.updateOne(
          { _id: orderId, version: order.version },
          {
            $set: { paymentStatus: CASH_AWAITING, cashConfirmation: { id: entry._id, amountPaise: body.amountPaise }, updatedAt: at },
            $inc: { version: 1 },
          },
          { session },
        );
        if (done.modifiedCount !== 1) throw conflict('ORDER_NOT_PAYABLE', 'This order changed. Reload it and try again.');
        await audit(
          'CASH_COUNTER_RECORDED',
          entry,
          null,
          { orderId: String(orderId), amountPaise: body.amountPaise, status: entry.status, approvalWaived: true },
          actor,
          { ip, requestId },
          session,
        );
        return { status: 201, body: toCashResource(entry) };
      });
    },

    async confirm({ user, id, body, idempotencyKey, ip, requestId }) {
      const _id = oidOf(id);
      if (!_id) throw notFound();
      if (typeof body.confirmed !== 'boolean') throw validation('confirmed', 'MUST_BE_TRUE_OR_FALSE');
      const comment = clean(body.comment) || null;
      const actor = { id: user._id, role: 'CUSTOMER', fullName: user.fullName ?? 'Customer' };

      const result = await idempotent(
        'post_cash_collections_id_customer_confirmation',
        `${user._id}:${id}`,
        idempotencyKey,
        body,
        async (session) => {
          const entry = await cash.findOne({ _id, customerId: user._id }, { session });
          if (!entry) throw notFound();
          if (entry.status !== 'PENDING_CUSTOMER_CONFIRMATION')
            throw conflict('CASH_NOT_AWAITING', 'This cash entry is no longer waiting for your answer.');
          if (body.amountPaise !== Number(entry.amountPaise)) throw validation('amountPaise', 'AMOUNT_MISMATCH');
          const order = await orders.findOne({ _id: entry.orderId }, { session });
          if (!order || order.status !== 'PAYMENT_PENDING' || order.paymentStatus !== CASH_AWAITING)
            throw conflict('CASH_NOT_AWAITING', 'This order is no longer waiting for your answer.');
          const at = clock();
          const next = body.confirmed
            ? { status: 'APPROVED', reconciliationStatus: 'AWAITING_BANK_NUMBER', customerConfirmedAt: at }
            : { status: 'DISPUTED' };
          const updated = await cash.findOneAndUpdate(
            { _id, version: entry.version },
            { $set: { ...next, customerComment: comment, updatedAt: at }, $inc: { version: 1 } },
            { session, returnDocument: 'after' },
          );
          if (!updated) throw conflict('CASH_NOT_AWAITING', 'This cash entry changed. Reload and try again.');
          if (body.confirmed) {
            await settlePaidOrder({
              db,
              inventory,
              session,
              order,
              at,
              requestId,
              note: 'cash received and confirmed',
              receipt: { method: 'CASH', id: entry._id, amountPaise: Number(entry.amountPaise) },
            });
          } else {
            await orders.updateOne(
              { _id: order._id, version: order.version },
              { $set: { paymentStatus: null, updatedAt: at }, $unset: { cashConfirmation: '' }, $inc: { version: 1 } },
              { session },
            );
          }
          await audit(
            body.confirmed ? 'CASH_CONFIRMED_BY_CUSTOMER' : 'CASH_DISPUTED_BY_CUSTOMER',
            entry,
            { status: entry.status },
            { status: updated.status, ...(body.confirmed ? { approvalWaived: true } : {}) },
            actor,
            { ip, requestId },
            session,
            comment,
          );
          // the customer is not told the farm's bank reconciliation state
          const seen = toCashResource(updated);
          delete seen.reconciliationStatus;
          return { status: 200, body: seen };
        },
      );
      // Follow-up work (the invoice) never undoes a confirmed payment; the worker retries it.
      if (body.confirmed && onPaid) await onPaid(result.data.orderId).catch(() => {});
      return result;
    },

    async withdraw({ actor, id, body, idempotencyKey, ip, requestId }) {
      const _id = oidOf(id);
      if (!_id) throw notFound();
      const reason = clean(body.reason);
      if (reason.length < 3 || reason.length > 500) throw validation('reason', 'REASON_LENGTH');

      return idempotent('post_admin_cash_collections_id_withdraw', `${actor.id}:${id}`, idempotencyKey, body, async (session) => {
        const entry = await cash.findOne({ _id }, { session });
        if (!entry) throw notFound();
        if (entry.status !== 'PENDING_CUSTOMER_CONFIRMATION')
          throw conflict('CASH_NOT_AWAITING', 'Only an entry the customer has not answered can be withdrawn.');
        const at = clock();
        const updated = await cash.findOneAndUpdate(
          { _id, version: entry.version },
          { $set: { status: 'REJECTED', rejectionReason: reason, updatedAt: at }, $inc: { version: 1 } },
          { session, returnDocument: 'after' },
        );
        if (!updated) throw conflict('CASH_NOT_AWAITING', 'This cash entry changed. Reload and try again.');
        await orders.updateOne(
          { _id: entry.orderId, paymentStatus: CASH_AWAITING },
          { $set: { paymentStatus: null, updatedAt: at }, $unset: { cashConfirmation: '' }, $inc: { version: 1 } },
          { session },
        );
        await audit('CASH_WITHDRAWN', entry, { status: entry.status }, { status: 'REJECTED' }, actor, { ip, requestId }, session, reason);
        return { status: 200, body: toCashResource(updated) };
      });
    },

    async list({ actor, query = {}, scope = null }) {
      const filter = marketingQuery(scope);
      for (const name of ['status', 'reconciliationStatus']) {
        if (query[name] === undefined) continue;
        if (typeof query[name] !== 'string' || !/^[A-Z_]{1,40}$/.test(query[name])) throw validation(name, 'VALUE_NOT_VALID');
        filter[name] = query[name];
      }
      const limit = parseLimit(query.limit);
      const after = query.cursor === undefined ? null : decodeCursor(query.cursor);
      const found = await cash
        .find(
          after
            ? {
                $and: [filter, { $or: [{ createdAt: { $lt: after.createdAt } }, { createdAt: after.createdAt, _id: { $lt: after._id } }] }],
              }
            : filter,
        )
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit + 1)
        .toArray();
      const items = found.slice(0, limit);
      const last = items[items.length - 1];
      return {
        items: items.map((doc) => {
          const out = toCashResource(doc);
          // Marketing never sees the bank side of counter cash (owner 2026-12-08)
          if (actor.role === 'MARKETING')
            for (const field of ['bankTransactionNumber', 'bankNumberRecordedAt', 'bankNumberRecordedBy', 'reconciliationStatus'])
              delete out[field];
          return out;
        }),
        nextCursor:
          found.length > limit
            ? Buffer.from(JSON.stringify({ t: last.createdAt.getTime(), i: String(last._id) })).toString('base64url')
            : null,
      };
    },
  });
}
