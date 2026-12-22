// Coupons: list, create, edit, publish, personal assignment, assignments list and revoke (D-0121; PRD 15, Q-15).
//  - A coupon is a DRAFT until published; publishing is blocked, every reason listed, unless PRD 15.2 is satisfied (dates, total cap,
//    per-customer cap, maximum discount, a supported discount type and an explicit target). No default of any kind is supplied.
//  - A published coupon may change only its end date. There is no pause, archive or delete operation in the contract (recorded gap).
//  - Assignment is personal (named customers). Marketing may assign one own customer at a time, and only offers made by Super Admin or
//    General Manager. Revoking is Super Admin or General Manager.
//  - NOT built: using a coupon on a cart, quote or order, the customer offer lists and code validation.
import { ObjectId } from 'mongodb';
import { ApiError } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { COUPON_ASSIGNMENTS, COUPONS } from '../db/coupons.js';
import { CUSTOMER_PROFILES } from '../db/customers.js';
import { executeIdempotent, parseIdempotencyKey, requestHash } from '../db/idempotency.js';
import { runInTransaction } from '../db/transaction.js';
import { updateVersioned } from '../db/version.js';
import { checkCouponFields, publishBlockers, statusOf } from './coupon-rules.js';
import { decodeCursor, encodeCursor } from './onboarding-service.js';
import { parseLimit } from './session-service.js';

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const validation = (errors) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', { meta: { errors } });
const conflict = (code, detail, errors) => new ApiError(409, code, 'Not allowed', detail, errors ? { meta: { errors } } : undefined);
const oidOf = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);
const iso = (d) => (d ? new Date(d).toISOString() : undefined);
const actorDoc = (a) => ({ id: String(a.id), role: a.role, fullName: a.fullName });
const actorRes = (a) => (a ? { id: String(a.id), displayName: a.fullName, ...(a.role ? { role: a.role } : {}) } : undefined);

export function toCouponResource(c, now) {
  const t = c.targeting ?? {};
  return {
    id: String(c._id),
    name: c.name,
    ...(c.code ? { code: c.code } : {}),
    discountType: c.discountType,
    ...(c.discountValue !== null && c.discountValue !== undefined ? { discountValue: Number(c.discountValue) } : {}),
    targeting: {
      customerTypes: t.customerTypes ?? [],
      customerIds: (t.customerIds ?? []).map(String),
      pinCodeIds: (t.pinCodeIds ?? []).map(String),
      districtIds: (t.districtIds ?? []).map(String),
      newUsersOnly: t.newUsersOnly === true,
    },
    ...(c.validFrom ? { validFrom: iso(c.validFrom) } : {}),
    ...(c.validUntil ? { validUntil: iso(c.validUntil) } : {}),
    status: statusOf(c, now),
    ...(c.usageLimit ? { usageLimit: Number(c.usageLimit) } : {}),
    ...(c.perCustomerLimit ? { perCustomerLimit: Number(c.perCustomerLimit) } : {}),
    ...(c.maxDiscountPaise ? { maxDiscountPaise: Number(c.maxDiscountPaise) } : {}),
    productIds: (c.productIds ?? []).map(String),
    categoryIds: (c.categoryIds ?? []).map(String),
    ...(c.requiredProductIds?.length ? { requiredProductIds: c.requiredProductIds.map(String) } : {}),
    ...(c.freeQuantity ? { freeQuantity: Number(c.freeQuantity) } : {}),
    ...(c.stackingPolicy ? { stackingPolicy: c.stackingPolicy } : {}),
    redeemedCount: Number(c.redeemedCount ?? 0),
    createdByRole: c.createdByRole,
    version: c.version,
  };
}

export const toAssignmentResource = (a) => ({
  id: String(a._id),
  couponId: String(a.couponId),
  customerId: String(a.customerUserId),
  assignedBy: actorRes(a.assignedBy),
  assignedAt: iso(a.assignedAt),
  status: a.status,
  ...(a.revokedAt ? { revokedAt: iso(a.revokedAt) } : {}),
  ...(a.revokedBy ? { revokedBy: actorRes(a.revokedBy) } : {}),
  ...(a.revokeReason ? { revokeReason: a.revokeReason } : {}),
});

