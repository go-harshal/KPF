// Writes a customer's in-app notice, and queues the e-mail, when their order, ticket or complaint changes (D-0202, D-0204, D-0337).
// The wording and on/off switch are the Super Admin's: a notice is written only when the event is switched on for that channel in the
// routing table and the channel's text is published in both languages; e-mail also needs the e-mail provider switched on. With nothing
// set up, nothing is written or sent and no wording of ours is used.
// A notice is best effort and written after the change has committed, so it can never block or undo an order, ticket or complaint
// change; a failure is logged and swallowed. The same change never writes twice (dedupe key event:subject:version).
import { ObjectId } from 'mongodb';
import { createOutbox } from '../email/outbox.js';
import { STAFF, eventOf } from './events.js';

const LANGS = ['en', 'hi'];
// Account decisions already have their own fixed e-mails (templates.js), so no second one is made from the routing table.
const OWN_EMAIL = new Set(['ACCOUNT_REGISTERED', 'ACCOUNT_APPROVED', 'ACCOUNT_REJECTED', 'ACCOUNT_DEACTIVATED']);
// The link forms the contract allows (draft.46). Built here from an id the server itself holds, never from request text.
const WEB = {
  order: (id) => `/portal/orders/${id}`,
  ticket: (id) => `/portal/tickets/${id}`,
  grievance: (id) => `/portal/grievances/${id}`,
  stock: () => '/portal/inventory',
};
const LINK = { order: (id) => `app:/orders/${id}`, ticket: (id) => `app:/tickets/${id}`, grievance: (id) => `app:/grievances/${id}` };

