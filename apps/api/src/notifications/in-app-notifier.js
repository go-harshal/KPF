// Writes a customer's in-app notice when their order, ticket or complaint changes (D-0202, D-0204).
// The wording and on/off switch are the Super Admin's: a notice is written only when the event is switched on for IN_APP in the routing
// table and the IN_APP text is published in both languages. With nothing set up, nothing is written and no wording of ours is used.
// A notice is best effort and written after the change has committed, so it can never block or undo an order, ticket or complaint
// change; a failure is logged and swallowed. The same change never writes twice (dedupe key event:subject:version).
import { ObjectId } from 'mongodb';
import { eventOf } from './events.js';

const LANGS = ['en', 'hi'];
// The link forms the contract allows (draft.46). Built here from an id the server itself holds, never from request text.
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
});
const word = (key, lang) =>
  STATUS_WORDS[key]?.[lang] ??
  String(key ?? '')
    .toLowerCase()
    .replaceAll('_', ' ');
const rupees = (paise) => `₹${(Number(paise) / 100).toFixed(2)}`;
const fill = (text, values) =>
  String(text).replace(/\{\{([^{}]*)\}\}/g, (_, name) => (values[name] === undefined ? '' : String(values[name])));
const clip = (text, n) => (text.length <= n ? text : `${text.slice(0, n - 1)}…`);

export function createInAppNotifier({ db, clock = () => new Date(), log = () => {} }) {
  const config = db.collection('notificationConfig');
  const templates = db.collection('notificationTemplates');
  const notices = db.collection('notifications');

  /** Writes one notice. Returns { written, reason }. Never throws. */
  async function deliver({ event, customerUserId, link, subjectId, version, details }) {
    try {
      const ev = eventOf(event);
      if (!ev || ev.audience !== 'CUSTOMER' || !customerUserId) return { written: false, reason: 'NOT_APPLICABLE' };
      const route = ((await config.findOne({ _id: 'ROUTING' }))?.routes ?? []).find((r) => r.event === event);
      if (!route?.enabled || !route.channels.includes('IN_APP')) return { written: false, reason: 'OFF' };
      const rows = await templates.find({ key: event, channel: 'IN_APP', language: { $in: LANGS } }).toArray();
      const snap = Object.fromEntries(rows.map((r) => [r.language, r.publishedSnapshot]));
      if (!snap.en || !snap.hi) return { written: false, reason: 'NOT_PUBLISHED' };
      const user = await db.collection('users').findOne({ _id: customerUserId }, { projection: { fullName: 1 } });
      const title = {};
      const body = {};
      for (const lang of LANGS) {
        const values = { customerName: user?.fullName ?? '', ...details(lang) };
        const allowed = Object.fromEntries(ev.placeholders.map((p) => [p, values[p]]));
        const text = fill(snap[lang].body, allowed);
        if (snap[lang].subject) {
          title[lang] = clip(fill(snap[lang].subject, allowed), 500);
          body[lang] = clip(text, 500);
        } else {
          title[lang] = clip(text, 120);
          body[lang] = clip(text, 500);
        }
      }
      await notices.insertOne({
        customerUserId,
        event,
        title,
        body,
        channel: 'IN_APP',
        actionUrl: link,
        readAt: null,
        dedupeKey: `${event}:${subjectId}:${version}`,
        createdAt: clock(),
      });
      return { written: true };
    } catch (err) {
      if (err?.code === 11000) return { written: false, reason: 'DUPLICATE' };
      log('warn', 'in-app notice not written', { event, error: err?.message });
      return { written: false, reason: 'ERROR' };
    }
  }

  const oid = (id) => (ObjectId.isValid(id) ? new ObjectId(id) : null);

  return {
    deliver,

    /** `statusKey` names the words for {{status}} (see STATUS_WORDS); defaults to the order's own status. */
    async order(event, id, { version, statusKey } = {}) {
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
        details: (lang) => ({ orderNumber: o.orderNumber, amount: rupees(o.totalPaise), status: word(statusKey ?? o.status, lang) }),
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
export function withNotices({ orders, tickets, grievances, notifier }) {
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
  return {
    orders: {
      ...orders,
      placeOrder: after(orders, 'placeOrder', (r) => notifier.order('ORDER_PLACED', dataOf(r)?.id, { version: dataOf(r)?.version })),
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
      resolve: after(grievances, 'resolve', (r) =>
        notifier.grievance('GRIEVANCE_UPDATED', dataOf(r)?.id, { version: dataOf(r)?.version, statusKey: 'RESOLVED' }),
      ),
    },
  };
}
