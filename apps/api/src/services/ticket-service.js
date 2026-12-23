// Support tickets (D-0130; PRD 18, Q-09). Customers raise and follow their own tickets and write in the thread; Assistant Manager,
// General Manager and Super Admin read all and act within their level (L1, L2, L3: the engine checks the ticket's level); Marketing
// creates and reads only the tickets it made. General Manager and Super Admin reassign.
//  - States are fixed (NEW, ASSIGNED, ESCALATED, RESOLVED, REOPENED). Nothing is timed until the Super Admin saves it (PRD 18.3):
//    TICKET_TARGETS gives due times (D-0267); TICKET_POLICY gives automatic moves up a level, reopening limits and working hours
//    (D-0278). Without a policy only staff reopen, at any time.
//  - A ticket made by a customer is visible to that customer; a ticket made by staff is internal and the customer never sees it.
//  - Escalation raises the level (L1 to L2 to L3), clears the assignee (the previous person may lack the new level) and sets ESCALATED;
//    assigning again sets ASSIGNED. The assignee's role must be at least the ticket's level.
//  - The customer cannot write on a RESOLVED ticket (409); staff reopen it, or the customer does within the days the policy allows.
//    Staff speak in the thread only through the resolution text: the contract has no staff reply operation (recorded in D-0130).
import { ObjectId } from 'mongodb';
import { ApiError, workingTime } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { claimAttachments } from './ticket-attachments.js';
import { CUSTOMER_PROFILES } from '../db/customers.js';
import { executeIdempotent, parseIdempotencyKey, requestHash } from '../db/idempotency.js';
import { ORDERS } from '../db/orders.js';
import { runInTransaction } from '../db/transaction.js';
import { MAX_TICKET_MESSAGES, OPEN_TICKET_STATUSES, TICKETS, TICKET_MESSAGES, TICKET_PRIORITIES, TICKET_STATUSES } from '../db/tickets.js';
import { decodeCursor, encodeCursor } from './onboarding-service.js';
import { parseLimit } from './session-service.js';

export const MAX_OPEN_CUSTOMER_TICKETS = 20;
const RANK = { ASSISTANT_MANAGER: 1, GENERAL_MANAGER: 2, SUPER_ADMIN: 3 };
const LEVELS = { L1: 1, L2: 2, L3: 3 };
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const validation = (errors) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', { meta: { errors } });
const conflict = (code, detail) => new ApiError(409, code, 'Not allowed', detail);
const oidOf = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);
const iso = (d) => (d ? new Date(d).toISOString() : undefined);
const DAY = 86_400_000;
const SYSTEM = Object.freeze({ id: null, role: 'SYSTEM', fullName: 'Automatic escalation' });
const actorDoc = (a) => ({ id: String(a.id), role: a.role, fullName: a.fullName });

const attached = (row) => (row.attachmentAssetIds?.length ? { attachmentAssetIds: row.attachmentAssetIds.map(String) } : {});

function toTicketResource(t, { staff }) {
  return {
    id: String(t._id),
    title: t.title,
    description: t.description,
    category: t.category,
    status: t.status,
    priority: t.priority,
    // staff see every stage; the customer only one marked for them
    ...(t.stage && (staff || t.stage.customerSees)
      ? { stage: { en: t.stage.en, ...(t.stage.hi ? { hi: t.stage.hi } : {}), ...(staff ? { customerSees: t.stage.customerSees } : {}) } }
      : {}),
    ...(staff && t.customerUserId ? { customerId: String(t.customerUserId) } : {}),
    ...(t.orderId ? { orderId: String(t.orderId) } : {}),
    ...(staff && t.assignee ? { assignee: { id: t.assignee.id, displayName: t.assignee.fullName, role: t.assignee.role } } : {}),
    ...(staff ? { escalationLevel: t.escalationLevel } : {}),
    createdAt: iso(t.createdAt),
    updatedAt: iso(t.updatedAt),
    ...attached(t),
  };
}

