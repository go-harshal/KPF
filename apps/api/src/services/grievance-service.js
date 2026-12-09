// Statutory grievances (D-0127; PRD 19, Q-07, Q-09). A customer files a complaint and follows it; Super Admin and General Manager
// acknowledge, escalate and resolve it, Assistant Manager reads (the engine decides who may call).
//  - The customer sees only their own. Pending, Rejected and Suspended customers keep this access (the engine's `rights` gate).
//  - A new grievance is OPEN with an acknowledgement due ackHours after it was filed; acknowledging it records the time, queues the
//    complaint copy by email and moves the due date to the redress deadline (resolveDays after filing); resolving closes it. The
//    resource's single `dueAt` is therefore the next deadline not yet met, and a closed grievance has none.
//  - A grievance cannot be resolved before it is acknowledged. Escalation raises the level by one (1 to 3) with a reason, while the
//    grievance is not resolved. Every action is version-guarded (expectedVersion, 412) and audited.
//  - The deadlines are settings (counsel confirms the values); nothing here promises a legal outcome. Disputed goods and consumer
//    remedies are decided by the manual process the business approves, recorded as the resolution text.
import { ObjectId } from 'mongodb';
import { ApiError } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { executeIdempotent, parseIdempotencyKey, requestHash } from '../db/idempotency.js';
import { updateVersioned } from '../db/version.js';
import { runInTransaction } from '../db/transaction.js';
import { COUNTERS, ORDERS } from '../db/orders.js';
import { GRIEVANCES, GRIEVANCE_NUMBER_PREFIX, MAX_ESCALATION_LEVEL, NEVER_DUE } from '../db/grievances.js';
import { decodeCursor, encodeCursor } from './onboarding-service.js';
import { parseLimit } from './session-service.js';

export const MAX_OPEN_PER_CUSTOMER = 10;
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const validation = (errors) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', { meta: { errors } });
const conflict = (code, detail) => new ApiError(409, code, 'Not allowed', detail);
const oidOf = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);
const iso = (d) => (d ? new Date(d).toISOString() : undefined);
const actorDoc = (a) => ({ id: String(a.id), role: a.role, fullName: a.fullName });

export function toGrievanceResource(g) {
  return {
    id: String(g._id),
    referenceNumber: g.referenceNumber,
    title: g.title,
    description: g.description,
    category: g.category,
    priority: g.priority,
    ...(g.orderId ? { orderId: String(g.orderId) } : {}),
    status: g.status,
    ...(g.acknowledgedAt ? { acknowledgedAt: iso(g.acknowledgedAt) } : {}),
    ...(g.dueAt ? { dueAt: iso(g.dueAt) } : {}),
    ...(g.resolvedAt ? { resolvedAt: iso(g.resolvedAt) } : {}),
    ...(g.resolution ? { resolution: g.resolution } : {}),
    createdAt: iso(g.createdAt),
    ...(g.complaintCopyIssuedAt ? { complaintCopyIssuedAt: iso(g.complaintCopyIssuedAt) } : {}),
    escalationLevel: g.escalationLevel,
    version: g.version,
  };
}

