// Inventory (D-0115; PRD 11; Blueprint 5.3.8). One central location, no reservations, no batches.
//  - Stock is held per product, or per variant when the product has variants, in whole micro-units (int64) so arithmetic is exact.
//  - Every change is an append-only movement written in the SAME transaction as the balance change and the stored idempotent answer.
//  - A decrease uses a conditional atomic update (onHand >= quantity); stock never goes below zero. No negative-stock policy exists in
//    the contract, so none is offered: a decrease that would go below zero is refused with INSUFFICIENT_STOCK.
//  - Opening stock is blocked until the Super Admin has confirmed the farm location, and is posted once per item.
//  - An adjustment is created waiting for approval; someone other than its creator approves, and approval posts it atomically.
//  - deductSale() is the primitive checkout will call inside its own transaction; it is not an endpoint.
import { Long, ObjectId } from 'mongodb';
import { ApiError, inventoryRules as rules, priceResolver } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { executeIdempotent, parseIdempotencyKey, requestHash } from '../db/idempotency.js';
import {
  ADJUSTMENT_STATUSES,
  INVENTORY_BALANCES,
  INVENTORY_LOCATIONS,
  INVENTORY_MOVEMENTS,
  LOCATION_CODE,
  STOCK_ADJUSTMENTS,
} from '../db/inventory.js';
import { FILE_ASSETS } from '../db/assets.js';
import { PRODUCTS, UNITS } from '../db/catalogue.js';
import { SETTINGS } from '../db/settings.js';
import { updateVersioned } from '../db/version.js';
import { decodeCursor } from './onboarding-service.js';
import { parseLimit } from './session-service.js';
import { createStockCounts } from './stock-count-service.js';

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const validation = (errors) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', { meta: { errors } });
const conflict = (code, detail) => new ApiError(409, code, 'Not allowed', detail);
const oid = (v) => (v === null || v === undefined ? null : new ObjectId(v));
const oidOf = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);
const L = (n) => Long.fromBigInt(BigInt(n));
const num = (v) => (typeof v === 'bigint' ? v : BigInt(Long.isLong(v) ? v.toString() : v));

/** Micro-units (any integer type) as plain decimal text without trailing zeros, e.g. 3500000 -> "3.5", -1000000 -> "-1". */
export function microToText(m) {
  const v = num(m);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const whole = abs / 1_000_000n;
  const frac = String(abs % 1_000_000n)
    .padStart(6, '0')
    .replace(/0+$/, '');
  const out = frac ? `${whole}.${frac}` : String(whole);
  return neg && out !== '0' ? `-${out}` : out;
}
const iso = (d) => (d ? new Date(d).toISOString() : undefined);
const actorResource = (a) => (a ? { id: String(a.id), displayName: a.fullName } : undefined);
const actorDoc = (a) => ({ id: String(a.id), role: a.role, fullName: a.fullName });
const light = (o) => JSON.parse(JSON.stringify(o, (_k, v) => (typeof v === 'bigint' ? String(v) : v)));

export function toLocationResource(doc) {
  if (!doc) return { locationCode: LOCATION_CODE, validated: false, version: 0 };
  return {
    locationCode: LOCATION_CODE,
    name: doc.name,
    address: doc.address,
    validated: doc.validatedAt !== null,
    ...(doc.validatedAt ? { validatedAt: iso(doc.validatedAt) } : {}),
    ...(doc.validatedBy ? { validatedBy: actorResource(doc.validatedBy) } : {}),
    version: doc.version,
  };
}
export const toBalanceResource = (b) => ({
  locationCode: LOCATION_CODE,
  productId: String(b.productId),
  ...(b.variantId ? { variantId: String(b.variantId) } : {}),
  unitCode: b.unitCode,
  onHandQuantity: microToText(b.onHandMicro),
  // No reservations in Release 1, so what is on hand is what is available.
  availableQuantity: microToText(b.onHandMicro),
  unavailable: num(b.onHandMicro) <= 0n,
  version: b.version,
  updatedAt: iso(b.updatedAt),
});
export const toMovementResource = (m) => ({
  id: String(m._id),
  productId: String(m.productId),
  ...(m.variantId ? { variantId: String(m.variantId) } : {}),
  movementType: m.movementType,
  // Signed: a sale issue or a decrease is negative.
  quantity: microToText(m.deltaMicro),
  unitCode: m.unitCode,
  ...(m.referenceType ? { referenceType: m.referenceType } : {}),
  ...(m.referenceId ? { referenceId: m.referenceId } : {}),
  ...(m.reason ? { reason: m.reason } : {}),
  ...(m.createdBy ? { createdBy: actorResource(m.createdBy) } : {}),
  ...(m.approvedBy ? { approvedBy: actorResource(m.approvedBy) } : {}),
  postedAt: iso(m.postedAt),
});
export const toAdjustmentResource = (a) => ({
  id: String(a._id),
  productId: String(a.productId),
  ...(a.variantId ? { variantId: String(a.variantId) } : {}),
  quantityDelta: microToText(a.deltaMicro),
  unitCode: a.unitCode,
  reason: a.reason,
  category: a.category ?? 'ADJUSTMENT',
  status: a.status,
  ...(a.evidenceAssetIds?.length ? { evidenceAssetIds: a.evidenceAssetIds.map(String) } : {}),
  createdBy: actorResource(a.createdBy),
  ...(a.approvedBy ? { approvedBy: actorResource(a.approvedBy) } : {}),
  ...(a.postedAt ? { postedAt: iso(a.postedAt) } : {}),
  version: a.version,
});