// Everything a published coupon locks, in one comparable string.
const norm = (c) =>
  JSON.stringify([
    c.name,
    c.code ?? null,
    c.discountType,
    c.discountValue ?? null,
    [
      c.targeting?.customerTypes ?? [],
      (c.targeting?.customerIds ?? []).map(String),
      (c.targeting?.pinCodeIds ?? []).map(String),
      (c.targeting?.districtIds ?? []).map(String),
      c.targeting?.newUsersOnly === true,
    ],
    (c.productIds ?? []).map(String),
    (c.categoryIds ?? []).map(String),
    (c.requiredProductIds ?? []).map(String),
    c.freeQuantity ?? null,
    c.validFrom ? new Date(c.validFrom).getTime() : null,
    c.usageLimit ?? null,
    c.perCustomerLimit ?? null,
    c.maxDiscountPaise ?? null,
    c.stackingPolicy ?? null,
  ]);

export function createCouponService({ client, db, clock = () => new Date() }) {
  const coupons = db.collection(COUPONS);
  const assignments = db.collection(COUPON_ASSIGNMENTS);
  const profiles = db.collection(CUSTOMER_PROFILES);
  const users = db.collection('users');

  const audit = (action, target, type, before, after, actor, { ip, requestId }, session, reason = null) =>
    appendAuditEvent(
      db,
      {
        actorUserId: String(actor.id),
        actorRole: actor.role,
        actorName: actor.fullName,
        action,
        module: 'coupons',
        targetType: type,
        targetId: String(target._id),
        before,
        after,
        ip: ip ?? null,
        requestId,
        reason,
      },
      { session, clock },
    );
  const light = (c) => ({ status: c.status, version: c.version, discountType: c.discountType, discountValue: c.discountValue ?? null });
  const same = (body, expected) => {
    if (body.expectedVersion !== undefined && body.expectedVersion !== expected)
      throw validation([{ path: 'expectedVersion', message: 'DIFFERS_FROM_IF_MATCH' }]);
  };
  const dupCode = (err) => {
    if (err?.code === 11000 && /uniq_code/.test(String(err.message)))
      throw conflict('COUPON_CODE_TAKEN', 'This coupon code is already used.');
    throw err;
  };
  // Marketing may read only offers made by Super Admin or General Manager (Q-15): the engine hands back a field filter.
  function scopeQuery(scope) {
    if (scope === null || scope === undefined) return {};
    const fs = (Array.isArray(scope) ? scope : [scope]).flatMap((g) => (Array.isArray(g) ? g : [g]));
    for (const f of fs) if (f?.kind !== 'field' || f.field !== 'createdByRole') throw new TypeError('unexpected coupon scope filter');
    return fs.length ? { createdByRole: { $in: [...new Set(fs.flatMap((f) => f.in))] } } : {};
  }
  async function customerScope(scope) {
    if (scope === null || scope === undefined) return null;
    const fs = (Array.isArray(scope) ? scope : [[scope]]).flatMap((g) => (Array.isArray(g) ? g : [g]));
    for (const f of fs) if (f?.kind !== 'marketingScope') throw new TypeError('unexpected assignment scope filter');
    if (fs.length === 0) return null;
    const owner = oidOf(String(fs[0].onboardedBy));
    const pins = (fs[0].pins ?? []).map((p) => oidOf(String(p))).filter(Boolean);
    if (!owner || pins.length === 0) return [];
    const rows = await profiles
      .find({ createdByMarketingUserId: owner, primaryPinCodeId: { $in: pins } }, { projection: { userId: 1 } })
      .toArray();
    return rows.map((r) => r.userId);
  }

  return Object.freeze({
    async ownerOf(id) {
      const _id = oidOf(id);
      const c = _id ? await coupons.findOne({ _id }, { projection: { createdByRole: 1 } }) : null;
      return c ? { id: String(c._id), createdByRole: c.createdByRole } : null;
    },

    async list({ query, scope = null }) {
      const limit = parseLimit(query.limit);
      const now = clock();
      const f = scopeQuery(scope);
      if (query.type !== undefined) {
        if (typeof query.type !== 'string') throw validation([{ path: 'type', message: 'TYPE_NOT_VALID' }]);
        f.discountType = query.type;
      }
      if (query.status !== undefined) {
        if (!['DRAFT', 'PUBLISHED', 'PAUSED', 'EXPIRED', 'ARCHIVED'].includes(query.status))
          throw validation([{ path: 'status', message: 'STATUS_NOT_VALID' }]);
        if (query.status === 'EXPIRED') Object.assign(f, { status: 'PUBLISHED', validUntil: { $lte: now } });
        else if (query.status === 'PUBLISHED') Object.assign(f, { status: 'PUBLISHED', validUntil: { $gt: now } });
        else f.status = query.status;
      }
      if (query.cursor !== undefined) {
        const c = decodeCursor(query.cursor);
        f.$and = [{ $or: [{ createdAt: { $lt: c.t } }, { createdAt: c.t, _id: { $lt: c.i } }] }];
      }
      const rows = await coupons
        .find(f)
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit + 1)
        .toArray();
      const page = rows.slice(0, limit);
      return {
        items: page.map((c) => toCouponResource(c, now)),
        nextCursor: rows.length > limit ? encodeCursor(page[page.length - 1]) : null,
      };
    },

    async create({ body, actor, ip, requestId }) {
      const checked = checkCouponFields(body);
      if (!checked.ok) throw validation([{ path: checked.field, message: checked.reason }]);
      for (const f of ['name', 'discountType', 'targeting'])
        if (checked.value[f] === undefined) throw validation([{ path: f, message: 'REQUIRED' }]);
      const at = clock();
      const doc = {
        code: null,
        discountValue: null,
        validFrom: null,
        validUntil: null,
        usageLimit: null,
        perCustomerLimit: null,
        maxDiscountPaise: null,
        stackingPolicy: null,
        productIds: [],
        categoryIds: [],
        requiredProductIds: [],
        freeQuantity: null,
        ...checked.value,
        status: 'DRAFT',
        redeemedCount: 0,
        createdBy: actorDoc(actor),
        createdByRole: actor.role,
        publishedAt: null,
        version: 1,
        createdAt: at,
        updatedAt: at,
      };
      try {
        await runInTransaction(client, async (session) => {
          const { insertedId } = await coupons.insertOne(doc, { session });
          doc._id = insertedId;
          await audit('COUPON_CREATED', doc, 'coupon', null, light(doc), actor, { ip, requestId }, session);
        });
      } catch (err) {
        dupCode(err);
      }
      return { status: 201, data: toCouponResource(doc, at), version: 1 };
    },

    async update({ id, body, expected, actor, ip, requestId }) {
      same(body, expected);
      const _id = oidOf(id);
      if (!_id) throw notFound();
      const { expectedVersion: _ignored, ...fields } = body;
      void _ignored;
      const checked = checkCouponFields(fields);
      if (!checked.ok) throw validation([{ path: checked.field, message: checked.reason }]);
      if (Object.keys(checked.value).length === 0) throw validation([{ path: 'body', message: 'NOTHING_TO_CHANGE' }]);
      let done;
      try {
        done = await runInTransaction(client, async (session) => {
          const c = await coupons.findOne({ _id }, { session });
          if (!c) throw notFound();
          if (c.version !== expected)
            throw new ApiError(412, 'VERSION_MISMATCH', 'Record changed', 'This coupon was changed by someone else. Reload and try again.');
          if (c.status === 'ARCHIVED') throw conflict('COUPON_NOT_EDITABLE', 'An archived coupon cannot be changed.');
          if (c.status !== 'DRAFT') {
            // The contract's PATCH carries the whole coupon, so a published one is accepted only when everything except the end date
            // is exactly what is stored.
            if (norm({ ...c, ...checked.value, validUntil: c.validUntil }) !== norm(c))
              throw conflict(
                'COUPON_FIELDS_LOCKED',
                'A published coupon can only have its end date changed. Create a new coupon for other changes.',
              );
            if (!checked.value.validUntil) throw validation([{ path: 'validUntil', message: 'REQUIRED' }]);
            if (c.validFrom && checked.value.validUntil <= c.validFrom)
              throw validation([{ path: 'validUntil', message: 'END_BEFORE_START' }]);
          }
          const at = clock();
          const next = await updateVersioned(
            coupons,
            { _id },
            expected,
            { $set: c.status === 'DRAFT' ? checked.value : { validUntil: checked.value.validUntil } },
            { session, now: () => at },
          );
          await audit('COUPON_UPDATED', c, 'coupon', light(c), light(next), actor, { ip, requestId }, session);
          return next;
        });
      } catch (err) {
        dupCode(err);
      }
      return { status: 200, data: toCouponResource(done, clock()), version: done.version };
    },

    async publish({ id, body, expected, actor, ip, requestId }) {
      same(body, expected);
      if (body.publishAt !== undefined) throw validation([{ path: 'publishAt', message: 'USE_VALID_FROM' }]);
      if (body.publishNow !== undefined && body.publishNow !== true) throw validation([{ path: 'publishNow', message: 'MUST_BE_TRUE' }]);
      const _id = oidOf(id);
      if (!_id) throw notFound();
      const done = await runInTransaction(client, async (session) => {
        const c = await coupons.findOne({ _id }, { session });
        if (!c) throw notFound();
        if (c.version !== expected)
          throw new ApiError(412, 'VERSION_MISMATCH', 'Record changed', 'This coupon was changed by someone else. Reload and try again.');
        if (c.status !== 'DRAFT') throw conflict('COUPON_NOT_DRAFT', 'Only a draft coupon can be published.');
        const at = clock();
        const blockers = publishBlockers(c, at);
        if (blockers.length)
          throw conflict('COUPON_NOT_READY', 'The coupon is not complete. Fix the listed items and try again.', blockers);
        const next = await updateVersioned(
          coupons,
          { _id },
          expected,
          { $set: { status: 'PUBLISHED', publishedAt: at } },
          { session, now: () => at },
        );
        await audit('COUPON_PUBLISHED', c, 'coupon', light(c), light(next), actor, { ip, requestId }, session, body.reason ?? null);
        return next;
      });
      return { status: 200, data: toCouponResource(done, clock()), version: done.version };
    },

    async assign({ id, body, actor, idempotencyKey, ip, requestId }) {
      const idem = parseIdempotencyKey(idempotencyKey);
      const _id = oidOf(id);
      if (!_id) throw notFound();
      if (body.couponId !== id) throw validation([{ path: 'couponId', message: 'DIFFERS_FROM_PATH' }]);
      if (body.customerTypes !== undefined || body.pinCodeIds !== undefined)
        throw validation([
          { path: body.customerTypes !== undefined ? 'customerTypes' : 'pinCodeIds', message: 'ASSIGN_BY_GROUP_NOT_SUPPORTED' },
        ]);
      if (!Array.isArray(body.customerIds) || body.customerIds.length < 1 || body.customerIds.length > 200)
        throw validation([{ path: 'customerIds', message: 'LIST_NOT_VALID' }]);
      const customerIds = [];
      for (const [n, v] of body.customerIds.entries()) {
        const o = oidOf(v);
        if (!o || customerIds.some((x) => x.equals(o))) throw validation([{ path: `customerIds[${n}]`, message: 'ID_NOT_VALID' }]);
        customerIds.push(o);
      }
      const result = await executeIdempotent(
        { client, db },
        {
          scope: `post_admin_coupons_id_assign:${actor.id}:${id}`,
          key: idem,
          requestHash: requestHash({ operationId: 'post_admin_coupons_id_assign', id, body }),
        },
        async (session) => {
          const c = await coupons.findOne({ _id }, { session });
          if (!c) throw notFound();
          const at = clock();
          if (statusOf(c, at) !== 'PUBLISHED')
            throw conflict('COUPON_NOT_ASSIGNABLE', 'Only a published coupon that has not ended can be assigned.');
          // Each customer must be an approved, active customer; the ones that are not are listed.
          const okIds = new Set();
          const approved = await profiles
            .find({ userId: { $in: customerIds }, 'approval.status': 'APPROVED' }, { projection: { userId: 1 }, session })
            .toArray();
          const active = await users
            .find(
              { _id: { $in: approved.map((p) => p.userId) }, principalType: 'CUSTOMER', accountStatus: 'ACTIVE' },
              { projection: { _id: 1 }, session },
            )
            .toArray();
          for (const u of active) okIds.add(String(u._id));
          const missing = customerIds.flatMap((cid, n) =>
            okIds.has(String(cid)) ? [] : [{ path: `customerIds[${n}]`, message: 'CUSTOMER_NOT_ACTIVE' }],
          );
          if (missing.length) throw validation(missing);
          let created = 0;
          for (const cid of customerIds) {
            const exists = await assignments.findOne({ couponId: _id, customerUserId: cid, status: 'ACTIVE' }, { session });
            if (exists) continue;
            const doc = {
              couponId: _id,
              customerUserId: cid,
              status: 'ACTIVE',
              assignedBy: actorDoc(actor),
              assignedAt: at,
              revokedAt: null,
              revokedBy: null,
              revokeReason: null,
              version: 1,
              updatedAt: at,
            };
            const { insertedId } = await assignments.insertOne(doc, { session });
            created += 1;
            await audit(
              'COUPON_ASSIGNED',
              { _id: insertedId },
              'couponAssignment',
              null,
              { couponId: String(_id), customerId: String(cid) },
              actor,
              { ip, requestId },
              session,
            );
          }
          return { status: 200, body: { ...toCouponResource(c, at), assignedNow: created } };
        },
        { clock },
      );
      const { assignedNow, ...resource } = result.body;
      void assignedNow;
      return { status: result.status, data: resource, version: resource.version };
    },

    async listAssignments({ id, query, scope = null }) {
      const _id = oidOf(id);
      if (!_id) throw notFound();
      if (!(await coupons.findOne({ _id }, { projection: { _id: 1 } }))) throw notFound();
      const limit = parseLimit(query.limit);
      const f = { couponId: _id };
      const mine = await customerScope(scope);
      if (mine !== null) f.customerUserId = { $in: mine };
      if (query.cursor !== undefined) {
        const c = decodeCursor(query.cursor);
        f.$and = [{ $or: [{ assignedAt: { $lt: c.t } }, { assignedAt: c.t, _id: { $lt: c.i } }] }];
      }
      const rows = await assignments
        .find(f)
        .sort({ assignedAt: -1, _id: -1 })
        .limit(limit + 1)
        .toArray();
      const page = rows.slice(0, limit);
      const last = page[page.length - 1];
      return {
        items: page.map(toAssignmentResource),
        nextCursor:
          rows.length > limit
            ? Buffer.from(JSON.stringify({ t: last.assignedAt.getTime(), i: String(last._id) })).toString('base64url')
            : null,
      };
    },

    async revoke({ id, assignmentId, body, actor, idempotencyKey, ip, requestId }) {
      const idem = parseIdempotencyKey(idempotencyKey);
      const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
      if (reason.length < 3 || reason.length > 500) throw validation([{ path: 'reason', message: 'REASON_LENGTH' }]);
      const _id = oidOf(id);
      const aid = oidOf(assignmentId);
      if (!_id || !aid) throw notFound();
      const result = await executeIdempotent(
        { client, db },
        {
          scope: `revoke:${actor.id}:${assignmentId}`,
          key: idem,
          requestHash: requestHash({ operationId: 'revoke', id, assignmentId, body }),
        },
        async (session) => {
          const a = await assignments.findOne({ _id: aid, couponId: _id }, { session });
          if (!a) throw notFound();
          if (a.status !== 'ACTIVE') throw conflict('ASSIGNMENT_NOT_ACTIVE', 'Only an active assignment can be revoked.');
          const at = clock();
          const done = await assignments.findOneAndUpdate(
            { _id: aid, status: 'ACTIVE' },
            {
              $set: { status: 'REVOKED', revokedAt: at, revokedBy: actorDoc(actor), revokeReason: reason, updatedAt: at },
              $inc: { version: 1 },
            },
            { session, returnDocument: 'after' },
          );
          if (!done) throw conflict('ASSIGNMENT_NOT_ACTIVE', 'Only an active assignment can be revoked.');
          await audit(
            'COUPON_ASSIGNMENT_REVOKED',
            a,
            'couponAssignment',
            { status: 'ACTIVE' },
            { status: 'REVOKED' },
            actor,
            { ip, requestId },
            session,
            reason,
          );
          return { status: 200, body: toAssignmentResource(done) };
        },
        { clock },
      );
      return { status: result.status, data: result.body };
    },
  });
}
