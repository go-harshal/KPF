// Data-protection requests (D-0128; PRD 19, Q-07, Q-09). A customer files and follows their own; Super Admin processes ("decides"),
// General Manager and Assistant Manager read (the engine decides who may call). Pending, Rejected and Suspended customers keep access.
//  - Types are the six in the contract. One request of a type may be open at a time (409), so the queue cannot be flooded.
//  - The statutory clock is a SETTING (PRIVACY_REQUEST_DUE_DAYS). No value is assumed: unset, a request has no dueAt, and the queue
//    shows those after the ones with a deadline. Nothing here states a legal period.
//  - Process actions: VERIFY_IDENTITY (RECEIVED to IDENTITY_VERIFICATION: identity has been checked against the registered details),
//    START (to IN_PROGRESS, only after verification), FULFIL and PARTIALLY_FULFIL (from IN_PROGRESS), REJECT (from any open state).
//    PARTIALLY_FULFIL and REJECT need a reason, which the customer can read. A legal hold reason (partial or reject only) sets
//    legalHoldApplied. Every action is version-guarded, idempotent on its key and audited.
//  - FULFIL records that staff did the work. The platform does not export, correct or erase anything by itself (retention schedule
//    and counsel approval are still open), and a customer withdrawing consent here does not change consent records by itself.
import { ObjectId } from 'mongodb';
import { ApiError } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { executeIdempotent, parseIdempotencyKey, requestHash } from '../db/idempotency.js';
import { updateVersioned } from '../db/version.js';
import {
  CLOSED_SORT,
  OPEN_PRIVACY_SORT_YEARS,
  OPEN_PRIVACY_STATUSES,
  PRIVACY_REQUESTS,
  PRIVACY_REQUEST_STATUSES,
  PRIVACY_REQUEST_TYPES,
} from '../db/privacy-requests.js';
import { decodeCursor, encodeCursor } from './onboarding-service.js';
import { parseLimit } from './session-service.js';

const DAY = 24 * 3600 * 1000;
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const validation = (errors) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', { meta: { errors } });
const conflict = (code, detail) => new ApiError(409, code, 'Not allowed', detail);
const oidOf = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);
const iso = (d) => (d ? new Date(d).toISOString() : undefined);
const actorDoc = (a) => ({ id: String(a.id), role: a.role, fullName: a.fullName });
const CODE = /^[A-Z0-9_]{2,40}$/;
// action -> the states it may start from, the state it ends in
const ACTIONS = Object.freeze({
  VERIFY_IDENTITY: { from: ['RECEIVED'], to: 'IDENTITY_VERIFICATION' },
  START: { from: ['IDENTITY_VERIFICATION'], to: 'IN_PROGRESS' },
  FULFIL: { from: ['IN_PROGRESS'], to: 'FULFILLED' },
  PARTIALLY_FULFIL: { from: ['IN_PROGRESS'], to: 'PARTIALLY_FULFILLED' },
  REJECT: { from: ['RECEIVED', 'IDENTITY_VERIFICATION', 'IN_PROGRESS'], to: 'REJECTED' },
});

export function toPrivacyRequestResource(r, { admin = false } = {}) {
  return {
    id: String(r._id),
    requestType: r.requestType,
    status: r.status,
    receivedAt: iso(r.receivedAt),
    ...(r.dueAt ? { dueAt: iso(r.dueAt) } : {}),
    ...(r.completedAt ? { completedAt: iso(r.completedAt) } : {}),
    ...(r.outcomeSummary ? { outcomeSummary: r.outcomeSummary } : {}),
    ...(r.reason ? { reason: r.reason } : {}),
    legalHoldApplied: r.legalHoldApplied,
    ...(admin ? { customerId: String(r.customerUserId) } : {}),
    version: r.version,
  };
}