// The words for {{status}}, per language. Unreviewed drafts (the Hindi especially); the owner's reviewers should check them.
export const STATUS_WORDS = Object.freeze({
  CONFIRMED: { en: 'approved', hi: 'स्वीकृत' },
  PROCESSING: { en: 'being prepared', hi: 'तैयार किया जा रहा है' },
  READY_FOR_PICKUP: { en: 'ready for pickup', hi: 'लेने के लिए तैयार' },
  COLLECTED: { en: 'collected', hi: 'ले लिया गया' },
  COMPLETED: { en: 'completed', hi: 'पूरा हुआ' },
  CANCELLED: { en: 'cancelled', hi: 'रद्द' },
  ON_HOLD: { en: 'on hold', hi: 'रोका गया' },
  REPLIED: { en: 'we have replied', hi: 'हमने उत्तर दिया है' },
  RESOLVED: { en: 'resolved', hi: 'हल हो गया' },
  REOPENED: { en: 'reopened', hi: 'दोबारा खोला गया' },
  ACKNOWLEDGED: { en: 'acknowledged', hi: 'पावती दी गई' },
  ESCALATED: { en: 'passed to a senior', hi: 'वरिष्ठ को भेजा गया' },
  CASH_TO_CONFIRM: { en: 'recorded, please confirm it', hi: 'दर्ज, कृपया पुष्टि करें' },
  CASH_NOT_ACCEPTED: { en: 'not accepted', hi: 'स्वीकार नहीं हुआ' },
  NEW_PRICE: { en: 'changed, please accept the new total', hi: 'बदला गया, कृपया नई कुल राशि स्वीकार करें' },
});
// A date for {{expiryDate}} in the customer's language, in Indian time.
const dateText = (d, lang) =>
  new Intl.DateTimeFormat(lang === 'hi' ? 'hi-IN' : 'en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }).format(new Date(d));
// The words for {{status}} when the farm sets or removes a collection day. Unreviewed drafts, like STATUS_WORDS.
export function collectionText(date, lang) {
  if (!date) return lang === 'hi' ? 'पिकअप की तारीख हटाई गई' : 'collection date removed';
  const day = dateText(`${date}T00:00:00+05:30`, lang);
  return lang === 'hi' ? `${day} को पिकअप तय` : `set for collection on ${day}`;
}
const word = (key, lang) =>
  STATUS_WORDS[key]?.[lang] ??
  String(key ?? '')
    .toLowerCase()
    .replaceAll('_', ' ');
const rupees = (paise) => `₹${(Number(paise) / 100).toFixed(2)}`;
const fill = (text, values) =>
  String(text).replace(/\{\{([^{}]*)\}\}/g, (_, name) => (values[name] === undefined ? '' : String(values[name])));
const clip = (text, n) => (text.length <= n ? text : `${text.slice(0, n - 1)}…`);

export function createInAppNotifier({ db, clock = () => new Date(), log = () => {}, outbox = createOutbox({ db, clock }) }) {
  const config = db.collection('notificationConfig');
  const templates = db.collection('notificationTemplates');
  const notices = db.collection('notifications');

  // The routing and published wording for an event on one channel, filled in for both languages, or { reason } when it is not sent.
  async function wording(event, audience, details, name, channel = 'IN_APP') {
    const ev = eventOf(event);
    if (!ev || ev.audience !== audience) return { reason: 'NOT_APPLICABLE' };
    const route = ((await config.findOne({ _id: 'ROUTING' }))?.routes ?? []).find((r) => r.event === event);
    if (!route?.enabled || !route.channels.includes(channel)) return { reason: 'OFF' };
    const rows = await templates.find({ key: event, channel, language: { $in: LANGS } }).toArray();
    const snap = Object.fromEntries(rows.map((r) => [r.language, r.publishedSnapshot]));
    if (!snap.en || !snap.hi) return { reason: 'NOT_PUBLISHED' };
    const subject = {};
    const body = {};
    for (const lang of LANGS) {
      const values = { customerName: name ?? '', ...details(lang) };
      const allowed = Object.fromEntries(ev.placeholders.map((p) => [p, values[p]]));
      body[lang] = fill(snap[lang].body, allowed);
      if (snap[lang].subject) subject[lang] = fill(snap[lang].subject, allowed);
    }
    return { subject, body };
  }

  // The inbox form of the wording: a title is made from the text when the template has no subject.
  const inbox = ({ subject, body }) => ({
    title: Object.fromEntries(LANGS.map((l) => [l, subject[l] ? clip(subject[l], 500) : clip(body[l], 120)])),
    body: Object.fromEntries(LANGS.map((l) => [l, clip(body[l], 500)])),
  });

  /**
   * Queues the e-mail for one person, if the event is switched on for e-mail. Never throws. A customer gets their own language and only
   * at a verified address; staff have no language setting, so they get both.
   */
  async function mail({ event, audience, person, details, name, key }) {
    try {
      const customer = audience === 'CUSTOMER';
      if (OWN_EMAIL.has(event) || !person?.email || (customer && !person.emailVerifiedAt)) return false;
      if (!(await config.findOne({ _id: 'PROVIDER:EMAIL' }))?.enabled) return false;
      const w = await wording(event, audience, details, name, 'EMAIL');
      if (w.reason) return false;
      const line = (l) => w.subject[l] ?? clip(w.body[l], 120);
      const lang = person.language === 'hi' ? 'hi' : 'en';
      await outbox.enqueue({
        to: person.email,
        template: 'event_notice',
        locale: customer ? lang : 'en',
        payload: customer
          ? { subject: line(lang), body: w.body[lang] }
          : { subject: `${line('en')} / ${line('hi')}`, body: `${w.body.en}\n\n----------\n\n${w.body.hi}` },
        dedupeKey: `${key}:${person._id}`,
      });
      return true;
    } catch (err) {
      if (err?.code !== 11000) log('warn', { message: 'notice e-mail not queued', event, error: err?.name });
      return false;
    }
  }

  /** Queues the message for a customer's phones, if the event is switched on for push and the push provider is on. Never throws. */
  async function push({ event, person, link, details, key }) {
    try {
      if (!person?._id) return false;
      if (!(await config.findOne({ _id: 'PROVIDER:PUSH' }))?.enabled) return false;
      const w = await wording(event, 'CUSTOMER', details, person.fullName, 'PUSH');
      if (w.reason) return false;
      const lang = person.language === 'hi' ? 'hi' : 'en';
      const at = clock();
      await db.collection('pushOutbox').insertOne({
        userId: person._id,
        title: clip(w.subject[lang] ?? w.body[lang], 120),
        body: clip(w.body[lang], 500),
        link: link ?? null,
        dedupeKey: `${key}:${person._id}`,
        status: 'PENDING',
        attempts: 0,
        nextAttemptAt: at,
        lockedUntil: null,
        lastError: null,
        createdAt: at,
        purgeAt: new Date(at.getTime() + 2 * 86_400_000),
      });
      return true;
    } catch (err) {
      if (err?.code !== 11000) log('warn', { message: 'push not queued', event, error: err?.name });
      return false;
    }
  }

  async function insert(doc) {
    try {
      await notices.insertOne({ channel: 'IN_APP', readAt: null, createdAt: clock(), ...doc });
      return true;
    } catch (err) {
      if (err?.code === 11000) return false;
      throw err;
    }
  }

  /** Writes one customer notice. Returns { written, reason }. Never throws. */
  async function deliver({ event, customerUserId, link, subjectId, version, details }) {
    try {
      if (!customerUserId) return { written: false, reason: 'NOT_APPLICABLE' };
      const user = await db
        .collection('users')
        .findOne({ _id: customerUserId }, { projection: { fullName: 1, email: 1, emailVerifiedAt: 1, language: 1 } });
      await mail({
        event,
        audience: 'CUSTOMER',
        person: user,
        details,
        name: user?.fullName,
        key: `${event}:${subjectId}:${version}`,
      });
      await push({ event, person: user, link, details, key: `${event}:${subjectId}:${version}` });
      const w = await wording(event, 'CUSTOMER', details, user?.fullName);
      if (w.reason) return { written: false, reason: w.reason };
      const done = await insert({
        customerUserId,
        event,
        ...inbox(w),
        actionUrl: link,
        dedupeKey: `${event}:${subjectId}:${version}`,
      });
      return done ? { written: true } : { written: false, reason: 'DUPLICATE' };
    } catch (err) {
      log('warn', { message: 'in-app notice not written', event, error: err?.name });
      return { written: false, reason: 'ERROR' };
    }
  }

  /** Writes one notice for every active Super Admin and General Manager (the staff audience, PRD 11.4 and 17.5). Never throws. */
  async function deliverStaff({ event, link, subjectId, version, details, customerName, only = null, roles = STAFF }) {
    try {
      if (eventOf(event)?.audience !== 'STAFF') return { written: 0, reason: 'NOT_APPLICABLE' };
      const people = await db
        .collection('users')
        .find(
          {
            principalType: 'MANAGEMENT',
            accountStatus: 'ACTIVE',
            managementRole: { $in: roles },
            ...(only ? { _id: { $in: only } } : {}),
          },
          { projection: { _id: 1, email: 1 } },
        )
        .toArray();
      const key = `${event}:${subjectId}:${version}`;
      for (const p of people) await mail({ event, audience: 'STAFF', person: p, details, name: customerName, key });
      const w = await wording(event, 'STAFF', details, customerName);
      if (w.reason) return { written: 0, reason: w.reason };
      let written = 0;
      for (const p of people) {
        if (await insert({ staffUserId: p._id, event, ...inbox(w), actionUrl: link, dedupeKey: key })) written += 1;
      }
      return { written };
    } catch (err) {
      log('warn', { message: 'staff notice not written', event, error: err?.name });
      return { written: 0, reason: 'ERROR' };
    }
  }

  const oid = (id) => (ObjectId.isValid(id) ? new ObjectId(id) : null);

  return {
    deliver,
    deliverStaff,

    /** An order is waiting for Super Admin or General Manager review (placed, or sent back by an edit). */
    async orderAwaitingReview(id, { version } = {}) {
      const _id = oid(id);
      const o = _id
        ? await db.collection('orders').findOne({ _id }, { projection: { customerUserId: 1, orderNumber: 1, version: 1 } })
        : null;
      if (!o) return { written: 0, reason: 'NOT_FOUND' };
      const c = await db.collection('users').findOne({ _id: o.customerUserId }, { projection: { fullName: 1 } });
      return deliverStaff({
        event: 'ORDER_AWAITING_REVIEW',
        link: WEB.order(String(_id)),
        subjectId: String(_id),
        version: version ?? o.version,
        customerName: c?.fullName,
        details: () => ({ orderNumber: o.orderNumber }),
      });
    },

    /** Cash collected for an order is waiting for a General Manager or Super Admin: to approve it, or to look at a customer's "no". */
    async cashAwaitingDecision(orderId, { entry } = {}) {
      const _id = oid(orderId);
      const o = _id
        ? await db.collection('orders').findOne({ _id }, { projection: { customerUserId: 1, orderNumber: 1, totalPaise: 1 } })
        : null;
      if (!o) return { written: 0, reason: 'NOT_FOUND' };
      const c = await db.collection('users').findOne({ _id: o.customerUserId }, { projection: { fullName: 1 } });
      const approvers = (await db.collection('settings').findOne({ key: 'CASH_POLICY' }))?.value.approvers;
      return deliverStaff({
        ...(approvers && approvers !== 'ANY' ? { roles: [approvers] } : {}),
        event: 'CASH_REQUEST_PENDING',
        link: WEB.order(String(_id)),
        subjectId: String(_id),
        version: entry,
        customerName: c?.fullName,
        details: () => ({ orderNumber: o.orderNumber, amount: rupees(o.totalPaise) }),
      });
    },

    /** A ticket was escalated. `ticketNumber` carries the ticket's subject line: tickets have no number. */
    async ticketEscalated(id, { version } = {}) {
      const _id = oid(id);
      const t = _id ? await db.collection('tickets').findOne({ _id }, { projection: { title: 1, version: 1 } }) : null;
      if (!t) return { written: 0, reason: 'NOT_FOUND' };
      return deliverStaff({
        event: 'TICKET_ESCALATED',
        link: WEB.ticket(String(_id)),
        subjectId: String(_id),
        version: version ?? t.version,
        details: () => ({ ticketNumber: t.title }),
      });
    },

    /** A complaint was escalated. `referenceNumber` is the complaint's own reference. */
    async grievanceEscalated(id, { version } = {}) {
      const _id = oid(id);
      const g = _id ? await db.collection('grievances').findOne({ _id }, { projection: { referenceNumber: 1, version: 1 } }) : null;
      if (!g) return { written: 0, reason: 'NOT_FOUND' };
      return deliverStaff({
        event: 'GRIEVANCE_ESCALATED',
        link: WEB.grievance(String(_id)),
        subjectId: String(_id),
        version: version ?? g.version,
        details: () => ({ referenceNumber: g.referenceNumber }),
      });
    },

    /**
     * The e-mail of a staff account that had not activated was corrected (D-0219). Only the person who sent the first invitation is
     * told, and not when they made the correction themselves. The notice carries the person's name, never either address.
     */
    async staffEmailCorrected(userId, { version, correctedBy } = {}) {
      const _id = oid(userId);
      const target = _id ? await db.collection('users').findOne({ _id }, { projection: { fullName: 1, version: 1 } }) : null;
      if (!target) return { written: 0, reason: 'NOT_FOUND' };
      const first = await db
        .collection('activationClaims')
        .find({ userId: _id, purpose: 'STAFF_INVITE' }, { projection: { issuedBy: 1 } })
        .sort({ createdAt: 1 })
        .limit(1)
        .toArray();
      const inviter = first[0]?.issuedBy ?? null;
      if (!inviter || String(inviter) === String(correctedBy ?? '')) return { written: 0, reason: 'NOT_APPLICABLE' };
      return deliverStaff({
        event: 'STAFF_EMAIL_CORRECTED',
        link: null,
        subjectId: String(_id),
        version: version ?? target.version,
        details: () => ({ staffName: target.fullName ?? '' }),
        only: [inviter],
      });
    },

    /** One stock line is at or below the low-stock threshold. `quantity` is in whole units as text. */
    async lowStock({ balanceId, productName, quantity, episode }) {
      return deliverStaff({
        event: 'LOW_STOCK_ALERT',
        link: WEB.stock(),
        subjectId: String(balanceId),
        version: episode,
        details: (lang) => ({ productName: productName[lang] ?? productName.en, quantity }),
      });
    },

    /** An account decision (ACCOUNT_APPROVED or ACCOUNT_REJECTED). No link: the app opens on the account itself. */
    async account(event, userId, { version } = {}) {
      const _id = oid(userId);
      if (!_id) return { written: false, reason: 'NOT_FOUND' };
      return deliver({ event, customerUserId: _id, link: null, subjectId: String(_id), version: version ?? 0, details: () => ({}) });
    },

    /** A coupon was assigned to these customers. Keyed by the assignment, so a re-assignment after a revoke notifies again. */
    async couponAssigned(couponId, customerIds) {
      const _id = oid(couponId);
      const c = _id ? await db.collection('coupons').findOne({ _id }, { projection: { code: 1, name: 1, validUntil: 1 } }) : null;
      if (!c) return { written: 0, reason: 'NOT_FOUND' };
      const rows = await db
        .collection('couponAssignments')
        .find({ couponId: _id, customerUserId: { $in: customerIds.map(oid).filter(Boolean) }, status: 'ACTIVE' })
        .toArray();
      let written = 0;
      for (const a of rows) {
        const r = await deliver({
          event: 'COUPON_ASSIGNED',
          customerUserId: a.customerUserId,
          link: 'app:/offers',
          subjectId: String(a._id),
          version: 1,
          details: (lang) => ({ couponCode: c.code ?? c.name, expiryDate: c.validUntil ? dateText(c.validUntil, lang) : '' }),
        });
        if (r.written) written += 1;
      }
      return { written };
    },

    /** One assignment of a coupon was taken back. Keyed by the assignment's version, so a later assignment and revoke notify again. The reason is never in the notice. */
    async couponRevoked(assignmentId) {
      const _id = oid(assignmentId);
      const a = _id ? await db.collection('couponAssignments').findOne({ _id }) : null;
      if (!a || a.status !== 'REVOKED') return { written: false, reason: 'NOT_FOUND' };
      const c = await db.collection('coupons').findOne({ _id: a.couponId }, { projection: { code: 1, name: 1 } });
      if (!c) return { written: false, reason: 'NOT_FOUND' };
      return deliver({
        event: 'COUPON_REVOKED',
        customerUserId: a.customerUserId,
        link: 'app:/offers',
        subjectId: String(a._id),
        version: a.version,
        details: () => ({ couponCode: c.code ?? c.name }),
      });
    },

    /** One assignment of a coupon that ends soon. Keyed by the assignment and the end time, so extending the coupon can notify again. */
    async couponExpiring({ assignment, coupon }) {
      return deliver({
        event: 'COUPON_EXPIRING',
        customerUserId: assignment.customerUserId,
        link: 'app:/offers',
        subjectId: String(assignment._id),
        version: new Date(coupon.validUntil).getTime(),
        details: (lang) => ({ couponCode: coupon.code ?? coupon.name, expiryDate: dateText(coupon.validUntil, lang) }),
      });
    },

    /** A refund the provider has made. Keyed by the refund, so each one is told once; the amount is the refund's own. */
    async refunded(refundId) {
      const _id = oid(refundId);
      const r = _id ? await db.collection('refunds').findOne({ _id }, { projection: { orderId: 1, amountPaise: 1, status: 1 } }) : null;
      if (r?.status !== 'PROCESSED') return { written: false, reason: 'NOT_FOUND' };
      const o = await db.collection('orders').findOne({ _id: r.orderId }, { projection: { customerUserId: 1, orderNumber: 1 } });
      if (!o) return { written: false, reason: 'NOT_FOUND' };
      return deliver({
        event: 'PAYMENT_REFUNDED',
        customerUserId: o.customerUserId,
        link: LINK.order(String(o._id)),
        subjectId: String(r._id),
        version: 1,
        details: () => ({ orderNumber: o.orderNumber, amount: rupees(r.amountPaise) }),
      });
    },

    /** `statusKey` names the words for {{status}} (see STATUS_WORDS); defaults to the order's own status. */
    async order(event, id, { version, statusKey, statusText } = {}) {
      const _id = oid(id);
      const o = _id
        ? await db
            .collection('orders')
            .findOne({ _id }, { projection: { customerUserId: 1, orderNumber: 1, status: 1, totalPaise: 1, version: 1 } })
        : null;
      if (!o) return { written: false, reason: 'NOT_FOUND' };
      return deliver({
        event,
        customerUserId: o.customerUserId,
        link: LINK.order(String(_id)),
        subjectId: String(_id),
        version: version ?? o.version,
        details: (lang) => ({
          orderNumber: o.orderNumber,
          amount: rupees(o.totalPaise),
          status: statusText ? statusText(lang) : word(statusKey ?? o.status, lang),
        }),
      });
    },

    /** `statusKey` is REPLIED, RESOLVED or REOPENED. `ticketNumber` carries the ticket's subject: tickets have no number. */
    async ticket(event, id, { version, statusKey } = {}) {
      const _id = oid(id);
      const t = _id ? await db.collection('tickets').findOne({ _id }, { projection: { customerUserId: 1, title: 1, version: 1 } }) : null;
      if (!t?.customerUserId) return { written: false, reason: 'NOT_FOUND' };
      return deliver({
        event,
        customerUserId: t.customerUserId,
        link: LINK.ticket(String(_id)),
        subjectId: String(_id),
        version: version ?? t.version,
        details: (lang) => ({ ticketNumber: t.title, status: word(statusKey, lang) }),
      });
    },

    async grievance(event, id, { version, statusKey } = {}) {
      const _id = oid(id);
      const g = _id
        ? await db
            .collection('grievances')
            .findOne({ _id }, { projection: { customerUserId: 1, referenceNumber: 1, status: 1, version: 1 } })
        : null;
      if (!g?.customerUserId) return { written: false, reason: 'NOT_FOUND' };
      return deliver({
        event,
        customerUserId: g.customerUserId,
        link: LINK.grievance(String(_id)),
        subjectId: String(_id),
        version: version ?? g.version,
        details: (lang) => ({ referenceNumber: g.referenceNumber, status: word(statusKey ?? g.status, lang) }),
      });
    },
  };
}

/**
 * Wraps the order, ticket and grievance services so the change they make also writes the customer's notice. Only the listed
 * operations are wrapped; every result passes through unchanged and a notice problem never reaches the caller.
 */
export function withNotices({
  orders,
  tickets,
  grievances,
  notifier,
  onboarding = null,
  coupons = null,
  staffInvites = null,
  cash = null,
}) {
  const after = (service, name, fn) => {
    const original = service[name].bind(service);
    return async (...args) => {
      const result = await original(...args);
      try {
        await fn(result, ...args);
      } catch {
        // a notice must never change the answer to the real request
      }
      return result;
    };
  };
  const dataOf = (r) => r?.data ?? r?.body ?? null;
  const decided = (event) => (r, args) => {
    // a replayed request returns the same answer; the notice's own repeat key keeps it from being written twice
    const id = args?.id ?? dataOf(r)?.id;
    return notifier.account(event, id, { version: dataOf(r)?.version ?? r?.version });
  };
  // A change by staff that leaves a new total waiting for the customer (PRD 10.5).
  const newTotal = (name) =>
    after(orders, name, async (r) => {
      if (dataOf(r)?.pendingPrice) {
        await notifier.order('ORDER_STATUS_CHANGED', dataOf(r)?.id, { version: dataOf(r)?.version, statusKey: 'NEW_PRICE' });
      }
    });
  const revisions = ['adminEdit', 'reprice', 'setActualQuantity', 'partialFulfilment'].filter((name) => orders[name]);
  return {
    ...(onboarding
      ? {
          onboarding: {
            ...onboarding,
            review: after(onboarding, 'review', (r, args) =>
              decided(args?.operationId === 'post_admin_onboarding_id_reject' ? 'ACCOUNT_REJECTED' : 'ACCOUNT_APPROVED')(r, args),
            ),
          },
        }
      : {}),
    ...(staffInvites
      ? {
          staffInvites: {
            ...staffInvites,
            changeEmail: after(staffInvites, 'changeEmail', (r, args) =>
              notifier.staffEmailCorrected(args?.id, { version: dataOf(r)?.version, correctedBy: args?.actor?.id }),
            ),
          },
        }
      : {}),
    ...(coupons
      ? {
          coupons: {
            ...coupons,
            assign: after(coupons, 'assign', (r, args) => notifier.couponAssigned(args?.id, args?.body?.customerIds ?? [])),
            revoke: after(coupons, 'revoke', (r, args) => notifier.couponRevoked(args?.assignmentId)),
          },
        }
      : {}),
    ...(cash
      ? {
          cash: {
            ...cash,
            // the customer is asked to confirm recorded cash, and told when the payment is confirmed (D-0281)
            record: after(cash, 'record', (r) =>
              notifier.order('CASH_REQUEST_DECIDED', dataOf(r)?.orderId, { statusKey: 'CASH_TO_CONFIRM' }),
            ),
            confirm: after(cash, 'confirm', async (r) => {
              const d = dataOf(r);
              if (d?.status === 'APPROVED') await notifier.order('PAYMENT_CONFIRMED', d.orderId);
              else if (d?.status === 'PENDING_APPROVAL' || d?.status === 'DISPUTED')
                await notifier.cashAwaitingDecision(d.orderId, { entry: `${d.id}:${d.version}` });
            }),
            ...(cash.correct
              ? {
                  correct: after(cash, 'correct', async (r) => {
                    const d = dataOf(r);
                    if (d?.status === 'PENDING_APPROVAL') await notifier.cashAwaitingDecision(d.orderId, { entry: `${d.id}:${d.version}` });
                  }),
                }
              : {}),
            ...(cash.approve ? { approve: after(cash, 'approve', (r) => notifier.order('PAYMENT_CONFIRMED', dataOf(r)?.orderId)) } : {}),
            ...(cash.reject
              ? {
                  reject: after(cash, 'reject', (r) =>
                    notifier.order('CASH_REQUEST_DECIDED', dataOf(r)?.orderId, { statusKey: 'CASH_NOT_ACCEPTED' }),
                  ),
                }
              : {}),
          },
        }
      : {}),
    orders: {
      ...orders,
      ...Object.fromEntries(revisions.map((name) => [name, newTotal(name)])),
      placeOrder: after(orders, 'placeOrder', async (r) => {
        await notifier.order('ORDER_PLACED', dataOf(r)?.id, { version: dataOf(r)?.version });
        if (dataOf(r)?.status === 'PENDING_APPROVAL') await notifier.orderAwaitingReview(dataOf(r)?.id, { version: dataOf(r)?.version });
      }),
      edit: after(orders, 'edit', async (r) => {
        // a customer's edit sends the order back to review (owner ruling): staff are told again
        if (dataOf(r)?.status === 'PENDING_APPROVAL') await notifier.orderAwaitingReview(dataOf(r)?.id, { version: dataOf(r)?.version });
      }),
      // the date the farm set, in the same "order is now ..." notice
      ...(orders.setCollectionDate
        ? {
            setCollectionDate: after(orders, 'setCollectionDate', (r) => {
              const date = dataOf(r)?.collectionDate;
              return notifier.order('ORDER_STATUS_CHANGED', dataOf(r)?.id, {
                version: dataOf(r)?.version,
                statusText: (lang) => collectionText(date, lang),
              });
            }),
          }
        : {}),
      approve: after(orders, 'approve', (r) => notifier.order('ORDER_APPROVED', dataOf(r)?.id, { version: dataOf(r)?.version })),
      reject: after(orders, 'reject', (r) => notifier.order('ORDER_REJECTED', dataOf(r)?.id, { version: dataOf(r)?.version })),
      staffMove: after(orders, 'staffMove', (r, rule) =>
        notifier.order(rule?.to === 'CANCELLED' ? 'ORDER_CANCELLED' : 'ORDER_STATUS_CHANGED', dataOf(r)?.id, {
          version: dataOf(r)?.version,
        }),
      ),
    },
    tickets: {
      ...tickets,
      escalate: after(tickets, 'escalate', (r) => notifier.ticketEscalated(dataOf(r)?.id, { version: dataOf(r)?.version })),
      reply: after(tickets, 'reply', (r) =>
        notifier.ticket('TICKET_UPDATED', dataOf(r)?.id, { version: dataOf(r)?.version, statusKey: 'REPLIED' }),
      ),
      resolve: after(tickets, 'resolve', (r) =>
        notifier.ticket('TICKET_UPDATED', dataOf(r)?.id, { version: dataOf(r)?.version, statusKey: 'RESOLVED' }),
      ),
      reopen: after(tickets, 'reopen', (r) =>
        notifier.ticket('TICKET_UPDATED', dataOf(r)?.id, { version: dataOf(r)?.version, statusKey: 'REOPENED' }),
      ),
    },
    grievances: {
      ...grievances,
      acknowledge: after(grievances, 'acknowledge', (r) =>
        notifier.grievance('GRIEVANCE_UPDATED', dataOf(r)?.id, { version: dataOf(r)?.version, statusKey: 'ACKNOWLEDGED' }),
      ),
      // Staff are told, and so is the customer who raised it (the GRIEVANCE_UPDATED wording with the status words "passed to a senior").
      escalate: after(grievances, 'escalate', async (r) => {
        await notifier.grievanceEscalated(dataOf(r)?.id, { version: dataOf(r)?.version });
        await notifier.grievance('GRIEVANCE_UPDATED', dataOf(r)?.id, { version: dataOf(r)?.version, statusKey: 'ESCALATED' });
      }),
      resolve: after(grievances, 'resolve', (r) =>
        notifier.grievance('GRIEVANCE_UPDATED', dataOf(r)?.id, { version: dataOf(r)?.version, statusKey: 'RESOLVED' }),
      ),
    },
  };
}
