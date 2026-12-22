// Marketing PIN assignments: create and change the list of PIN-code places a Marketing user may work in (Blueprint 5.3.5).
// Only a Super Admin calls this (the authorisation step has already decided). The list is what gives a Marketing user their
// scope: auth-service reads it on every request, so a change takes effect at once, with no re-login.
import { ObjectId } from 'mongodb';
import { ApiError, pinAssignmentRules as rules } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { GEO_NODES } from '../db/geo.js';
import { MARKETING_PIN_ASSIGNMENTS } from '../db/marketing-pin-assignments.js';
import { runInTransaction } from '../db/transaction.js';
import { USERS_COLLECTION } from '../db/users.js';
import { newVersioned, parseIfMatch, updateVersioned } from '../db/version.js';

const HEX24 = /^[0-9a-f]{24}$/i;
const REASON_FIELD = Object.freeze({
  BODY_NOT_VALID: 'body',
  MARKETING_USER_NOT_VALID: 'marketingUserId',
  PIN_LIST_NOT_VALID: 'pinCodeIds',
  PIN_LIST_HAS_DUPLICATES: 'pinCodeIds',
  EFFECTIVE_FROM_NOT_VALID: 'effectiveFrom',
  EFFECTIVE_TO_NOT_VALID: 'effectiveTo',
  EFFECTIVE_TO_NOT_AFTER_FROM: 'effectiveTo',
});
// `message` is always a fixed code, never text the caller sent.
const validation = (errors) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', { meta: { errors } });
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const idOf = (raw) => (typeof raw === 'string' && HEX24.test(raw) ? new ObjectId(raw) : null);

/** The ActionResult the contract returns. Extra fields are allowed there (additionalProperties: true). */
export function toAssignmentResult(doc, { requestId, now }) {
  return {
    id: String(doc._id),
    status: rules.stateOf(doc, now),
    requestId,
    version: doc.version,
    processedAt: doc.updatedAt.toISOString(),
    marketingUserId: String(doc.marketingUserId),
    pinCodeIds: doc.pinCodeIds.map(String),
    effectiveFrom: doc.effectiveFrom.toISOString(),
    effectiveTo: doc.effectiveTo ? doc.effectiveTo.toISOString() : null,
  };
}

const auditView = (d) => ({
  marketingUserId: String(d.marketingUserId),
  pinCodeIds: d.pinCodeIds.map(String),
  effectiveFrom: d.effectiveFrom.toISOString(),
  effectiveTo: d.effectiveTo ? d.effectiveTo.toISOString() : null,
  active: d.active,
  version: d.version,
});