export function createGrievanceService({ client, db, config, outbox, clock = () => new Date() }) {
  const col = db.collection(GRIEVANCES);
  const counters = db.collection(COUNTERS);
  const orders = db.collection(ORDERS);
  const users = db.collection('users');
  const { ackHours, resolveDays } = config.grievance;

  const audit = (action, g, before, after, actor, { ip, requestId }, session, reason = null) =>
    appendAuditEvent(
      db,
      {
        actorUserId: String(actor.id),
        actorRole: actor.role,
        actorName: actor.fullName,
        action,
        module: 'grievances',
        targetType: 'grievance',
        targetId: String(g._id),
        before,
        after,
        ip: ip ?? null,
        requestId,
        reason,
      },
      { session, clock },
    );
  const light = (g) => ({ status: g.status, escalationLevel: g.escalationLevel, version: g.version });

  async function page(filter, query, sort) {
    const limit = parseLimit(query.limit);
    const f = { ...filter };
    if (query.cursor !== undefined) {
      const c = decodeCursor(query.cursor);
      f.$and = [
        {
          $or:
            sort === 'due'
              ? [{ sortDueAt: { $gt: c.t } }, { sortDueAt: c.t, _id: { $gt: c.i } }]
              : [{ createdAt: { $lt: c.t } }, { createdAt: c.t, _id: { $lt: c.i } }],
        },
      ];
    }
    const rows = await col
      .find(f)
      .sort(sort === 'due' ? { sortDueAt: 1, _id: 1 } : { createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .toArray();
    const more = rows.length > limit;
    const shown = more ? rows.slice(0, limit) : rows;
    const last = shown[shown.length - 1];
    const cursorDoc = last && (sort === 'due' ? { createdAt: last.sortDueAt, _id: last._id } : last);
    return { items: shown.map(toGrievanceResource), nextCursor: more ? encodeCursor(cursorDoc) : null };
  }

  // Version-guarded transition inside one transaction, audited. `change` gets the stored record and returns the update to apply.
  async function transition({ id, expectedVersion, actor, ip, requestId, action, reason = null, change }) {
    const _id = oidOf(id);
    if (!_id) throw notFound();
    return runInTransaction(client, async (session) => {
      const g = await col.findOne({ _id }, { session });
      if (!g) throw notFound();
      if (g.version !== expectedVersion)
        throw new ApiError(412, 'VERSION_MISMATCH', 'Record changed', 'This grievance was changed by someone else. Reload and try again.');
      const at = clock();
      const update = change(g, at);
      const next = await updateVersioned(col, { _id }, expectedVersion, update, { session, now: () => at });
      await audit(action, g, light(g), light(next), actor, { ip, requestId }, session, reason);
      return { before: g, next };
    });
  }

  return Object.freeze({
    async ownerOf(id) {
      const _id = oidOf(id);
      const row = _id ? await col.findOne({ _id }, { projection: { customerUserId: 1 } }) : null;
      return row ? { ownerId: String(row.customerUserId) } : null;
    },

    async create({ user, body, idempotencyKey, ip, requestId }) {
      const idem = parseIdempotencyKey(idempotencyKey);
      for (const f of ['customerId', 'pinCodeId']) if (body[f] !== undefined) throw validation([{ path: f, message: 'NOT_FOR_CUSTOMERS' }]);
      if (Array.isArray(body.attachmentAssetIds) && body.attachmentAssetIds.length > 0)
        throw validation([{ path: 'attachmentAssetIds', message: 'ATTACHMENTS_NOT_SUPPORTED_YET' }]);
      const category = typeof body.category === 'string' ? body.category.trim() : '';
      if (category.length < 1 || category.length > 60) throw validation([{ path: 'category', message: 'LENGTH_1_TO_60' }]);
      let orderId = null;
      if (body.orderId !== undefined) {
        const o = oidOf(body.orderId);
        const own = o ? await orders.findOne({ _id: o, customerUserId: user._id }, { projection: { _id: 1 } }) : null;
        if (!own) throw validation([{ path: 'orderId', message: 'ORDER_NOT_FOUND' }]);
        orderId = o;
      }
      const result = await executeIdempotent(
        { client, db },
        {
          scope: `post_customers_me_grievances:${user._id}`,
          key: idem,
          requestHash: requestHash({ operationId: 'post_customers_me_grievances', body }),
        },
        async (session) => {
          const open = await col.countDocuments(
            { customerUserId: user._id, status: { $in: ['OPEN', 'ACKNOWLEDGED'] } },
            { session, limit: MAX_OPEN_PER_CUSTOMER },
          );
          if (open >= MAX_OPEN_PER_CUSTOMER)
            throw conflict(
              'TOO_MANY_OPEN_GRIEVANCES',
              `At most ${MAX_OPEN_PER_CUSTOMER} grievances can be open at once. Wait for a reply, then file the next.`,
            );
          const at = clock();
          const c = await counters.findOneAndUpdate(
            { _id: 'grievanceNumber' },
            { $inc: { seq: 1 } },
            { upsert: true, returnDocument: 'after', session },
          );
          const ackDueAt = new Date(at.getTime() + ackHours * HOUR);
          const doc = {
            referenceNumber: `${GRIEVANCE_NUMBER_PREFIX}${String(c.seq).padStart(8, '0')}`,
            customerUserId: user._id,
            title: body.title.trim(),
            description: body.description.trim(),
            category,
            priority: body.priority,
            orderId,
            status: 'OPEN',
            escalationLevel: 1,
            escalations: [],
            ackDueAt,
            resolveDueAt: new Date(at.getTime() + resolveDays * DAY),
            dueAt: ackDueAt,
            sortDueAt: ackDueAt,
            acknowledgedAt: null,
            acknowledgedBy: null,
            acknowledgementNote: null,
            complaintCopyIssuedAt: null,
            resolution: null,
            resolvedAt: null,
            resolvedBy: null,
            version: 1,
            createdAt: at,
            updatedAt: at,
          };
          if (doc.title.length < 5 || doc.description.length < 10)
            throw validation([{ path: doc.title.length < 5 ? 'title' : 'description', message: 'TOO_SHORT' }]);
          const { insertedId } = await col.insertOne(doc, { session });
          await audit(
            'GRIEVANCE_FILED',
            { _id: insertedId },
            null,
            { referenceNumber: doc.referenceNumber, category, priority: doc.priority, status: 'OPEN' },
            { id: user._id, role: 'CUSTOMER', fullName: user.fullName ?? 'Customer' },
            { ip, requestId },
            session,
          );
          return { status: 200, body: toGrievanceResource({ _id: insertedId, ...doc }) };
        },
        { clock },
      );
      return { status: result.status, data: result.body };
    },

    listMine: ({ user, query = {} }) => page({ customerUserId: user._id }, query, 'newest'),
    async getMine({ user, id }) {
      const _id = oidOf(id);
      const g = _id ? await col.findOne({ _id, customerUserId: user._id }) : null;
      if (!g) throw notFound();
      return { status: 200, data: toGrievanceResource(g) };
    },

    listAll: ({ query = {} }) => page({}, query, 'due'),
    async getOne({ id }) {
      const _id = oidOf(id);
      const g = _id ? await col.findOne({ _id }) : null;
      if (!g) throw notFound();
      return { status: 200, data: toGrievanceResource(g) };
    },

    async acknowledge({ id, body, actor, ip, requestId }) {
      const { before, next } = await transition({
        id,
        expectedVersion: body.expectedVersion,
        actor,
        ip,
        requestId,
        action: 'GRIEVANCE_ACKNOWLEDGED',
        change: (g, at) => {
          if (g.status !== 'OPEN')
            throw conflict('GRIEVANCE_NOT_OPEN', 'Only a grievance that has not been acknowledged can be acknowledged.');
          return {
            $set: {
              status: 'ACKNOWLEDGED',
              acknowledgedAt: at,
              acknowledgedBy: actorDoc(actor),
              acknowledgementNote: body.note ?? null,
              complaintCopyIssuedAt: at,
              dueAt: g.resolveDueAt,
              sortDueAt: g.resolveDueAt,
            },
          };
        },
      });
      // The complaint copy goes to the email on the account. A queue failure must not undo the recorded acknowledgement, which is the
      // statutory fact; the copy is also readable in the app.
      try {
        const u = await users.findOne({ _id: before.customerUserId }, { projection: { email: 1, language: 1, fullName: 1 } });
        if (u?.email && outbox) {
          const lang = u.language === 'hi' ? 'hi' : 'en';
          const fmt = (d) =>
            new Date(d).toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', {
              day: 'numeric',
              month: 'long',
              year: 'numeric',
              timeZone: 'Asia/Kolkata',
            });
          await outbox.enqueue({
            to: u.email,
            template: 'grievance_copy',
            locale: lang,
            payload: {
              referenceNumber: before.referenceNumber,
              receivedText: fmt(before.createdAt),
              title: before.title,
              category: before.category,
              description: before.description,
              resolveByText: fmt(before.resolveDueAt),
            },
          });
        }
      } catch {
        // left for the staff to see: complaintCopyIssuedAt is set, the queue row is what failed
      }
      return { status: 200, data: toGrievanceResource(next) };
    },

    async escalate({ id, body, actor, ip, requestId }) {
      const { next } = await transition({
        id,
        expectedVersion: body.expectedVersion,
        actor,
        ip,
        requestId,
        action: 'GRIEVANCE_ESCALATED',
        reason: body.reason,
        change: (g, at) => {
          if (g.status === 'RESOLVED') throw conflict('GRIEVANCE_CLOSED', 'A resolved grievance cannot be escalated.');
          if (g.escalationLevel >= MAX_ESCALATION_LEVEL)
            throw conflict('MAX_ESCALATION_LEVEL', 'This grievance is already at the highest level.');
          const level = g.escalationLevel + 1;
          return { $set: { escalationLevel: level }, $push: { escalations: { level, reason: body.reason, at, by: actorDoc(actor) } } };
        },
      });
      return { status: 200, data: toGrievanceResource(next) };
    },

    async resolve({ id, body, actor, idempotencyKey, ip, requestId }) {
      const idem = parseIdempotencyKey(idempotencyKey);
      const _id = oidOf(id);
      if (!_id) throw notFound();
      const result = await executeIdempotent(
        { client, db },
        {
          scope: `post_admin_grievances_id_resolve:${actor.id}:${id}`,
          key: idem,
          requestHash: requestHash({ operationId: 'post_admin_grievances_id_resolve', id, body }),
        },
        async (session) => {
          const g = await col.findOne({ _id }, { session });
          if (!g) throw notFound();
          if (g.version !== body.expectedVersion)
            throw new ApiError(
              412,
              'VERSION_MISMATCH',
              'Record changed',
              'This grievance was changed by someone else. Reload and try again.',
            );
          if (g.status === 'RESOLVED') throw conflict('GRIEVANCE_CLOSED', 'This grievance is already resolved.');
          if (g.status !== 'ACKNOWLEDGED')
            throw conflict('GRIEVANCE_NOT_ACKNOWLEDGED', 'Acknowledge the grievance, and send the complaint copy, before resolving it.');
          const at = clock();
          const next = await updateVersioned(
            col,
            { _id },
            body.expectedVersion,
            {
              $set: {
                status: 'RESOLVED',
                resolution: body.resolution.trim(),
                resolvedAt: at,
                resolvedBy: actorDoc(actor),
                dueAt: null,
                sortDueAt: NEVER_DUE,
              },
            },
            { session, now: () => at },
          );
          await audit('GRIEVANCE_RESOLVED', g, light(g), light(next), actor, { ip, requestId }, session);
          return { status: 200, body: toGrievanceResource(next) };
        },
        { clock },
      );
      return { status: result.status, data: result.body };
    },
  });
}