export function createPrivacyRequestService({ client, db, config, clock = () => new Date() }) {
  const col = db.collection(PRIVACY_REQUESTS);
  const dueDays = config.privacyRequestDueDays ?? null;

  const audit = (action, r, before, after, actor, { ip, requestId }, session, reason = null) =>
    appendAuditEvent(
      db,
      {
        actorUserId: String(actor.id),
        actorRole: actor.role,
        actorName: actor.fullName,
        action,
        module: 'privacyRequests',
        targetType: 'privacyRequest',
        targetId: String(r._id),
        before,
        after,
        ip: ip ?? null,
        requestId,
        reason,
      },
      { session, clock },
    );
  const light = (r) => ({ requestType: r.requestType, status: r.status, legalHoldApplied: r.legalHoldApplied, version: r.version });

  async function page(filter, query, sort, admin) {
    const limit = parseLimit(query.limit);
    const f = { ...filter };
    if (query.cursor !== undefined) {
      const c = decodeCursor(query.cursor);
      f.$and = [
        {
          $or:
            sort === 'due'
              ? [{ sortDueAt: { $gt: c.t } }, { sortDueAt: c.t, _id: { $gt: c.i } }]
              : [{ receivedAt: { $lt: c.t } }, { receivedAt: c.t, _id: { $lt: c.i } }],
        },
      ];
    }
    const rows = await col
      .find(f)
      .sort(sort === 'due' ? { sortDueAt: 1, _id: 1 } : { receivedAt: -1, _id: -1 })
      .limit(limit + 1)
      .toArray();
    const more = rows.length > limit;
    const shown = more ? rows.slice(0, limit) : rows;
    const last = shown[shown.length - 1];
    const cursorDoc = last && { createdAt: sort === 'due' ? last.sortDueAt : last.receivedAt, _id: last._id };
    return { items: shown.map((r) => toPrivacyRequestResource(r, { admin })), nextCursor: more ? encodeCursor(cursorDoc) : null };
  }

  return Object.freeze({
    async ownerOf(id) {
      const _id = oidOf(id);
      const row = _id ? await col.findOne({ _id }, { projection: { customerUserId: 1 } }) : null;
      return row ? { ownerId: String(row.customerUserId) } : null;
    },
    // For the engine's approval check on process: who "created" it (the customer) and where it stands.
    async loadForDecision(id) {
      const _id = oidOf(id);
      const row = _id ? await col.findOne({ _id }, { projection: { customerUserId: 1, status: 1 } }) : null;
      return row ? { id: String(row._id), createdBy: String(row.customerUserId), status: row.status } : null;
    },

    async create({ user, body, idempotencyKey, ip, requestId }) {
      const idem = parseIdempotencyKey(idempotencyKey);
      if (!PRIVACY_REQUEST_TYPES.includes(body.requestType)) throw validation([{ path: 'requestType', message: 'NOT_A_REQUEST_TYPE' }]);
      const codes = body.consentPurposeCodes;
      if (codes !== undefined) {
        if (body.requestType !== 'CONSENT_WITHDRAWAL')
          throw validation([{ path: 'consentPurposeCodes', message: 'ONLY_FOR_CONSENT_WITHDRAWAL' }]);
        if (codes.length < 1 || codes.length > 10 || new Set(codes).size !== codes.length || codes.some((c) => !CODE.test(c)))
          throw validation([{ path: 'consentPurposeCodes', message: 'ONE_TO_TEN_DISTINCT_UPPERCASE_CODES' }]);
      }
      const details = typeof body.details === 'string' ? body.details.trim() : null;
      const result = await executeIdempotent(
        { client, db },
        {
          scope: `post_customers_me_privacy_requests:${user._id}`,
          key: idem,
          requestHash: requestHash({ operationId: 'post_customers_me_privacy_requests', body }),
        },
        async (session) => {
          const open = await col.countDocuments(
            { customerUserId: user._id, requestType: body.requestType, status: { $in: OPEN_PRIVACY_STATUSES } },
            { session, limit: 1 },
          );
          if (open > 0)
            throw conflict(
              'PRIVACY_REQUEST_ALREADY_OPEN',
              'You already have an open request of this kind. Wait for its outcome before sending another.',
            );
          const at = clock();
          const dueAt = dueDays ? new Date(at.getTime() + dueDays * DAY) : null;
          const doc = {
            customerUserId: user._id,
            requestType: body.requestType,
            details: details || null,
            ...(codes ? { consentPurposeCodes: codes } : {}),
            status: 'RECEIVED',
            receivedAt: at,
            dueAt,
            sortDueAt: dueAt ?? new Date(at.getTime() + OPEN_PRIVACY_SORT_YEARS * 365 * DAY),
            identityVerifiedAt: null,
            identityVerifiedBy: null,
            startedAt: null,
            completedAt: null,
            completedBy: null,
            outcomeSummary: null,
            reason: null,
            legalHoldApplied: false,
            legalHoldReason: null,
            version: 1,
            createdAt: at,
            updatedAt: at,
          };
          const { insertedId } = await col.insertOne(doc, { session });
          await audit(
            'PRIVACY_REQUEST_FILED',
            { _id: insertedId },
            null,
            { requestType: doc.requestType, status: 'RECEIVED' },
            { id: user._id, role: 'CUSTOMER', fullName: user.fullName ?? 'Customer' },
            { ip, requestId },
            session,
          );
          return { status: 201, body: toPrivacyRequestResource({ _id: insertedId, ...doc }) };
        },
        { clock },
      );
      return { status: result.status, data: result.body };
    },

    listMine: ({ user, query = {} }) => page({ customerUserId: user._id }, query, 'newest', false),
    async getMine({ user, id }) {
      const _id = oidOf(id);
      const r = _id ? await col.findOne({ _id, customerUserId: user._id }) : null;
      if (!r) throw notFound();
      return { status: 200, data: toPrivacyRequestResource(r) };
    },

    listAll({ query = {} }) {
      const filter = {};
      if (query.status !== undefined) {
        if (!PRIVACY_REQUEST_STATUSES.includes(query.status)) throw validation([{ path: 'status', message: 'NOT_A_STATUS' }]);
        filter.status = query.status;
      }
      return page(filter, query, 'due', true);
    },
    async getOne({ id }) {
      const _id = oidOf(id);
      const r = _id ? await col.findOne({ _id }) : null;
      if (!r) throw notFound();
      return { status: 200, data: toPrivacyRequestResource(r, { admin: true }) };
    },

    async process({ id, body, actor, idempotencyKey, ip, requestId }) {
      const idem = parseIdempotencyKey(idempotencyKey);
      const rule = ACTIONS[body.action];
      if (!rule) throw validation([{ path: 'action', message: 'NOT_AN_ACTION' }]);
      if (['REJECT', 'PARTIALLY_FULFIL'].includes(body.action) && !body.reason)
        throw validation([{ path: 'reason', message: 'REQUIRED_FOR_THIS_ACTION' }]);
      if (body.legalHoldReason !== undefined && !['REJECT', 'PARTIALLY_FULFIL'].includes(body.action))
        throw validation([{ path: 'legalHoldReason', message: 'ONLY_FOR_REJECT_OR_PARTIALLY_FULFIL' }]);
      if (body.outcomeSummary !== undefined && !['FULFIL', 'PARTIALLY_FULFIL', 'REJECT'].includes(body.action))
        throw validation([{ path: 'outcomeSummary', message: 'ONLY_WHEN_FINISHING' }]);
      const _id = oidOf(id);
      if (!_id) throw notFound();
      const result = await executeIdempotent(
        { client, db },
        {
          scope: `post_admin_privacy_requests_id_process:${actor.id}:${id}`,
          key: idem,
          requestHash: requestHash({ operationId: 'post_admin_privacy_requests_id_process', id, body }),
        },
        async (session) => {
          const r = await col.findOne({ _id }, { session });
          if (!r) throw notFound();
          if (r.version !== body.expectedVersion)
            throw new ApiError(
              412,
              'VERSION_MISMATCH',
              'Record changed',
              'This request was changed by someone else. Reload and try again.',
            );
          if (!rule.from.includes(r.status)) {
            if (body.action === 'START' && r.status === 'RECEIVED')
              throw conflict('IDENTITY_NOT_VERIFIED', "Verify the person's identity before starting.");
            throw conflict('PRIVACY_REQUEST_STATE', `This request is ${r.status} and cannot take the action ${body.action}.`);
          }
          const at = clock();
          const set = { status: rule.to };
          if (body.action === 'VERIFY_IDENTITY') Object.assign(set, { identityVerifiedAt: at, identityVerifiedBy: actorDoc(actor) });
          if (body.action === 'START') set.startedAt = at;
          if (['FULFIL', 'PARTIALLY_FULFIL', 'REJECT'].includes(body.action)) {
            Object.assign(set, { completedAt: at, completedBy: actorDoc(actor), dueAt: r.dueAt ?? null, sortDueAt: CLOSED_SORT });
            if (body.outcomeSummary !== undefined) set.outcomeSummary = body.outcomeSummary;
            if (body.reason) set.reason = body.reason;
            if (body.legalHoldReason) Object.assign(set, { legalHoldApplied: true, legalHoldReason: body.legalHoldReason });
          }
          const next = await updateVersioned(col, { _id }, body.expectedVersion, { $set: set }, { session, now: () => at });
          await audit(`PRIVACY_REQUEST_${body.action}`, r, light(r), light(next), actor, { ip, requestId }, session, body.reason ?? null);
          return { status: 200, body: toPrivacyRequestResource(next, { admin: true }) };
        },
        { clock },
      );
      return { status: result.status, data: result.body };
    },
  });
}
