// Cash (PRD 13.3; D-0281, D-0336). Two ways in:
//  - Counter cash: the Super Admin records cash received at the farm (off until switched on). The customer confirms it in the app; it
//    is then approved without a second person (owner ruling 2026-12-08).
//  - Marketing cash: the Marketing person records cash collected against an issued invoice. The customer confirms it, then the General
//    Manager or Super Admin approves or rejects the exact amount. Nobody approves their own entry.
// Either way the order is paid, stock is taken once and the order moves to processing only when the entry is APPROVED.
//  - The amount is always the order's total.
//  - While an entry is open, the order cannot be cancelled, changed, repriced or paid online.
//  - A disputed or reversed entry can be corrected by the Super Admin and goes to approval again; the old statement entries stay.
//  - Every change writes the entry, the order, the audit event (and any stored answer) in one transaction.
import { Long, ObjectId } from 'mongodb';
import { ApiError, invoiceRules } from '@kpf/shared';
import { FILE_ASSETS } from '../db/assets.js';
import { appendAuditEvent } from '../db/audit.js';
import { executeIdempotent, parseIdempotencyKey, requestHash } from '../db/idempotency.js';
import { INVENTORY_BALANCES, LOCATION_CODE } from '../db/inventory.js';
import { INVOICES } from '../db/invoices.js';
import { COUNTERS, ORDERS } from '../db/orders.js';
import { CASH_AWAITING, CASH_DISPUTED, CASH_PENDING_APPROVAL } from '../db/payments.js';
import { parseIfMatch } from '../db/version.js';
import { toCashResource } from './bank-number-service.js';
import { postCashReversal, postReceipt } from './ledger-posting.js';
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
const history = (status, at, actor, note) => ({
  status,
  at,
  by: { id: String(actor.id), role: actor.role, fullName: actor.fullName },
  note,
});
// The statement entry of one approval: an entry approved again after a correction gets a new one.
const receiptIdOf = (entry) => (entry.round ? `${entry._id}:${entry.round}` : String(entry._id));
const stale = () => new ApiError(412, 'PRECONDITION_FAILED', 'Precondition failed', 'This cash entry changed. Reload and try again.');
const textBetween = (value, path, min = 3, max = 500) => {
  const text = clean(value);
  if (text.length < min || text.length > max) throw validation(path, 'TEXT_LENGTH');
  return text;
};

