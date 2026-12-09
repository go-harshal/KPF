// Stock counts (D-0124; PRD 11.2). A count records what was found on the shelf at a stated time. Nothing changes the stock until it is
// reconciled, and the person who created it cannot reconcile it (PRD 11.4 spirit; the engine and this service both refuse).
//  - create: DRAFT with counted quantities (zero is allowed). No edit operation exists, so a count is replaced by making another.
//  - submit: DRAFT -> SUBMITTED. Locks the count for review.
//  - reconcile: SUBMITTED -> RECONCILED by someone other than the creator. For each line, expected = stock on hand now
//    minus every movement posted after the count time (sales continue 24 hours a day, so the shelf is compared with what the books said at
//    that moment, not with today's figure). The difference is posted as ONE COUNT_VARIANCE movement per line, all in one transaction;
//    a decrease that would take stock below zero is refused with INSUFFICIENT_STOCK and nothing is posted.
import { Long, ObjectId } from 'mongodb';
import { ApiError, inventoryRules as rules } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { executeIdempotent, parseIdempotencyKey, requestHash } from '../db/idempotency.js';
import { INVENTORY_BALANCES, INVENTORY_MOVEMENTS, LOCATION_CODE, STOCK_COUNTS } from '../db/inventory.js';
import { updateVersioned } from '../db/version.js';
import { decodeCursor } from './onboarding-service.js';
import { parseLimit } from './session-service.js';

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const validation = (errors) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', { meta: { errors } });
const conflict = (code, detail) => new ApiError(409, code, 'Not allowed', detail);
const stale = () =>
  new ApiError(412, 'VERSION_MISMATCH', 'Record changed', 'This stock count was changed by someone else. Reload and try again.');
const oidOf = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);
const L = (n) => Long.fromBigInt(BigInt(n));
const num = (v) => (typeof v === 'bigint' ? v : BigInt(Long.isLong(v) ? v.toString() : v));
const iso = (d) => (d ? new Date(d).toISOString() : undefined);
const actorDoc = (a) => ({ id: String(a.id), role: a.role, fullName: a.fullName });
const actorRes = (a) => (a ? { id: String(a.id), displayName: a.fullName } : undefined);