const encodeAt = (row, field) =>
  Buffer.from(JSON.stringify({ t: new Date(row[field]).getTime(), i: String(row._id) })).toString('base64url');

export function createInventoryService({ client, db, clock = () => new Date() }) {
  const locations = db.collection(INVENTORY_LOCATIONS);
  const balances = db.collection(INVENTORY_BALANCES);
  const movements = db.collection(INVENTORY_MOVEMENTS);
  const adjustments = db.collection(STOCK_ADJUSTMENTS);
  const products = db.collection(PRODUCTS);
  const units = db.collection(UNITS);

  const audit = (action, targetType, targetId, before, after, actor, { ip, requestId }, session, reason = null) =>
    appendAuditEvent(
      db,
      {
        actorUserId: String(actor.id),
        actorRole: actor.role,
        actorName: actor.fullName,
        action,
        module: 'inventory',
        targetType,
        targetId: String(targetId),
        before: before ? light(before) : null,
        after: after ? light(after) : null,
        ip: ip ?? null,
        requestId,
        reason,
      },
      { session, clock },
    );

  // The product, its unit precision and its variant must fit the request. Stock is kept per variant when the product has variants.
  async function stockItem(body, session) {
    const productId = oidOf(body.productId);
    const product = productId ? await products.findOne({ _id: productId }, { session }) : null;
    if (!product || product.status === 'ARCHIVED') throw validation([{ path: 'productId', message: 'PRODUCT_NOT_FOUND' }]);
    if (body.unitCode !== product.unitCode) throw validation([{ path: 'unitCode', message: 'UNIT_DIFFERS_FROM_PRODUCT' }]);
    const hasVariants = product.variants.length > 0;
    if (hasVariants && !body.variantId) throw validation([{ path: 'variantId', message: 'VARIANT_REQUIRED' }]);
    if (!hasVariants && body.variantId) throw validation([{ path: 'variantId', message: 'PRODUCT_HAS_NO_VARIANTS' }]);
    if (hasVariants) {
      const variant = product.variants.find((v) => String(v._id) === body.variantId);
      if (!variant || !variant.isActive) throw validation([{ path: 'variantId', message: 'VARIANT_NOT_FOUND_OR_INACTIVE' }]);
    }
    const unit = await units.findOne({ code: product.unitCode }, { session, projection: { precision: 1 } });
    return { product, productId, variantId: oid(body.variantId), unitCode: product.unitCode, precision: unit?.precision ?? 0 };
  }
  const checked = (result) => {
    if (!result.ok) throw validation([{ path: result.field, message: result.reason }]);
    return result.value;
  };
  const microOf = (text, precision) => {
    const negative = text.startsWith('-');
    const q = priceResolver.quantityMicro(negative ? text.slice(1) : text, precision);
    return negative ? -q.micro : q.micro;
  };
  const MAX_MICRO = 1_000_000_000n * 1_000_000n; // 1 billion units is far beyond any real stock and keeps int64 safe

  // The balance row must exist before a transaction so two first postings cannot both insert (a duplicate key would abort one).
  async function ensureBalance(item) {
    try {
      await balances.updateOne(
        { locationCode: LOCATION_CODE, productId: item.productId, variantId: item.variantId },
        { $setOnInsert: { unitCode: item.unitCode, onHandMicro: L(0), version: 1, updatedAt: clock() } },
        { upsert: true },
      );
    } catch (err) {
      if (err?.code !== 11000) throw err;
    }
  }

  /**
   * Post one movement inside the caller's transaction. A decrease is conditional (onHand >= amount) so stock never goes below zero.
   * Returns the stored movement.
   */
  async function postMovement(session, m) {
    const delta = num(m.deltaMicro);
    const filter = { locationCode: LOCATION_CODE, productId: m.productId, variantId: m.variantId };
    if (delta < 0n) filter.onHandMicro = { $gte: L(-delta) };
    const updated = await balances.findOneAndUpdate(
      filter,
      { $inc: { onHandMicro: L(delta), version: 1 }, $set: { updatedAt: m.postedAt } },
      { session, returnDocument: 'after' },
    );
    if (!updated) {
      if (delta < 0n) throw conflict('INSUFFICIENT_STOCK', 'There is not enough stock on hand for this change.');
      throw notFound();
    }
    if (num(updated.onHandMicro) > MAX_MICRO) throw validation([{ path: 'quantity', message: 'QUANTITY_TOO_LARGE' }]);
    const doc = {
      locationCode: LOCATION_CODE,
      productId: m.productId,
      variantId: m.variantId,
      unitCode: m.unitCode,
      movementType: m.movementType,
      deltaMicro: L(delta),
      balanceAfterMicro: L(num(updated.onHandMicro)),
      referenceType: m.referenceType ?? null,
      referenceId: m.referenceId ?? null,
      reason: m.reason ?? null,
      createdBy: m.createdBy ?? null,
      approvedBy: m.approvedBy ?? null,
      postedAt: m.postedAt,
      requestId: m.requestId,
    };
    const { insertedId } = await movements.insertOne(doc, { session });
    return { _id: insertedId, ...doc };
  }

  async function receive({ body, actor, idempotencyKey, ip, requestId, opening }) {
    const operationId = opening ? 'post_admin_inventory_opening_balance' : 'post_admin_inventory_receipts';
    const idem = parseIdempotencyKey(idempotencyKey);
    const item = await stockItem(body, undefined);
    const value = checked(rules.checkReceipt(body, { precision: item.precision, opening }));
    const delta = microOf(value.quantity, item.precision);
    if (delta > MAX_MICRO) throw validation([{ path: 'quantity', message: 'QUANTITY_TOO_LARGE' }]);
    if (opening) {
      const loc = await locations.findOne({ code: LOCATION_CODE });
      if (!loc || loc.validatedAt === null)
        throw conflict('LOCATION_NOT_VALIDATED', 'The Super Admin must validate the farm location before opening stock can be posted.');
    }
    await ensureBalance(item);
    try {
      const result = await executeIdempotent(
        { client, db },
        { scope: `${operationId}:${actor.id}`, key: idem, requestHash: requestHash({ operationId, body }) },
        async (session) => {
          if (opening) {
            const loc = await locations.findOne({ code: LOCATION_CODE }, { session });
            if (!loc || loc.validatedAt === null)
              throw conflict(
                'LOCATION_NOT_VALIDATED',
                'The Super Admin must validate the farm location before opening stock can be posted.',
              );
            if (
              await movements.findOne(
                { productId: item.productId, variantId: item.variantId, movementType: 'OPENING_BALANCE' },
                { session, projection: { _id: 1 } },
              )
            )
              throw conflict(
                'OPENING_BALANCE_ALREADY_POSTED',
                'Opening stock has already been posted for this item. Use an adjustment to correct it.',
              );
          }
          const posted = await postMovement(session, {
            ...item,
            movementType: opening ? 'OPENING_BALANCE' : 'RECEIPT',
            deltaMicro: delta,
            referenceType: value.source,
            referenceId: value.reference,
            reason: value.reason,
            createdBy: actorDoc(actor),
            postedAt: clock(),
            requestId,
          });
          await audit(
            opening ? 'INVENTORY_OPENING_BALANCE' : 'INVENTORY_RECEIPT',
            'inventoryMovement',
            posted._id,
            null,
            { ...posted, createdBy: undefined },
            actor,
            { ip, requestId },
            session,
            value.reason,
          );
          return { status: 200, body: toMovementResource(posted) };
        },
        { clock },
      );
      return { status: result.status, data: result.body };
    } catch (err) {
      if (err?.code === 11000) throw conflict('OPENING_BALANCE_ALREADY_POSTED', 'Opening stock has already been posted for this item.');
      throw err;
    }
  }

  // PRD 11.4 (D-0313). Each photograph must have passed the upload checks as stock evidence, have been sent by the person asking, and
  // belong to no other adjustment. Touching the file makes two requests for the same photograph collide, so only one can use it.
  async function checkEvidence(ids, actor, at, session) {
    const refuse = (code) => validation([{ path: 'evidenceAssetIds', message: code }]);
    if (ids.length === 0) {
      const rule = await db.collection(SETTINGS).findOne({ key: 'STOCK_EVIDENCE' }, { session });
      if (rule?.value.required === true) throw refuse('EVIDENCE_REQUIRED');
      return;
    }
    for (const id of ids) {
      const file = await db
        .collection(FILE_ASSETS)
        .updateOne(
          { _id: new ObjectId(id), purpose: 'STOCK_EVIDENCE', status: 'AVAILABLE', ownerId: new ObjectId(String(actor.id)) },
          { $set: { updatedAt: at } },
          { session },
        );
      if (file.matchedCount !== 1) throw refuse('EVIDENCE_NOT_VALID');
      if (await adjustments.findOne({ evidenceAssetIds: new ObjectId(id) }, { session, projection: { _id: 1 } }))
        throw refuse('EVIDENCE_ALREADY_USED');
    }
  }

  async function createAdjustment({ body, query = {}, actor, idempotencyKey, ip, requestId }) {
    const idem = parseIdempotencyKey(idempotencyKey);
    if (query.status !== undefined && query.status !== 'PENDING_APPROVAL')
      throw validation([{ path: 'status', message: 'ADJUSTMENTS_START_AS_PENDING_APPROVAL' }]);
    const item = await stockItem(body, undefined);
    const value = checked(rules.checkAdjustment(body, { precision: item.precision }));
    const delta = microOf(value.quantityDelta, item.precision);
    if (delta > MAX_MICRO || -delta > MAX_MICRO) throw validation([{ path: 'quantityDelta', message: 'QUANTITY_TOO_LARGE' }]);
    const result = await executeIdempotent(
      { client, db },
      {
        scope: `post_admin_inventory_adjustments:${actor.id}`,
        key: idem,
        requestHash: requestHash({ operationId: 'post_admin_inventory_adjustments', body }),
      },
      async (session) => {
        const at = clock();
        await checkEvidence(value.evidenceAssetIds, actor, at, session);
        const doc = {
          locationCode: LOCATION_CODE,
          productId: item.productId,
          variantId: item.variantId,
          unitCode: item.unitCode,
          deltaMicro: L(delta),
          reason: value.reason,
          category: value.category,
          evidenceAssetIds: value.evidenceAssetIds.map((e) => new ObjectId(e)),
          status: 'PENDING_APPROVAL',
          createdBy: actorDoc(actor),
          approvedBy: null,
          approvalNote: null,
          postedAt: null,
          version: 1,
          createdAt: at,
          updatedAt: at,
        };
        const { insertedId } = await adjustments.insertOne(doc, { session });
        await audit(
          'INVENTORY_ADJUSTMENT_REQUESTED',
          'stockAdjustment',
          insertedId,
          null,
          { ...doc, createdBy: undefined },
          actor,
          { ip, requestId },
          session,
          value.reason,
        );
        return { status: 200, body: toAdjustmentResource({ _id: insertedId, ...doc }) };
      },
      { clock },
    );
    return { status: result.status, data: result.body, version: result.body.version };
  }

  async function approveAdjustment({ id, body, actor, idempotencyKey, ip, requestId }) {
    const idem = parseIdempotencyKey(idempotencyKey);
    const _id = oidOf(id);
    if (!_id) throw notFound();
    const first = await adjustments.findOne({ _id });
    if (!first) throw notFound();
    await ensureBalance({ productId: first.productId, variantId: first.variantId, unitCode: first.unitCode });
    const result = await executeIdempotent(
      { client, db },
      {
        scope: `post_admin_inventory_adjustments_id_approve:${actor.id}:${id}`,
        key: idem,
        requestHash: requestHash({ operationId: 'post_admin_inventory_adjustments_id_approve', id, body }),
      },
      async (session) => {
        const adj = await adjustments.findOne({ _id }, { session });
        if (!adj) throw notFound();
        // Defence in depth: the engine already refuses self-approval; the service refuses it too.
        if (adj.createdBy.id === String(actor.id))
          throw new ApiError(403, 'SELF_APPROVAL', 'Not allowed', 'You cannot approve an adjustment you created.');
        if (adj.status !== 'PENDING_APPROVAL')
          throw conflict('ADJUSTMENT_NOT_PENDING', 'Only an adjustment waiting for approval can be approved.');
        if (adj.version !== body.expectedVersion)
          throw new ApiError(
            412,
            'VERSION_MISMATCH',
            'Record changed',
            'This adjustment was changed by someone else. Reload and try again.',
          );
        const at = clock();
        const delta = num(adj.deltaMicro);
        const posted = await postMovement(session, {
          productId: adj.productId,
          variantId: adj.variantId,
          unitCode: adj.unitCode,
          movementType: (adj.category ?? 'ADJUSTMENT') !== 'ADJUSTMENT' ? adj.category : delta > 0n ? 'ADJUSTMENT_IN' : 'ADJUSTMENT_OUT',
          deltaMicro: delta,
          referenceType: 'STOCK_ADJUSTMENT',
          referenceId: String(adj._id),
          reason: adj.reason,
          createdBy: adj.createdBy,
          approvedBy: actorDoc(actor),
          postedAt: at,
          requestId,
        });
        const done = await updateVersioned(
          adjustments,
          { _id },
          adj.version,
          { $set: { status: 'POSTED', approvedBy: actorDoc(actor), approvalNote: body.note ?? null, postedAt: at } },
          { session, now: () => at },
        );
        await audit(
          'INVENTORY_ADJUSTMENT_APPROVED',
          'stockAdjustment',
          adj._id,
          { status: adj.status, version: adj.version },
          { status: 'POSTED', version: done.version, movementId: String(posted._id) },
          actor,
          { ip, requestId },
          session,
          body.note ?? null,
        );
        return { status: 200, body: toAdjustmentResource(done) };
      },
      { clock },
    );
    return { status: result.status, data: result.body, version: result.body.version };
  }

  async function putLocation({ body, actor, ip, requestId }) {
    const { name, address, validated } = checked(rules.checkLocation(body));
    const at = clock();
    const validatedFields = validated ? { validatedAt: at, validatedBy: actorDoc(actor) } : { validatedAt: null, validatedBy: null };
    const current = await locations.findOne({ code: LOCATION_CODE });
    if (!current) {
      if (body.expectedVersion !== undefined && body.expectedVersion !== 0)
        throw new ApiError(412, 'VERSION_MISMATCH', 'Record changed', 'The location does not exist yet.');
      try {
        const doc = { code: LOCATION_CODE, name, address, ...validatedFields, version: 1, createdAt: at, updatedAt: at };
        await locations.insertOne(doc);
        await audit('INVENTORY_LOCATION_SET', 'inventoryLocation', LOCATION_CODE, null, doc, actor, { ip, requestId }, undefined);
        return { status: 200, data: toLocationResource(doc) };
      } catch (err) {
        if (err?.code === 11000)
          throw new ApiError(
            412,
            'VERSION_MISMATCH',
            'Record changed',
            'The location was just created by someone else. Reload and try again.',
          );
        throw err;
      }
    }
    if (body.expectedVersion === undefined) throw validation([{ path: 'expectedVersion', message: 'VERSION_REQUIRED' }]);
    const done = await updateVersioned(
      locations,
      { code: LOCATION_CODE },
      body.expectedVersion,
      { $set: { name, address, ...validatedFields } },
      { now: () => at },
    );
    await audit(
      'INVENTORY_LOCATION_SET',
      'inventoryLocation',
      LOCATION_CODE,
      { name: current.name, address: current.address, validated: current.validatedAt !== null },
      { name, address, validated },
      actor,
      { ip, requestId },
      undefined,
    );
    return { status: 200, data: toLocationResource(done) };
  }

  async function pageOf(col, filter, sort, field, map, query) {
    const limit = parseLimit(query.limit);
    const f = { ...filter };
    if (query.cursor !== undefined) {
      const c = decodeCursor(query.cursor);
      f.$and = [...(f.$and ?? []), { $or: [{ [field]: { $lt: c.t } }, { [field]: c.t, _id: { $lt: c.i } }] }];
    }
    const rows = await col
      .find(f)
      .sort(sort)
      .limit(limit + 1)
      .toArray();
    const page = rows.slice(0, limit);
    return { items: page.map(map), nextCursor: rows.length > limit ? encodeAt(page[page.length - 1], field) : null };
  }
  const badParam = (path, message) => validation([{ path, message }]);

  /**
   * Checkout's stock primitive (not an endpoint). Call it INSIDE the caller's transaction, with lines
   * [{ productId, variantId|null, quantityMicro (bigint > 0) }]. Each line is a conditional decrement plus one SALE_ISSUE movement
   * that the unique index ties to (referenceType, referenceId, product, variant), so a retried order never deducts twice: a line
   * that already has its movement is skipped. Any line without enough stock throws INSUFFICIENT_STOCK and the whole transaction aborts.
   */
  async function deductSale(session, { lines, referenceType, referenceId, requestId, postedAt }) {
    const out = [];
    for (const line of lines) {
      const variantId = line.variantId ?? null;
      const key = { referenceType, referenceId, productId: line.productId, variantId, movementType: 'SALE_ISSUE' };
      const existing = await movements.findOne(key, { session });
      if (existing) {
        out.push({ ...line, alreadyDeducted: true, movementId: existing._id });
        continue;
      }
      const bal = await balances.findOne({ locationCode: LOCATION_CODE, productId: line.productId, variantId }, { session });
      if (!bal) throw conflict('INSUFFICIENT_STOCK', 'There is not enough stock on hand for this order.');
      const posted = await postMovement(session, {
        productId: line.productId,
        variantId,
        unitCode: bal.unitCode,
        movementType: 'SALE_ISSUE',
        deltaMicro: -num(line.quantityMicro),
        referenceType,
        referenceId,
        postedAt,
        requestId,
      });
      out.push({ ...line, alreadyDeducted: false, movementId: posted._id });
    }
    return out;
  }

  const stockCounts = createStockCounts({ client, db, clock, microToText, stockItem, ensureBalance, postMovement });

  return Object.freeze({
    ...stockCounts,
    deductSale,
    async getLocation() {
      return { status: 200, data: toLocationResource(await locations.findOne({ code: LOCATION_CODE })) };
    },
    putLocation,
    receipt: (a) => receive({ ...a, opening: false }),
    openingBalance: (a) => receive({ ...a, opening: true }),
    createAdjustment,
    approveAdjustment,
    async loadAdjustment(id) {
      const _id = oidOf(id);
      const a = _id ? await adjustments.findOne({ _id }, { projection: { createdBy: 1, status: 1 } }) : null;
      return a ? { createdBy: a.createdBy.id, status: a.status } : null;
    },
    async listBalances({ query = {} }) {
      const filter = {};
      if (query.productId !== undefined) {
        const p = oidOf(query.productId);
        if (!p) throw badParam('productId', 'ID_NOT_VALID');
        filter.productId = p;
      }
      if (query.availability !== undefined) {
        if (query.availability === 'AVAILABLE') filter.onHandMicro = { $gt: L(0) };
        else if (query.availability === 'UNAVAILABLE') filter.onHandMicro = { $lte: L(0) };
        else throw badParam('availability', 'AVAILABILITY_NOT_VALID');
      }
      const limit = parseLimit(query.limit);
      if (query.cursor !== undefined) filter._id = { $gt: decodeCursor(query.cursor).i };
      const rows = await balances
        .find(filter)
        .sort({ _id: 1 })
        .limit(limit + 1)
        .toArray();
      const page = rows.slice(0, limit);
      return {
        items: page.map(toBalanceResource),
        nextCursor:
          rows.length > limit ? Buffer.from(JSON.stringify({ t: 0, i: String(page[page.length - 1]._id) })).toString('base64url') : null,
      };
    },
    async listAdjustments({ query = {} }) {
      const filter = {};
      if (query.status !== undefined) {
        if (!ADJUSTMENT_STATUSES.includes(query.status)) throw badParam('status', 'STATUS_NOT_VALID');
        filter.status = query.status;
      }
      return pageOf(adjustments, filter, { createdAt: -1, _id: -1 }, 'createdAt', toAdjustmentResource, query);
    },
    async listMovements({ query = {} }) {
      const filter = {};
      if (query.productId !== undefined) {
        const p = oidOf(query.productId);
        if (!p) throw badParam('productId', 'ID_NOT_VALID');
        filter.productId = p;
      }
      const when = (name, v) => {
        const d = typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) ? new Date(v) : null;
        if (!d || Number.isNaN(d.getTime())) throw badParam(name, 'DATE_TIME_NOT_VALID');
        return d;
      };
      const range = {};
      if (query.from !== undefined) range.$gte = when('from', query.from);
      if (query.to !== undefined) range.$lt = when('to', query.to);
      if (Object.keys(range).length > 0) filter.postedAt = range;
      return pageOf(movements, filter, { postedAt: -1, _id: -1 }, 'postedAt', toMovementResource, query);
    },
  });
}