export function createCashService({
  client,
  db,
  clock = () => new Date(),
  inventory,
  enabled,
  onPaid = null,
  policy = async () => ({ approvers: 'ANY', receiptNumbering: 'BOOK', prefix: '' }),
}) {
  const cash = db.collection(CASH);
  const orders = db.collection(ORDERS);
  const balances = db.collection(INVENTORY_BALANCES);
  const invoices = db.collection(INVOICES);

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

  async function evidenceOf(session, actor, list, own = null) {
    if (list === undefined) return undefined;
    if (!Array.isArray(list) || list.length > 5 || new Set(list).size !== list.length)
      throw validation('evidenceAssetIds', 'EVIDENCE_NOT_VALID');
    const ids = list.map((v) => oidOf(v));
    if (ids.some((v) => !v)) throw validation('evidenceAssetIds', 'EVIDENCE_NOT_VALID');
    if (!ids.length) return [];
    const mine = await db
      .collection(FILE_ASSETS)
      .countDocuments(
        { _id: { $in: ids }, purpose: 'CASH_EVIDENCE', status: 'AVAILABLE', ownerId: new ObjectId(String(actor.id)) },
        { session },
      );
    // photographs already on this entry stay usable when it is corrected by someone else
    const kept = (own?.evidenceAssetIds ?? []).map(String);
    if (mine + ids.filter((v) => kept.includes(String(v))).length < ids.length) throw validation('evidenceAssetIds', 'EVIDENCE_NOT_VALID');
    if (await cash.findOne({ evidenceAssetIds: { $in: ids }, ...(own ? { _id: { $ne: own._id } } : {}) }, { session }))
      throw validation('evidenceAssetIds', 'EVIDENCE_ALREADY_USED');
    return ids;
  }

  function locationOf(value) {
    if (value === undefined) return null;
    const { latitude, longitude } = value ?? {};
    const inside = (v, limit) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= limit;
    if (!inside(latitude, 90) || !inside(longitude, 180)) throw validation('location', 'LOCATION_NOT_VALID');
    return { latitude, longitude };
  }

  /** Changes one cash entry that is still in `from` and at the version read. */
  async function move(session, entry, set) {
    const updated = await cash.findOneAndUpdate(
      { _id: entry._id, version: entry.version },
      { $set: { ...set, updatedAt: set.updatedAt ?? clock() }, $inc: { version: 1 } },
      { session, returnDocument: 'after' },
    );
    if (!updated) throw conflict('CASH_CHANGED', 'This cash entry changed. Reload and try again.');
    return updated;
  }

  /** Changes the order's payment state, only while this entry is the one holding it. */
  async function holdOrder(session, entry, { paymentStatus, confirmation = false, at }) {
    await orders.updateOne(
      { _id: entry.orderId, cashEntryId: entry._id },
      {
        $set: {
          paymentStatus,
          updatedAt: at,
          ...(confirmation ? { cashConfirmation: { id: entry._id, amountPaise: Number(entry.amountPaise) } } : {}),
        },
        ...(confirmation ? {} : { $unset: { cashConfirmation: '' } }),
        $inc: { version: 1 },
      },
      { session },
    );
  }

  async function loadEntry(session, _id, expectedVersion, from, message) {
    const entry = await cash.findOne({ _id }, { session });
    if (!entry) throw notFound();
    if (expectedVersion !== null && entry.version !== expectedVersion) throw stale();
    if (!from.includes(entry.status)) throw conflict('CASH_STATUS_NOT_ALLOWED', message);
    return entry;
  }

  /** One staff decision on an entry: idempotent, in a transaction, answering with the entry. */
  /** The receipt number of a new entry: the one typed from the farm's receipt book, or the next one of the financial year (D-0340). */
  async function receiptFor(typed, at, session) {
    const { receiptNumbering, prefix } = await policy();
    if (receiptNumbering !== 'AUTO') {
      if (!typed) throw validation('receiptReference', 'RECEIPT_REFERENCE_LENGTH');
      return typed;
    }
    if (typed) throw conflict('RECEIPT_NUMBER_AUTOMATIC', 'Receipts are numbered automatically. Leave the receipt number empty.');
    const year = invoiceRules.financialYear(at);
    // the counter moves inside this transaction, so a refused entry leaves no gap
    const counter = await db
      .collection(COUNTERS)
      .findOneAndUpdate(
        { _id: `cash-receipt:${prefix}:${year}` },
        { $inc: { seq: 1 } },
        { upsert: true, returnDocument: 'after', session },
      );
    return invoiceRules.invoiceNumberOf(prefix, year, Number(counter.seq));
  }

  /** Who may approve or reject collected cash: either manager unless the policy names one role (PRD 13.3). */
  async function assertApprover(actor) {
    const { approvers } = await policy();
    if (approvers !== 'ANY' && actor.role !== approvers)
      throw new ApiError(403, 'NOT_ASSIGNED_APPROVER', 'Not allowed', 'Cash approvals are assigned to another role.');
  }

  async function decide(operationId, { actor, id, body, idempotencyKey }, work) {
    const _id = oidOf(id);
    if (!_id) throw notFound();
    return idempotent(operationId, `${actor.id}:${id}`, idempotencyKey, body, async (session) => ({
      status: 200,
      body: toCashResource(await work(session, _id, clock())),
    }));
  }

  const versionIn = (body) => {
    if (!Number.isInteger(body.expectedVersion) || body.expectedVersion < 1) throw validation('expectedVersion', 'VERSION_NOT_VALID');
    return body.expectedVersion;
  };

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

    /** What the engine needs to judge a Marketing caller: whose customer the order is, and where. */
    async orderIdOf({ orderId, invoiceId }) {
      if (oidOf(orderId)) return orderId;
      const invoice = oidOf(invoiceId) ? await invoices.findOne({ _id: oidOf(invoiceId) }, { projection: { orderId: 1 } }) : null;
      return invoice ? String(invoice.orderId) : null;
    },

    /** Who must not approve this entry: the collector, and whoever last corrected it. */
    async deciderCheckOf(id) {
      const _id = oidOf(id);
      const entry = _id ? await cash.findOne({ _id }, { projection: { collectedBy: 1, correctedBy: 1 } }) : null;
      if (!entry) return null;
      return {
        id: String(entry._id),
        createdBy: String(entry.collectedBy?.id ?? ''),
        requestedBy: entry.correctedBy ? String(entry.correctedBy.id) : null,
      };
    },

    async record({ actor, body, idempotencyKey, ip, requestId }) {
      const marketing = actor.role === 'MARKETING';
      if (!marketing && actor.role !== 'SUPER_ADMIN')
        throw new ApiError(403, 'FORBIDDEN', 'Not allowed', 'Cash is recorded by the Marketing team or the Super Admin.');
      const invoiceId = body.invoiceId === undefined ? null : oidOf(body.invoiceId);
      if (body.invoiceId !== undefined && !invoiceId) throw validation('invoiceId', 'ID_NOT_VALID');
      if (marketing && !invoiceId) throw validation('invoiceId', 'INVOICE_REQUIRED');
      let orderId = body.orderId === undefined ? null : oidOf(body.orderId);
      if (body.orderId !== undefined && !orderId) throw validation('orderId', 'ID_NOT_VALID');
      if (!orderId && !invoiceId) throw validation('orderId', 'ID_NOT_VALID');
      const typed = clean(body.receiptReference);
      if (typed.length > 60) throw validation('receiptReference', 'RECEIPT_REFERENCE_LENGTH');
      const collectedAt = new Date(body.collectedAt);
      // five minutes of difference between clocks is let through
      if (Number.isNaN(collectedAt.getTime()) || collectedAt.getTime() > clock().getTime() + 5 * 60_000)
        throw validation('collectedAt', 'COLLECTED_AT_NOT_VALID');
      const location = locationOf(body.location);
      if (!marketing && !(await enabled())) throw conflict('COUNTER_CASH_OFF', 'Counter cash is switched off in Settings.');

      return idempotent('post_admin_cash_collections', String(actor.id), idempotencyKey, body, async (session) => {
        if (invoiceId) {
          const invoice = await invoices.findOne({ _id: invoiceId, cancelledAt: null }, { session });
          if (!invoice || (orderId && !invoice.orderId.equals(orderId))) throw validation('invoiceId', 'INVOICE_NOT_VALID');
          orderId = invoice.orderId;
        }
        const order = await orders.findOne({ _id: orderId }, { session });
        if (!order) throw notFound();
        if (order.status !== 'PAYMENT_PENDING' || !NOT_PAID.includes(order.paymentStatus))
          throw conflict('ORDER_NOT_PAYABLE', 'This order is not waiting for payment.');
        if (body.customerId !== undefined && body.customerId !== String(order.customerUserId))
          throw validation('customerId', 'CUSTOMER_MISMATCH');
        if (body.amountPaise !== Number(order.totalPaise)) throw validation('amountPaise', 'AMOUNT_MISMATCH');
        await assertStock(session, order);
        const evidence = await evidenceOf(session, actor, body.evidenceAssetIds);
        const at = clock();
        const receiptReference = await receiptFor(typed, at, session);
        const customer = await db
          .collection('customerProfiles')
          .findOne({ userId: order.customerUserId }, { session, projection: { fullName: 1 } });
        const entry = {
          _id: new ObjectId(),
          orderId,
          orderNumber: order.orderNumber,
          ...(invoiceId || order.invoiceId ? { invoiceId: invoiceId ?? order.invoiceId } : {}),
          customerId: order.customerUserId,
          customerName: customer?.fullName ?? 'Customer',
          onboardedBy: order.onboardedBy ?? null,
          pinCodeId: order.pinCodeId ?? null,
          status: 'PENDING_CUSTOMER_CONFIRMATION',
          approvalMode: marketing ? 'APPROVER_REQUIRED' : 'WAIVED_SUPER_ADMIN_COUNTER',
          reconciliationStatus: 'NOT_APPLICABLE',
          amountPaise: body.amountPaise,
          receiptReference,
          note: clean(body.note) || null,
          location,
          evidenceAssetIds: evidence ?? [],
          collectedAt,
          collectedBy: { id: String(actor.id), displayName: actor.fullName },
          customerConfirmedAt: null,
          round: 0,
          version: 1,
          createdAt: at,
          updatedAt: at,
        };
        await cash.insertOne(entry, { session });
        const done = await orders.updateOne(
          { _id: orderId, version: order.version },
          {
            $set: {
              paymentStatus: CASH_AWAITING,
              cashEntryId: entry._id,
              cashConfirmation: { id: entry._id, amountPaise: body.amountPaise },
              updatedAt: at,
            },
            $inc: { version: 1 },
          },
          { session },
        );
        if (done.modifiedCount !== 1) throw conflict('ORDER_NOT_PAYABLE', 'This order changed. Reload it and try again.');
        await audit(
          marketing ? 'CASH_COLLECTION_RECORDED' : 'CASH_COUNTER_RECORDED',
          entry,
          null,
          { orderId: String(orderId), amountPaise: body.amountPaise, status: entry.status, approvalWaived: !marketing },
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
          // Counter cash is approved by the confirmation itself; Marketing cash then waits for the approver.
          const needsApproval = entry.approvalMode === 'APPROVER_REQUIRED';
          const next = !body.confirmed
            ? { status: 'DISPUTED', disputeReason: comment ?? 'The customer did not confirm this cash.' }
            : needsApproval
              ? { status: 'PENDING_APPROVAL', customerConfirmedAt: at }
              : { status: 'APPROVED', reconciliationStatus: 'AWAITING_BANK_NUMBER', customerConfirmedAt: at };
          const updated = await move(session, entry, { ...next, customerComment: comment, updatedAt: at });
          if (updated.status === 'APPROVED') {
            await settlePaidOrder({
              db,
              inventory,
              session,
              order,
              at,
              requestId,
              note: 'cash received and confirmed',
              receipt: { method: 'CASH', id: receiptIdOf(entry), amountPaise: Number(entry.amountPaise) },
            });
          } else {
            // A "no" to counter cash frees the order; a "no" to collected cash holds it until staff decide.
            const paymentStatus = body.confirmed ? CASH_PENDING_APPROVAL : needsApproval ? CASH_DISPUTED : null;
            await holdOrder(session, entry, { paymentStatus, at });
          }
          await audit(
            body.confirmed ? 'CASH_CONFIRMED_BY_CUSTOMER' : 'CASH_DISPUTED_BY_CUSTOMER',
            entry,
            { status: entry.status },
            { status: updated.status, ...(updated.status === 'APPROVED' ? { approvalWaived: true } : {}) },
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
      if (result.data.status === 'APPROVED' && onPaid) await onPaid(result.data.orderId).catch(() => {});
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
        await holdOrder(session, entry, { paymentStatus: null, at });
        await audit('CASH_WITHDRAWN', entry, { status: entry.status }, { status: 'REJECTED' }, actor, { ip, requestId }, session, reason);
        return { status: 200, body: toCashResource(updated) };
      });
    },

    async approve({ actor, id, body, ifMatch, idempotencyKey, ip, requestId }) {
      await assertApprover(actor);
      if (body.decision !== 'APPROVE') throw validation('decision', 'MUST_BE_APPROVE');
      const expected = parseIfMatch(ifMatch);
      const result = await decide(
        'post_admin_cash_collections_id_approve',
        { actor, id, body, idempotencyKey },
        async (session, _id, at) => {
          const entry = await loadEntry(
            session,
            _id,
            expected,
            ['PENDING_APPROVAL'],
            'Only an entry waiting for approval can be approved.',
          );
          // the engine refuses this too (PRD 6.6): nobody approves their own entry
          if ([entry.collectedBy?.id, entry.correctedBy?.id].includes(String(actor.id)))
            throw new ApiError(403, 'SELF_APPROVAL', 'Not allowed', 'You cannot approve or decide your own request.');
          const order = await orders.findOne({ _id: entry.orderId, cashEntryId: entry._id }, { session });
          if (!order || order.paymentStatus !== CASH_PENDING_APPROVAL)
            throw conflict('ORDER_NOT_PAYABLE', 'This order is no longer waiting for this cash.');
          const receipt = { method: 'CASH', id: receiptIdOf(entry), amountPaise: Number(entry.amountPaise) };
          if (order.cashReversed) {
            // Approved again after a reversal: the stock already left; only the money is posted, and the hold is lifted.
            await postReceipt(db, session, order, { method: 'CASH', receiptId: receipt.id, amountPaise: receipt.amountPaise, at });
            const lift = order.cashHeld && order.status === 'ON_HOLD';
            await orders.updateOne(
              { _id: order._id, version: order.version },
              {
                $set: {
                  paymentStatus: 'CAPTURED',
                  updatedAt: at,
                  ...(lift ? { status: order.heldFrom, heldFrom: null, statusReason: null } : {}),
                },
                $unset: { cashReversed: '', cashHeld: '' },
                $inc: { version: 1 },
                ...(lift
                  ? { $push: { statusHistory: { $each: [history(order.heldFrom, at, actor, 'cash approved')], $slice: -60 } } }
                  : {}),
              },
              { session },
            );
          } else {
            if (order.status !== 'PAYMENT_PENDING') throw conflict('ORDER_NOT_PAYABLE', 'This order is not waiting for payment.');
            await settlePaidOrder({ db, inventory, session, order, at, requestId, note: 'cash approved', receipt });
          }
          const updated = await move(session, entry, {
            status: 'APPROVED',
            approvedBy: { id: String(actor.id), displayName: actor.fullName },
            approvedAt: at,
            updatedAt: at,
          });
          await audit('CASH_APPROVED', entry, { status: entry.status }, { status: 'APPROVED' }, actor, { ip, requestId }, session);
          return updated;
        },
      );
      if (onPaid) await onPaid(result.data.orderId).catch(() => {});
      return result;
    },

    async reject({ actor, id, body, idempotencyKey, ip, requestId }) {
      await assertApprover(actor);
      if (body.decision !== 'REJECT') throw validation('decision', 'MUST_BE_REJECT');
      const reason = textBetween(body.reason, 'reason');
      return decide('post_admin_cash_collections_id_reject', { actor, id, body, idempotencyKey }, async (session, _id, at) => {
        const entry = await loadEntry(session, _id, null, ['PENDING_APPROVAL', 'DISPUTED'], 'This entry cannot be rejected.');
        const updated = await move(session, entry, { status: 'REJECTED', rejectionReason: reason, updatedAt: at });
        const order = await orders.findOne({ _id: entry.orderId, cashEntryId: entry._id }, { session });
        if (order && [CASH_PENDING_APPROVAL, CASH_DISPUTED].includes(order.paymentStatus))
          await holdOrder(session, entry, { paymentStatus: order.cashReversed ? 'CASH_REVERSED' : null, at });
        await audit('CASH_REJECTED', entry, { status: entry.status }, { status: 'REJECTED' }, actor, { ip, requestId }, session, reason);
        return updated;
      });
    },

    async dispute({ actor, id, body, idempotencyKey, ip, requestId }) {
      const reason = textBetween(body.reason, 'reason');
      const expected = versionIn(body);
      return decide('post_admin_cash_collections_id_dispute', { actor, id, body, idempotencyKey }, async (session, _id, at) => {
        const entry = await loadEntry(session, _id, expected, ['PENDING_APPROVAL'], 'Only an entry waiting for approval can be disputed.');
        const updated = await move(session, entry, { status: 'DISPUTED', disputeReason: reason, updatedAt: at });
        await holdOrder(session, entry, { paymentStatus: CASH_DISPUTED, at });
        await audit('CASH_DISPUTED', entry, { status: entry.status }, { status: 'DISPUTED' }, actor, { ip, requestId }, session, reason);
        return updated;
      });
    },

    async reverse({ actor, id, body, idempotencyKey, ip, requestId }) {
      const reason = textBetween(body.reason, 'reason');
      const expected = versionIn(body);
      return decide('post_admin_cash_collections_id_reverse', { actor, id, body, idempotencyKey }, async (session, _id, at) => {
        const entry = await loadEntry(session, _id, expected, ['APPROVED'], 'Only an approved entry can be reversed.');
        const order = await orders.findOne({ _id: entry.orderId }, { session });
        if (!order || order.paymentStatus !== 'CAPTURED') throw conflict('ORDER_NOT_PAYABLE', 'This order is no longer paid by this cash.');
        const updated = await move(session, entry, { status: 'REVERSED', reversalReason: reason, updatedAt: at });
        await postCashReversal(db, session, order, { receiptId: receiptIdOf(entry), amountPaise: Number(entry.amountPaise), at });
        // Goods not yet handed over wait until the money is sorted out. Stock already taken is not put back here.
        const hold = ['PROCESSING', 'READY_FOR_PICKUP'].includes(order.status);
        await orders.updateOne(
          { _id: order._id, version: order.version },
          {
            $set: {
              paymentStatus: 'CASH_REVERSED',
              cashReversed: true,
              cashEntryId: entry._id,
              updatedAt: at,
              ...(hold
                ? {
                    status: 'ON_HOLD',
                    heldFrom: order.status,
                    cashHeld: true,
                    statusReason: 'The payment for this order is being checked.',
                  }
                : {}),
            },
            $inc: { version: 1 },
            ...(hold ? { $push: { statusHistory: { $each: [history('ON_HOLD', at, actor, 'cash entry reversed')], $slice: -60 } } } : {}),
          },
          { session },
        );
        await audit('CASH_REVERSED', entry, { status: entry.status }, { status: 'REVERSED' }, actor, { ip, requestId }, session, reason);
        return updated;
      });
    },

    async correct({ actor, id, body, idempotencyKey, ip, requestId }) {
      const reason = textBetween(body.reason, 'reason');
      const expected = versionIn(body);
      return decide('post_admin_cash_collections_id_correct', { actor, id, body, idempotencyKey }, async (session, _id, at) => {
        const entry = await loadEntry(
          session,
          _id,
          expected,
          ['REJECTED', 'DISPUTED', 'REVERSED'],
          'Only a rejected, disputed or reversed entry can be corrected.',
        );
        const order = await orders.findOne({ _id: entry.orderId }, { session });
        // Either this entry still holds the order, or the order was let go and is waiting for payment again.
        const holds = order?.cashEntryId?.equals(entry._id) && [CASH_DISPUTED, 'CASH_REVERSED'].includes(order.paymentStatus);
        const free = order?.status === 'PAYMENT_PENDING' && NOT_PAID.includes(order.paymentStatus);
        if (!holds && !free) throw conflict('ORDER_NOT_PAYABLE', 'This order is no longer waiting for this cash.');
        const set = {};
        if (body.amountPaise !== undefined && body.amountPaise !== Number(order.totalPaise))
          throw validation('amountPaise', 'AMOUNT_MISMATCH');
        if (Number(order.totalPaise) !== Number(entry.amountPaise)) set.amountPaise = Number(order.totalPaise);
        if (body.receiptReference !== undefined) set.receiptReference = textBetween(body.receiptReference, 'receiptReference', 1, 60);
        if (set.receiptReference && set.receiptReference !== entry.receiptReference && (await policy()).receiptNumbering === 'AUTO')
          throw conflict('RECEIPT_NUMBER_AUTOMATIC', 'Receipts are numbered automatically. The number cannot be changed.');
        if (body.note !== undefined) set.note = clean(body.note).slice(0, 500) || null;
        const evidence = await evidenceOf(session, actor, body.evidenceAssetIds, entry);
        if (evidence !== undefined) set.evidenceAssetIds = evidence;
        // A customer who never said yes is asked (again); one who did is not.
        const confirmed = Boolean(entry.customerConfirmedAt) && set.amountPaise === undefined;
        const updated = await move(session, entry, {
          ...set,
          status: confirmed ? 'PENDING_APPROVAL' : 'PENDING_CUSTOMER_CONFIRMATION',
          approvalMode: 'APPROVER_REQUIRED',
          reconciliationStatus: 'NOT_APPLICABLE',
          correctedBy: { id: String(actor.id), displayName: actor.fullName },
          round: (entry.round ?? 0) + 1,
          updatedAt: at,
        });
        await orders.updateOne(
          { _id: order._id, version: order.version },
          {
            $set: {
              paymentStatus: confirmed ? CASH_PENDING_APPROVAL : CASH_AWAITING,
              cashEntryId: entry._id,
              updatedAt: at,
              ...(confirmed ? {} : { cashConfirmation: { id: entry._id, amountPaise: Number(updated.amountPaise) } }),
            },
            ...(confirmed ? { $unset: { cashConfirmation: '' } } : {}),
            $inc: { version: 1 },
          },
          { session },
        );
        await audit(
          'CASH_CORRECTED',
          entry,
          { status: entry.status, receiptReference: entry.receiptReference },
          { status: updated.status, receiptReference: updated.receiptReference },
          actor,
          { ip, requestId },
          session,
          reason,
        );
        return updated;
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