export function createStockCounts({ client, db, clock, microToText, stockItem, ensureBalance, postMovement }) {
  const counts = db.collection(STOCK_COUNTS);
  const balances = db.collection(INVENTORY_BALANCES);
  const movements = db.collection(INVENTORY_MOVEMENTS);

  const toResource = (c) => ({
    id: String(c._id),
    status: c.status,
    countedAt: iso(c.countedAt),
    lines: c.lines.map((l) => ({
      productId: String(l.productId),
      ...(l.variantId ? { variantId: String(l.variantId) } : {}),
      unitCode: l.unitCode,
      countedQuantity: microToText(l.countedMicro),
      ...(l.expectedMicro !== undefined && l.expectedMicro !== null ? { expectedQuantity: microToText(l.expectedMicro) } : {}),
      ...(l.varianceMicro !== undefined && l.varianceMicro !== null ? { varianceQuantity: microToText(l.varianceMicro) } : {}),
    })),
    createdBy: actorRes(c.createdBy),
    ...(c.approvedBy ? { approvedBy: actorRes(c.approvedBy) } : {}),
    ...(c.reconciledAt ? { reconciledAt: iso(c.reconciledAt) } : {}),
    version: c.version,
  });

  const audit = (action, count, before, after, actor, { ip, requestId }, session, reason = null) =>
    appendAuditEvent(
      db,
      {
        actorUserId: String(actor.id),
        actorRole: actor.role,
        actorName: actor.fullName,
        action,
        module: 'inventory',
        targetType: 'stockCount',
        targetId: String(count._id),
        before,
        after,
        ip: ip ?? null,
        requestId,
        reason,
      },
      { session, clock },
    );

  async function create({ body, actor, idempotencyKey, ip, requestId }) {
    const idem = parseIdempotencyKey(idempotencyKey);
    const shape = rules.checkStockCountShape(body, clock());
    if (!shape.ok) throw validation([{ path: shape.field, message: shape.reason }]);
    const lines = [];
    for (const [i, l] of shape.value.lines.entries()) {
      const item = await stockItem({ productId: l.productId, variantId: l.variantId ?? undefined, unitCode: l.unitCode }, undefined).catch(
        (err) => {
          // Name the line, not just the field.
          if (err instanceof ApiError && err.status === 422)
            throw validation((err.meta?.errors ?? []).map((e) => ({ ...e, path: `lines[${i}].${e.path}` })));
          throw err;
        },
      );
      const q = rules.countedMicro(l.countedQuantity, item.precision);
      if (!q.ok) throw validation([{ path: `lines[${i}].countedQuantity`, message: q.reason }]);
      lines.push({ productId: item.productId, variantId: item.variantId, unitCode: item.unitCode, countedMicro: L(q.micro) });
    }
    const result = await executeIdempotent(
      { client, db },
      {
        scope: `post_admin_inventory_stock_counts:${actor.id}`,
        key: idem,
        requestHash: requestHash({ operationId: 'post_admin_inventory_stock_counts', body }),
      },
      async (session) => {
        const at = clock();
        const doc = {
          locationCode: LOCATION_CODE,
          status: 'DRAFT',
          countedAt: shape.value.countedAt,
          lines,
          createdBy: actorDoc(actor),
          submittedBy: null,
          submittedAt: null,
          submitNote: null,
          approvedBy: null,
          reconciledAt: null,
          reconcileNote: null,
          version: 1,
          createdAt: at,
          updatedAt: at,
        };
        const { insertedId } = await counts.insertOne(doc, { session });
        await audit(
          'STOCK_COUNT_CREATED',
          { _id: insertedId },
          null,
          { status: 'DRAFT', countedAt: doc.countedAt.toISOString(), lines: lines.length },
          actor,
          { ip, requestId },
          session,
        );
        return { status: 200, body: toResource({ _id: insertedId, ...doc }) };
      },
      { clock },
    );
    return { status: result.status, data: result.body, version: result.body.version };
  }

  async function submit({ id, body, actor, idempotencyKey, ip, requestId }) {
    const idem = parseIdempotencyKey(idempotencyKey);
    if (!Number.isInteger(body.expectedVersion) || body.expectedVersion < 1)
      throw validation([{ path: 'expectedVersion', message: 'VERSION_NOT_VALID' }]);
    if (body.note !== undefined && (typeof body.note !== 'string' || body.note.length > 500))
      throw validation([{ path: 'note', message: 'NOTE_LENGTH' }]);
    const _id = oidOf(id);
    if (!_id) throw notFound();
    const result = await executeIdempotent(
      { client, db },
      {
        scope: `post_admin_inventory_stock_counts_id_submit:${actor.id}:${id}`,
        key: idem,
        requestHash: requestHash({ operationId: 'post_admin_inventory_stock_counts_id_submit', id, body }),
      },
      async (session) => {
        const c = await counts.findOne({ _id }, { session });
        if (!c) throw notFound();
        if (c.status !== 'DRAFT') throw conflict('STOCK_COUNT_NOT_DRAFT', 'Only a draft count can be submitted.');
        if (c.version !== body.expectedVersion) throw stale();
        const at = clock();
        const done = await updateVersioned(
          counts,
          { _id },
          c.version,
          { $set: { status: 'SUBMITTED', submittedBy: actorDoc(actor), submittedAt: at, submitNote: body.note ?? null } },
          { session, now: () => at },
        );
        await audit(
          'STOCK_COUNT_SUBMITTED',
          c,
          { status: c.status, version: c.version },
          { status: 'SUBMITTED', version: done.version },
          actor,
          { ip, requestId },
          session,
          body.note ?? null,
        );
        return { status: 200, body: toResource(done) };
      },
      { clock },
    );
    return { status: result.status, data: result.body, version: result.body.version };
  }

  async function reconcile({ id, body, actor, idempotencyKey, ip, requestId }) {
    const idem = parseIdempotencyKey(idempotencyKey);
    if (!Number.isInteger(body.expectedVersion) || body.expectedVersion < 1)
      throw validation([{ path: 'expectedVersion', message: 'VERSION_NOT_VALID' }]);
    if (body.note !== undefined && (typeof body.note !== 'string' || body.note.length > 500))
      throw validation([{ path: 'note', message: 'NOTE_LENGTH' }]);
    const _id = oidOf(id);
    if (!_id) throw notFound();
    const first = await counts.findOne({ _id });
    if (!first) throw notFound();
    // The balance row must exist before the transaction (see ensureBalance).
    for (const l of first.lines) await ensureBalance({ productId: l.productId, variantId: l.variantId, unitCode: l.unitCode });
    const result = await executeIdempotent(
      { client, db },
      {
        scope: `post_admin_inventory_stock_counts_id_reconcile:${actor.id}:${id}`,
        key: idem,
        requestHash: requestHash({ operationId: 'post_admin_inventory_stock_counts_id_reconcile', id, body }),
      },
      async (session) => {
        const c = await counts.findOne({ _id }, { session });
        if (!c) throw notFound();
        // Defence in depth: the engine already refuses the creator. (Whoever submitted may reconcile: with two decision makers, forbidding
        // that as well would leave a count that one of them submitted for the other to create unable to be reconciled by anyone.)
        if (c.createdBy.id === String(actor.id))
          throw new ApiError(403, 'SELF_APPROVAL', 'Not allowed', 'You cannot reconcile a stock count that you created.');
        if (c.status !== 'SUBMITTED') throw conflict('STOCK_COUNT_NOT_SUBMITTED', 'Only a submitted count can be reconciled.');
        if (c.version !== body.expectedVersion) throw stale();
        const at = clock();
        const lines = [];
        const posted = [];
        for (const l of c.lines) {
          const bal = await balances.findOne(
            { locationCode: LOCATION_CODE, productId: l.productId, variantId: l.variantId },
            { session, projection: { onHandMicro: 1 } },
          );
          const onHand = bal ? num(bal.onHandMicro) : 0n;
          const since = await movements
            .aggregate(
              [
                { $match: { locationCode: LOCATION_CODE, productId: l.productId, variantId: l.variantId, postedAt: { $gt: c.countedAt } } },
                { $group: { _id: null, total: { $sum: '$deltaMicro' } } },
              ],
              { session },
            )
            .toArray();
          const after = since.length ? num(since[0].total) : 0n;
          const expected = onHand - after;
          // Stock cannot have been below zero; a negative figure means the books are inconsistent and nothing may be posted.
          if (expected < 0n)
            throw conflict('STOCK_RECORDS_INCONSISTENT', 'The stock records do not add up for one item. Nothing was changed.');
          const variance = num(l.countedMicro) - expected;
          if (variance !== 0n) {
            const m = await postMovement(session, {
              productId: l.productId,
              variantId: l.variantId,
              unitCode: l.unitCode,
              movementType: 'COUNT_VARIANCE',
              deltaMicro: variance,
              referenceType: 'STOCK_COUNT',
              referenceId: String(c._id),
              reason: `stock count ${c.countedAt.toISOString()}`,
              createdBy: c.createdBy,
              approvedBy: actorDoc(actor),
              postedAt: at,
              requestId,
            });
            posted.push(String(m._id));
          }
          // A stored int64 read back is a plain number; it must go back in as int64 or the validator refuses it.
          lines.push({
            productId: l.productId,
            variantId: l.variantId,
            unitCode: l.unitCode,
            countedMicro: L(num(l.countedMicro)),
            expectedMicro: L(expected),
            varianceMicro: L(variance),
          });
        }
        const done = await updateVersioned(
          counts,
          { _id },
          c.version,
          { $set: { status: 'RECONCILED', lines, approvedBy: actorDoc(actor), reconciledAt: at, reconcileNote: body.note ?? null } },
          { session, now: () => at },
        );
        await audit(
          'STOCK_COUNT_RECONCILED',
          c,
          { status: c.status, version: c.version },
          { status: 'RECONCILED', version: done.version, linesWithVariance: posted.length, movementIds: posted },
          actor,
          { ip, requestId },
          session,
          body.note ?? null,
        );
        return { status: 200, body: toResource(done) };
      },
      { clock },
    );
    return { status: result.status, data: result.body, version: result.body.version };
  }

  async function list({ query = {} }) {
    const limit = parseLimit(query.limit);
    const f = {};
    if (query.status !== undefined) {
      if (!['DRAFT', 'SUBMITTED', 'RECONCILED', 'CANCELLED'].includes(query.status))
        throw validation([{ path: 'status', message: 'STATUS_NOT_VALID' }]);
      f.status = query.status;
    }
    if (query.cursor !== undefined) {
      const c = decodeCursor(query.cursor);
      f.$and = [{ $or: [{ createdAt: { $lt: c.t } }, { createdAt: c.t, _id: { $lt: c.i } }] }];
    }
    const rows = await counts
      .find(f)
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .toArray();
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    return {
      items: page.map(toResource),
      nextCursor:
        rows.length > limit
          ? Buffer.from(JSON.stringify({ t: last.createdAt.getTime(), i: String(last._id) })).toString('base64url')
          : null,
    };
  }

  /** What the engine needs to judge a reconcile: who created the count, and its state. */
  async function loadForDecision(id) {
    const _id = oidOf(id);
    const c = _id ? await counts.findOne({ _id }, { projection: { createdBy: 1, status: 1 } }) : null;
    return c ? { createdBy: c.createdBy.id, status: c.status } : null;
  }

  return {
    createStockCount: create,
    submitStockCount: submit,
    reconcileStockCount: reconcile,
    listStockCounts: list,
    loadStockCount: loadForDecision,
  };
}