export function createTicketService({
  client,
  db,
  clock = () => new Date(),
  targets = async () => null,
  policy = async () => null,
  stages = async () => [],
}) {
  const tickets = db.collection(TICKETS);
  const messages = db.collection(TICKET_MESSAGES);
  const orders = db.collection(ORDERS);
  const users = db.collection('users');
  const profiles = db.collection(CUSTOMER_PROFILES);
  const geo = db.collection('geoNodes');

  const audit = (action, t, before, after, actor, { ip, requestId }, session, reason = null) =>
    appendAuditEvent(
      db,
      {
        actorUserId: actor.id === null ? null : String(actor.id),
        actorRole: actor.role,
        actorName: actor.fullName,
        action,
        module: 'tickets',
        targetType: 'ticket',
        targetId: String(t._id),
        before,
        after,
        ip: ip ?? null,
        requestId,
        reason,
      },
      { session, clock },
    );
  const light = (t) => ({ status: t.status, escalationLevel: t.escalationLevel, assigneeId: t.assignee?.id ?? null, priority: t.priority });

  function checkFilters(query) {
    const f = {};
    if (query.status !== undefined) {
      if (!TICKET_STATUSES.includes(query.status)) throw validation([{ path: 'status', message: 'NOT_A_STATUS' }]);
      f.status = query.status;
    }
    if (query.priority !== undefined) {
      if (!TICKET_PRIORITIES.includes(query.priority)) throw validation([{ path: 'priority', message: 'NOT_A_PRIORITY' }]);
      f.priority = query.priority;
    }
    return f;
  }
  // Staff views also carry the customer's name and business name (D-0152), read from the customer profile in one query.
  async function withCustomerNames(resources) {
    const ids = [...new Set(resources.map((r) => r.customerId))].filter((id) => id && ObjectId.isValid(id)).map((id) => new ObjectId(id));
    if (ids.length === 0) return resources;
    const found = await profiles.find({ userId: { $in: ids } }, { projection: { userId: 1, fullName: 1, businessName: 1 } }).toArray();
    const by = new Map(found.map((p) => [String(p.userId), p]));
    return resources.map((r) => {
      const p = by.get(r.customerId);
      return p ? { ...r, customerName: p.fullName, customerBusinessName: p.businessName } : r;
    });
  }
  // Hours are counted round the clock, or inside the working hours of the policy when it sets them (D-0278).
  const after = (rules, start, hours) => workingTime.addHours(start, hours, rules?.workingHours ?? null, rules?.closedDays ?? []);
  // When an open ticket will move up a level by itself, or null. Counted from when it reached its level, and never from before
  // automatic moves were switched on.
  function escalatesAt(t, rules) {
    if (!rules?.escalationSince || t.status === 'RESOLVED' || t.escalationLevel > 2) return null;
    const hours = rules.escalateAfterHours[t.priority]?.[t.escalationLevel === 1 ? 'L2' : 'L3'];
    if (!hours) return null;
    const reached = (t.levelSince ?? t.createdAt).getTime();
    return after(rules, new Date(Math.max(reached, Date.parse(rules.escalationSince))), hours);
  }
  // Until when the customer may reopen their resolved ticket, or null when they may not.
  function reopenableUntil(t, rules) {
    const days = rules?.reopen.customerDays;
    if (!days || t.status !== 'RESOLVED' || t.createdByType !== 'CUSTOMER') return null;
    const until = new Date(t.resolvedAt.getTime() + days * DAY);
    return until > clock() ? until : null;
  }
  const withReopening = (rows, resources, rules) =>
    resources.map((r, i) => {
      const until = reopenableUntil(rows[i], rules);
      return until ? { ...r, reopenableUntil: iso(until) } : r;
    });
  // Staff see when a ticket should have had its first answer and been resolved, and whether that time has passed (D-0267), and when
  // it will move up by itself. A target is shown only while it still applies: the answer target until a staff member replies
  // (customer tickets only), the resolution target until the ticket is resolved. After a reopening the resolution target runs afresh.
  async function withTargets(rows, resources) {
    const [wanted, rules] = await Promise.all([targets(), policy()]);
    if (rows.length === 0) return resources;
    const moved = resources.map((r, i) => {
      const at = escalatesAt(rows[i], rules);
      return at ? { ...r, escalatesAt: iso(at) } : r;
    });
    if (!wanted) return moved;
    const answered = new Set(
      (
        await messages
          .aggregate([{ $match: { ticketId: { $in: rows.map((t) => t._id) }, authorType: 'STAFF' } }, { $group: { _id: '$ticketId' } }])
          .toArray()
      ).map((m) => String(m._id)),
    );
    const now = clock();
    return moved.map((r, i) => {
      const t = rows[i];
      const { respondHours, resolveHours } = wanted[t.priority] ?? {};
      const out = { ...r };
      if (t.status === 'RESOLVED') return out;
      const respondBy = respondHours && after(rules, t.createdAt, respondHours);
      if (respondBy && t.createdByType === 'CUSTOMER' && !answered.has(String(t._id)))
        Object.assign(out, { responseDueAt: iso(respondBy), responseOverdue: now > respondBy });
      const resolveBy = resolveHours && after(rules, t.reopenedAt ?? t.createdAt, resolveHours);
      if (resolveBy) Object.assign(out, { resolutionDueAt: iso(resolveBy), resolutionOverdue: now > resolveBy });
      return out;
    });
  }
  async function page(filter, query, staff) {
    const limit = parseLimit(query.limit);
    const f = { ...filter };
    if (query.cursor !== undefined) {
      const c = decodeCursor(query.cursor);
      f.$and = [{ $or: [{ createdAt: { $lt: c.t } }, { createdAt: c.t, _id: { $lt: c.i } }] }];
    }
    const rows = await tickets
      .find(f)
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .toArray();
    const more = rows.length > limit;
    const shown = more ? rows.slice(0, limit) : rows;
    const resources = shown.map((t) => toTicketResource(t, { staff }));
    return {
      items: staff ? await withTargets(shown, await withCustomerNames(resources)) : withReopening(shown, resources, await policy()),
      nextCursor: more ? encodeCursor(shown[shown.length - 1]) : null,
    };
  }
  async function messagesOf(ticketId) {
    const rows = await messages.find({ ticketId }).sort({ createdAt: 1, _id: 1 }).limit(MAX_TICKET_MESSAGES).toArray();
    return rows.map((m) => ({
      id: String(m._id),
      authorType: m.authorType,
      body: m.body,
      createdAt: iso(m.createdAt),
      ...attached(m),
    }));
  }
  const categoryOf = (body) => {
    const category = typeof body.category === 'string' ? body.category.trim() : '';
    if (category.length < 1 || category.length > 60) throw validation([{ path: 'category', message: 'LENGTH_1_TO_60' }]);
    return category;
  };

  // Atomic, conditional change: `filter` names the states it may start from; a miss is read back to say why.
  async function change({ id, filter, set, extra = {}, actor, ip, requestId, action, reason = null, refuse }) {
    const _id = oidOf(id);
    if (!_id) throw notFound();
    return runInTransaction(client, async (session) => {
      const at = clock();
      const before = await tickets.findOne({ _id }, { session });
      if (!before) throw notFound();
      refuse(before);
      const next = await tickets.findOneAndUpdate(
        { _id, version: before.version, ...filter },
        { $set: { ...(typeof set === 'function' ? set(before, at) : set), updatedAt: at }, $inc: { version: 1 }, ...extra },
        { session, returnDocument: 'after' },
      );
      if (!next)
        throw new ApiError(412, 'VERSION_MISMATCH', 'Record changed', 'This ticket was changed by someone else. Reload and try again.');
      await audit(action, before, light(before), light(next), actor, { ip, requestId }, session, reason);
      return { before, next, at };
    });
  }

  return Object.freeze({
    // For the engine: a customer sees only their own customer-made tickets (an internal ticket is the same 404).
    async ownerOf(id) {
      const _id = oidOf(id);
      const t = _id ? await tickets.findOne({ _id, createdByType: 'CUSTOMER' }, { projection: { customerUserId: 1 } }) : null;
      return t ? { ownerId: String(t.customerUserId) } : null;
    },
    // For the engine on staff operations: who made it (Marketing sees only its own) and its level (L1 to L3 gate the write).
    async loadForStaff(id) {
      const _id = oidOf(id);
      const t = _id ? await tickets.findOne({ _id }, { projection: { createdById: 1, escalationLevel: 1, status: 1 } }) : null;
      return t ? { id: String(t._id), createdBy: t.createdById, level: t.escalationLevel, status: t.status } : null;
    },

    async createByCustomer({ user, body, idempotencyKey, ip, requestId }) {
      const idem = parseIdempotencyKey(idempotencyKey);
      for (const f of ['customerId', 'pinCodeId']) if (body[f] !== undefined) throw validation([{ path: f, message: 'NOT_FOR_CUSTOMERS' }]);
      const category = categoryOf(body);
      let orderId = null;
      if (body.orderId !== undefined) {
        const o = oidOf(body.orderId);
        const own = o ? await orders.findOne({ _id: o, customerUserId: user._id }, { projection: { _id: 1 } }) : null;
        if (!own) throw validation([{ path: 'orderId', message: 'ORDER_NOT_FOUND' }]);
        orderId = o;
      }
      const result = await executeIdempotent(
        { client, db },
        { scope: `post_tickets:${user._id}`, key: idem, requestHash: requestHash({ operationId: 'post_tickets', body }) },
        async (session) => {
          const open = await tickets.countDocuments(
            { customerUserId: user._id, createdByType: 'CUSTOMER', status: { $in: OPEN_TICKET_STATUSES } },
            { session, limit: MAX_OPEN_CUSTOMER_TICKETS },
          );
          if (open >= MAX_OPEN_CUSTOMER_TICKETS)
            throw conflict(
              'TOO_MANY_OPEN_TICKETS',
              `At most ${MAX_OPEN_CUSTOMER_TICKETS} tickets can be open at once. Wait for a reply first.`,
            );
          const files = await claimAttachments(db, body.attachmentAssetIds, user._id, session);
          const at = clock();
          const doc = {
            title: body.title.trim(),
            description: body.description.trim(),
            category,
            priority: body.priority,
            status: 'NEW',
            escalationLevel: 1,
            customerUserId: user._id,
            orderId,
            pinCodeId: null,
            assignee: null,
            createdByType: 'CUSTOMER',
            createdById: String(user._id),
            messageCount: 0,
            ...(files.length > 0 ? { attachmentAssetIds: files } : {}),
            resolution: null,
            resolvedAt: null,
            levelSince: at,
            version: 1,
            createdAt: at,
            updatedAt: at,
          };
          if (doc.title.length < 5 || doc.description.length < 10)
            throw validation([{ path: doc.title.length < 5 ? 'title' : 'description', message: 'TOO_SHORT' }]);
          const { insertedId } = await tickets.insertOne(doc, { session });
          await audit(
            'TICKET_CREATED',
            { _id: insertedId },
            null,
            { status: 'NEW', priority: doc.priority, by: 'CUSTOMER' },
            { id: user._id, role: 'CUSTOMER', fullName: user.fullName ?? 'Customer' },
            { ip, requestId },
            session,
          );
          return { status: 201, body: toTicketResource({ _id: insertedId, ...doc }, { staff: false }) };
        },
        { clock },
      );
      return { status: result.status, data: result.body };
    },

    async createByStaff({ actor, body, idempotencyKey, ip, requestId }) {
      const idem = parseIdempotencyKey(idempotencyKey);
      const category = categoryOf(body);
      let customerUserId = null;
      if (body.customerId !== undefined) {
        const c = oidOf(body.customerId);
        const profile = c ? await profiles.findOne({ userId: c }, { projection: { createdByMarketingUserId: 1 } }) : null;
        const own = profile && (actor.role !== 'MARKETING' || String(profile.createdByMarketingUserId) === String(actor.id));
        if (!own) throw validation([{ path: 'customerId', message: 'CUSTOMER_NOT_FOUND' }]);
        customerUserId = c;
      }
      let orderId = null;
      if (body.orderId !== undefined) {
        if (!customerUserId) throw validation([{ path: 'orderId', message: 'NEEDS_CUSTOMER_ID' }]);
        const o = oidOf(body.orderId);
        const row = o ? await orders.findOne({ _id: o, customerUserId }, { projection: { _id: 1 } }) : null;
        if (!row) throw validation([{ path: 'orderId', message: 'ORDER_NOT_FOUND' }]);
        orderId = o;
      }
      let pinCodeId = null;
      if (body.pinCodeId !== undefined) {
        const p = oidOf(body.pinCodeId);
        const row = p ? await geo.findOne({ _id: p, type: 'PIN_CODE' }, { projection: { _id: 1 } }) : null;
        if (!row) throw validation([{ path: 'pinCodeId', message: 'PIN_CODE_NOT_FOUND' }]);
        pinCodeId = p;
      }
      const result = await executeIdempotent(
        { client, db },
        { scope: `post_admin_tickets:${actor.id}`, key: idem, requestHash: requestHash({ operationId: 'post_admin_tickets', body }) },
        async (session) => {
          const files = await claimAttachments(db, body.attachmentAssetIds, actor.id, session);
          const at = clock();
          const doc = {
            title: body.title.trim(),
            description: body.description.trim(),
            category,
            priority: body.priority,
            status: 'NEW',
            escalationLevel: 1,
            customerUserId,
            orderId,
            pinCodeId,
            assignee: null,
            createdByType: 'STAFF',
            createdById: String(actor.id),
            messageCount: 0,
            ...(files.length > 0 ? { attachmentAssetIds: files } : {}),
            resolution: null,
            resolvedAt: null,
            levelSince: at,
            version: 1,
            createdAt: at,
            updatedAt: at,
          };
          if (doc.title.length < 5 || doc.description.length < 10)
            throw validation([{ path: doc.title.length < 5 ? 'title' : 'description', message: 'TOO_SHORT' }]);
          const { insertedId } = await tickets.insertOne(doc, { session });
          await audit(
            'TICKET_CREATED',
            { _id: insertedId },
            null,
            { status: 'NEW', priority: doc.priority, by: 'STAFF' },
            actor,
            { ip, requestId },
            session,
          );
          return { status: 201, body: toTicketResource({ _id: insertedId, ...doc }, { staff: true }) };
        },
        { clock },
      );
      return { status: result.status, data: result.body };
    },

    listMine: ({ user, query = {} }) =>
      page({ customerUserId: user._id, createdByType: 'CUSTOMER', ...checkFilters({ status: query.status }) }, query, false),
    async getMine({ user, id }) {
      const _id = oidOf(id);
      const t = _id ? await tickets.findOne({ _id, customerUserId: user._id, createdByType: 'CUSTOMER' }) : null;
      if (!t) throw notFound();
      const [ticket] = withReopening([t], [toTicketResource(t, { staff: false })], await policy());
      return { status: 200, data: { ticket, messages: await messagesOf(t._id) } };
    },

    async listAll({ query = {}, scope = null }) {
      const f = checkFilters(query);
      if (query.assigneeUserId !== undefined) f['assignee.id'] = String(query.assigneeUserId);
      const fs =
        scope === null || scope === undefined ? [] : (Array.isArray(scope) ? scope : [scope]).flatMap((g) => (Array.isArray(g) ? g : [g]));
      for (const x of fs) {
        if (x?.kind !== 'createdBy') throw new TypeError('unexpected ticket scope filter');
        f.createdById = String(x.userId);
      }
      return page(f, query, true);
    },
    async getOne({ id }) {
      const _id = oidOf(id);
      const t = _id ? await tickets.findOne({ _id }) : null;
      if (!t) throw notFound();
      const [ticket] = await withTargets([t], await withCustomerNames([toTicketResource(t, { staff: true })]));
      const stageChoices = t.status === 'RESOLVED' ? [] : await stages();
      return { status: 200, data: { ticket, messages: await messagesOf(t._id), stageChoices } };
    },

    async addMessage({ user, id, body, ip, requestId }) {
      const _id = oidOf(id);
      if (!_id) throw notFound();
      const text = typeof body.message === 'string' ? body.message.trim() : '';
      if (text.length < 1) throw validation([{ path: 'message', message: 'EMPTY' }]);
      const out = await runInTransaction(client, async (session) => {
        const at = clock();
        const t = await tickets.findOne({ _id, customerUserId: user._id, createdByType: 'CUSTOMER' }, { session });
        if (!t) throw notFound();
        if (t.status === 'RESOLVED')
          throw conflict('TICKET_RESOLVED', 'This ticket is resolved. Start a new ticket if you need more help.');
        const next = await tickets.findOneAndUpdate(
          { _id, messageCount: { $lt: MAX_TICKET_MESSAGES }, status: { $ne: 'RESOLVED' } },
          { $set: { updatedAt: at }, $inc: { messageCount: 1, version: 1 } },
          { session, returnDocument: 'after' },
        );
        if (!next) throw conflict('TICKET_THREAD_FULL', 'This ticket cannot take more messages. Start a new ticket.');
        const files = await claimAttachments(db, body.attachmentAssetIds, user._id, session);
        await messages.insertOne(
          {
            ticketId: _id,
            authorType: 'CUSTOMER',
            authorId: String(user._id),
            body: text,
            ...(files.length > 0 ? { attachmentAssetIds: files } : {}),
            createdAt: at,
          },
          { session },
        );
        await audit(
          'TICKET_MESSAGE_ADDED',
          t,
          light(t),
          light(next),
          { id: user._id, role: 'CUSTOMER', fullName: user.fullName ?? 'Customer' },
          { ip, requestId },
          session,
        );
        return next;
      });
      return { status: 200, data: toTicketResource(out, { staff: false }) };
    },

    async assign({ id, body, actor, ip, requestId }) {
      const assigneeId = oidOf(body.assigneeUserId);
      const person = assigneeId
        ? await users.findOne(
            { _id: assigneeId, principalType: 'MANAGEMENT', accountStatus: 'ACTIVE' },
            { projection: { managementRole: 1, fullName: 1 } },
          )
        : null;
      if (!person || !RANK[person.managementRole]) throw validation([{ path: 'assigneeUserId', message: 'NOT_AN_ACTIVE_MANAGER' }]);
      let toLevel = null;
      if (body.escalationLevel !== undefined) {
        toLevel = LEVELS[body.escalationLevel];
        if (!toLevel) throw validation([{ path: 'escalationLevel', message: 'L1_L2_OR_L3' }]);
      }
      const { next } = await change({
        id,
        actor,
        ip,
        requestId,
        action: 'TICKET_ASSIGNED',
        reason: body.reason ?? null,
        filter: { status: { $ne: 'RESOLVED' } },
        refuse: (t) => {
          if (t.status === 'RESOLVED') throw conflict('TICKET_RESOLVED', 'A resolved ticket cannot be reassigned. Reopen it first.');
          if (toLevel !== null && toLevel < t.escalationLevel)
            throw conflict('LEVEL_CANNOT_GO_DOWN', 'A ticket cannot be moved to a lower level.');
          if (RANK[person.managementRole] < Math.max(toLevel ?? 1, t.escalationLevel))
            throw validation([{ path: 'assigneeUserId', message: 'ROLE_TOO_LOW_FOR_THIS_LEVEL' }]);
        },
        set: (before, at) => ({
          assignee: actorDoc({ id: person._id, role: person.managementRole, fullName: person.fullName ?? 'Manager' }),
          status: 'ASSIGNED',
          ...(toLevel ? { escalationLevel: toLevel } : {}),
          ...(toLevel && toLevel > before.escalationLevel ? { levelSince: at } : {}),
        }),
      });
      return { status: 200, data: toTicketResource(next, { staff: true }) };
    },

    async escalate({ id, body, actor, ip, requestId }) {
      const { next } = await change({
        id,
        actor,
        ip,
        requestId,
        action: 'TICKET_ESCALATED',
        reason: body.reason,
        filter: { status: { $ne: 'RESOLVED' } },
        refuse: (t) => {
          if (t.status === 'RESOLVED') throw conflict('TICKET_RESOLVED', 'A resolved ticket cannot be escalated.');
          if (body.toLevel <= t.escalationLevel) throw conflict('LEVEL_NOT_HIGHER', 'The new level must be higher than the current one.');
        },
        set: (before, at) => ({ escalationLevel: body.toLevel, status: 'ESCALATED', assignee: null, levelSince: at }),
      });
      return { status: 200, data: toTicketResource(next, { staff: true }) };
    },

    /** Gives an open ticket one of the saved stages, or none (D-0328). The status, level and time limits do not change. */
    async setStage({ id, body, actor, ip, requestId }) {
      const wanted = body.stage;
      const found = typeof wanted === 'string' ? (await stages()).find((s) => s.en === wanted) : null;
      if (wanted !== null && !found) throw validation([{ path: 'stage', message: 'STAGE_NOT_FOUND' }]);
      const stage = found ? { en: found.en, ...(found.hi ? { hi: found.hi } : {}), customerSees: found.customerSees } : null;
      const { next } = await change({
        id,
        actor,
        ip,
        requestId,
        action: 'TICKET_STAGE_SET',
        reason: stage?.en ?? null,
        filter: { status: { $ne: 'RESOLVED' } },
        refuse: (t) => {
          if (t.status === 'RESOLVED') throw conflict('TICKET_RESOLVED', 'A resolved ticket has no stage. Reopen it first.');
        },
        set: () => ({ stage }),
      });
      return { status: 200, data: toTicketResource(next, { staff: true }) };
    },

    async reply({ id, body, actor, ip, requestId }) {
      const _id = oidOf(id);
      if (!_id) throw notFound();
      const text = typeof body.message === 'string' ? body.message.trim() : '';
      if (text.length < 1) throw validation([{ path: 'message', message: 'EMPTY' }]);
      const out = await runInTransaction(client, async (session) => {
        const at = clock();
        const t = await tickets.findOne({ _id }, { session });
        if (!t) throw notFound();
        if (t.status === 'RESOLVED') throw conflict('TICKET_RESOLVED', 'This ticket is resolved. Reopen it before replying.');
        const next = await tickets.findOneAndUpdate(
          { _id, messageCount: { $lt: MAX_TICKET_MESSAGES }, status: { $ne: 'RESOLVED' } },
          { $set: { updatedAt: at }, $inc: { messageCount: 1, version: 1 } },
          { session, returnDocument: 'after' },
        );
        if (!next) throw conflict('TICKET_THREAD_FULL', 'This ticket cannot take more messages.');
        const files = await claimAttachments(db, body.attachmentAssetIds, actor.id, session);
        await messages.insertOne(
          {
            ticketId: _id,
            authorType: 'STAFF',
            authorId: String(actor.id),
            body: text,
            ...(files.length > 0 ? { attachmentAssetIds: files } : {}),
            createdAt: at,
          },
          { session },
        );
        await audit('TICKET_STAFF_REPLIED', t, light(t), light(next), actor, { ip, requestId }, session);
        return next;
      });
      return { status: 200, data: toTicketResource(out, { staff: true }) };
    },

    async resolve({ id, body, actor, ip, requestId }) {
      const text = typeof body.resolution === 'string' ? body.resolution.trim() : '';
      if (text.length < 3) throw validation([{ path: 'resolution', message: 'TOO_SHORT' }]);
      const _id = oidOf(id);
      if (!_id) throw notFound();
      const out = await runInTransaction(client, async (session) => {
        const at = clock();
        const before = await tickets.findOne({ _id }, { session });
        if (!before) throw notFound();
        if (before.status === 'RESOLVED') throw conflict('TICKET_RESOLVED', 'This ticket is already resolved.');
        if (before.messageCount >= MAX_TICKET_MESSAGES) throw conflict('TICKET_THREAD_FULL', 'The thread is full.');
        const next = await tickets.findOneAndUpdate(
          { _id, version: before.version, status: { $ne: 'RESOLVED' } },
          {
            $set: { status: 'RESOLVED', resolution: text, resolvedAt: at, stage: null, updatedAt: at },
            $inc: { version: 1, messageCount: 1 },
          },
          { session, returnDocument: 'after' },
        );
        if (!next)
          throw new ApiError(412, 'VERSION_MISMATCH', 'Record changed', 'This ticket was changed by someone else. Reload and try again.');
        // Staff speak in the thread through the resolution (there is no staff reply operation in the contract).
        if (before.createdByType === 'CUSTOMER')
          await messages.insertOne(
            { ticketId: _id, authorType: 'STAFF', authorId: String(actor.id), body: text, createdAt: at },
            { session },
          );
        await audit('TICKET_RESOLVED', before, light(before), light(next), actor, { ip, requestId }, session);
        return next;
      });
      return { status: 200, data: toTicketResource(out, { staff: true }) };
    },

    async reopen({ id, body, actor, ip, requestId }) {
      const days = (await policy())?.reopen.staffDays;
      const { next } = await change({
        id,
        actor,
        ip,
        requestId,
        action: 'TICKET_REOPENED',
        reason: body.reason,
        filter: { status: 'RESOLVED' },
        refuse: (t) => {
          if (t.status !== 'RESOLVED') throw conflict('TICKET_NOT_RESOLVED', 'Only a resolved ticket can be reopened.');
          if (days && clock() - t.resolvedAt > days * DAY)
            throw conflict('REOPEN_WINDOW_PASSED', `This ticket was resolved more than ${days} days ago. Open a new one.`);
        },
        set: (before, at) => ({ status: 'REOPENED', resolution: null, resolvedAt: null, reopenedAt: at, levelSince: at }),
      });
      return { status: 200, data: toTicketResource(next, { staff: true }) };
    },

    /** The customer reopens their own resolved ticket, only as far as the policy allows. Their reason joins the thread. */
    async reopenMine({ user, id, body, ip, requestId }) {
      const _id = oidOf(id);
      if (!_id) throw notFound();
      const text = typeof body.reason === 'string' ? body.reason.trim() : '';
      if (text.length < 3) throw validation([{ path: 'reason', message: 'TOO_SHORT' }]);
      const rules = await policy();
      const out = await runInTransaction(client, async (session) => {
        const at = clock();
        const t = await tickets.findOne({ _id, customerUserId: user._id, createdByType: 'CUSTOMER' }, { session });
        if (!t) throw notFound();
        if (t.status !== 'RESOLVED') throw conflict('TICKET_NOT_RESOLVED', 'This ticket is not resolved. Write your message on it.');
        if (!reopenableUntil(t, rules))
          throw conflict('REOPEN_NOT_AVAILABLE', 'This ticket can no longer be reopened. Start a new ticket if you need more help.');
        const open = await tickets.countDocuments(
          { customerUserId: user._id, createdByType: 'CUSTOMER', status: { $in: OPEN_TICKET_STATUSES } },
          { session, limit: MAX_OPEN_CUSTOMER_TICKETS },
        );
        if (open >= MAX_OPEN_CUSTOMER_TICKETS)
          throw conflict('TOO_MANY_OPEN_TICKETS', `At most ${MAX_OPEN_CUSTOMER_TICKETS} tickets can be open at once.`);
        const next = await tickets.findOneAndUpdate(
          { _id, version: t.version, status: 'RESOLVED', messageCount: { $lt: MAX_TICKET_MESSAGES } },
          {
            $set: { status: 'REOPENED', resolution: null, resolvedAt: null, reopenedAt: at, levelSince: at, updatedAt: at },
            $inc: { messageCount: 1, version: 1 },
          },
          { session, returnDocument: 'after' },
        );
        if (!next) throw conflict('TICKET_THREAD_FULL', 'This ticket cannot take more messages. Start a new ticket.');
        await messages.insertOne(
          { ticketId: _id, authorType: 'CUSTOMER', authorId: String(user._id), body: text, createdAt: at },
          { session },
        );
        const who = { id: user._id, role: 'CUSTOMER', fullName: user.fullName ?? 'Customer' };
        await audit('TICKET_REOPENED', t, light(t), light(next), who, { ip, requestId }, session);
        return next;
      });
      return { status: 200, data: toTicketResource(out, { staff: false }) };
    },

    /** The worker's job: moves up one level every open ticket whose time at its level has run out. Returns the ids moved. */
    async escalateDue({ batch = 200 } = {}) {
      const rules = await policy();
      const moved = [];
      if (!rules?.escalationSince) return moved;
      const now = clock();
      for (const priority of TICKET_PRIORITIES)
        for (const [level, key] of [
          [1, 'L2'],
          [2, 'L3'],
        ]) {
          const hours = rules.escalateAfterHours[priority]?.[key];
          if (!hours) continue;
          // Oldest at this level first: a later one is never due before an earlier one, so the oldest 200 cannot hide a due one.
          const waiting = await tickets
            .find({ status: { $in: OPEN_TICKET_STATUSES }, priority, escalationLevel: level })
            .sort({ levelSince: 1, createdAt: 1 })
            .limit(batch)
            .toArray();
          for (const t of waiting) {
            const due = escalatesAt(t, rules);
            if (!due || due > now) continue;
            const done = await runInTransaction(client, async (session) => {
              const next = await tickets.findOneAndUpdate(
                { _id: t._id, version: t.version },
                {
                  $set: { escalationLevel: level + 1, status: 'ESCALATED', assignee: null, levelSince: now, updatedAt: now },
                  $inc: { version: 1 },
                },
                { session, returnDocument: 'after' },
              );
              // Changed by someone meanwhile: left for the next run.
              if (!next) return false;
              const why = `Not resolved within ${hours} hours at level L${level}`;
              await audit('TICKET_ESCALATED', t, light(t), light(next), SYSTEM, { requestId: 'worker-escalation' }, session, why);
              return true;
            });
            if (done) moved.push({ id: String(t._id), version: t.version + 1 });
          }
        }
      return moved;
    },
  });
}