export function createPinAssignmentService({ client, db, clock = () => new Date() }) {
  const assignments = db.collection(MARKETING_PIN_ASSIGNMENTS);
  const users = db.collection(USERS_COLLECTION);
  const nodes = db.collection(GEO_NODES);

  const check = (body, current = null) => {
    const checked = rules.checkAssignment(body, clock(), current);
    if (!checked.ok) throw validation([{ path: REASON_FIELD[checked.reason], message: checked.reason }]);
    return checked.value;
  };

  // The target must be an ACTIVE Marketing user, and every PIN must be an ACTIVE PIN-code place. Sequential reads: one
  // session must not run two operations at once inside a transaction.
  async function checkTargets(v, session) {
    const user = await users.findOne(
      { _id: new ObjectId(v.marketingUserId), principalType: 'MANAGEMENT', managementRole: 'MARKETING' },
      { projection: { accountStatus: 1 }, session },
    );
    if (!user || user.accountStatus !== 'ACTIVE') throw validation([{ path: 'marketingUserId', message: 'MARKETING_USER_NOT_ELIGIBLE' }]);
    const pins = v.pinCodeIds.map((p) => new ObjectId(p));
    const found = await nodes.countDocuments({ _id: { $in: pins }, type: 'PIN_CODE', active: true }, { session });
    if (found !== pins.length) throw validation([{ path: 'pinCodeIds', message: 'PIN_NOT_FOUND_OR_INACTIVE' }]);
    return pins;
  }

  const auditEvent = (action, actor, doc, before, after, { ip, requestId }) => ({
    actorUserId: String(actor.id),
    actorRole: actor.role,
    actorName: actor.fullName,
    action,
    module: 'marketing_pin_assignments',
    targetType: 'marketingPinAssignment',
    targetId: String(doc._id),
    before,
    after,
    ip: ip ?? null,
    requestId,
    reason: null, // the contract has no reason field for this operation (D-0105)
  });

  // Every assignment with the codes it holds, for the Super Admin's screen. One query for the places of the whole page.
  async function list({ query = {} } = {}) {
    const limit = Math.min(Math.max(Number(query.limit) || 25, 1), 100);
    const filter = {};
    if (query.marketingUserId !== undefined) {
      const user = idOf(query.marketingUserId);
      if (!user) throw validation([{ path: 'marketingUserId', message: 'MARKETING_USER_NOT_VALID' }]);
      filter.marketingUserId = user;
    }
    if (query.cursor !== undefined) {
      const after = idOf(query.cursor);
      if (!after) throw validation([{ path: 'cursor', message: 'CURSOR_NOT_VALID' }]);
      filter._id = { $gt: after };
    }
    const rows = await assignments
      .find(filter)
      .sort({ _id: 1 })
      .limit(limit + 1)
      .toArray();
    const docs = rows.slice(0, limit);
    const ids = docs.flatMap((d) => d.pinCodeIds);
    const places = ids.length ? await nodes.find({ _id: { $in: ids } }, { projection: { code: 1, nameEn: 1, active: 1 } }).toArray() : [];
    const byId = new Map(places.map((n) => [String(n._id), n]));
    const now = clock();
    return {
      items: docs.map((d) => ({
        id: String(d._id),
        marketingUserId: String(d.marketingUserId),
        pinCodeIds: d.pinCodeIds.map(String),
        pins: d.pinCodeIds.map((p) => {
          const n = byId.get(String(p));
          return { id: String(p), code: n?.code ?? '', ...(n?.nameEn ? { nameEn: n.nameEn } : {}), active: n?.active === true };
        }),
        effectiveFrom: d.effectiveFrom.toISOString(),
        effectiveTo: d.effectiveTo ? d.effectiveTo.toISOString() : null,
        status: rules.stateOf(d, now),
        version: d.version,
      })),
      nextCursor: rows.length > limit ? String(docs.at(-1)._id) : null,
    };
  }

  return Object.freeze({
    list,
    async create({ body, actor, ip, requestId }) {
      const v = check(body);
      try {
        return await runInTransaction(client, async (session) => {
          const pins = await checkTargets(v, session);
          const doc = newVersioned(
            {
              marketingUserId: new ObjectId(v.marketingUserId),
              pinCodeIds: pins,
              effectiveFrom: v.effectiveFrom,
              effectiveTo: v.effectiveTo,
              assignedBy: new ObjectId(String(actor.id)),
              active: true,
            },
            clock(),
          );
          doc._id = (await assignments.insertOne(doc, { session })).insertedId;
          await appendAuditEvent(db, auditEvent('marketing_pin_assignments.create', actor, doc, null, auditView(doc), { ip, requestId }), {
            session,
            clock,
          });
          return doc;
        });
      } catch (err) {
        if (err?.code === 11000)
          throw new ApiError(
            409,
            'PIN_ASSIGNMENT_EXISTS',
            'Assignment already exists',
            'This Marketing user already has an assignment. Change that one instead.',
          );
        throw err;
      }
    },

    // Same body as create. The Marketing user cannot change (it would hand one person's scope to another in one step); to end
    // access, send an effectiveTo that is not in the future.
    async update({ id, ifMatch, body, actor, ip, requestId }) {
      const oid = idOf(id);
      if (!oid) throw notFound();
      const expected = parseIfMatch(ifMatch);
      return runInTransaction(client, async (session) => {
        const current = await assignments.findOne({ _id: oid }, { session });
        if (!current) throw notFound();
        // A date the request leaves out keeps its stored value (see the rules file).
        const v = check(body, current);
        if (current.version !== expected)
          throw new ApiError(412, 'VERSION_MISMATCH', 'Version mismatch', 'The record changed since you loaded it. Reload and try again.');
        if (String(current.marketingUserId) !== v.marketingUserId)
          throw validation([{ path: 'marketingUserId', message: 'MARKETING_USER_CANNOT_CHANGE' }]);
        const pins = await checkTargets(v, session);
        const same =
          current.pinCodeIds.map(String).join() === pins.map(String).join() &&
          current.effectiveFrom.getTime() === v.effectiveFrom.getTime() &&
          (current.effectiveTo?.getTime() ?? null) === (v.effectiveTo?.getTime() ?? null);
        if (same) return current; // nothing to change: no write, no new version, no audit event
        const updated = await updateVersioned(
          assignments,
          { _id: oid },
          expected,
          { $set: { pinCodeIds: pins, effectiveFrom: v.effectiveFrom, effectiveTo: v.effectiveTo } },
          { session, now: clock },
        );
        await appendAuditEvent(
          db,
          auditEvent('marketing_pin_assignments.update', actor, updated, auditView(current), auditView(updated), { ip, requestId }),
          { session, clock },
        );
        return updated;
      });
    },
  });
}
