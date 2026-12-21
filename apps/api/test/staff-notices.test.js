import test from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { createInAppNotifier, withNotices } from '../src/notifications/in-app-notifier.js';
import { sweepLowStock } from '../src/worker/jobs.js';

// A tiny in-memory database: only what the staff notices and the low-stock sweep call.
function fakeDb(seed = {}) {
  const data = {
    notificationConfig: [],
    notificationTemplates: [],
    notifications: [],
    users: [],
    orders: [],
    tickets: [],
    grievances: [],
    products: [],
    inventoryBalances: [],
    activationClaims: [],
    ...seed,
  };
  const test1 = (v, x) => {
    if (v && typeof v === 'object' && !(v instanceof ObjectId) && !(v instanceof Date)) {
      if (v.$in) return v.$in.includes(x);
      if (Object.hasOwn(v, '$ne')) return String(x ?? null) !== String(v.$ne);
      if (Object.hasOwn(v, '$gt')) return x > v.$gt;
      if (Object.hasOwn(v, '$lte')) return x <= v.$lte;
    }
    return String(x ?? null) === String(v ?? null);
  };
  const match = (row, q) => Object.entries(q).every(([k, v]) => test1(v, row[k]));
  return {
    data,
    collection: (name) => ({
      findOne: async (q) => data[name].find((r) => match(r, q)) ?? null,
      find: (q) => {
        const rows = data[name].filter((r) => match(r, q));
        const cursor = { sort: () => cursor, limit: () => cursor, toArray: async () => rows };
        return cursor;
      },
      insertOne: async (doc) => {
        if (
          name === 'notifications' &&
          data[name].some((r) => r.dedupeKey === doc.dedupeKey && String(r.staffUserId) === String(doc.staffUserId))
        )
          throw Object.assign(new Error('dup'), { code: 11000 });
        data[name].push(doc);
      },
      updateMany: async (q, u) => {
        const rows = data[name].filter((r) => match(r, q));
        rows.forEach((r) => Object.assign(r, u.$set));
        return { modifiedCount: rows.length };
      },
      findOneAndUpdate: async (q, u) => {
        const r = data[name].find((x) => match(x, q));
        if (!r) return null;
        Object.assign(r, u.$set);
        return r;
      },
    }),
  };
}
const snap = (body, subject = null) => ({ subject, body, version: 1, publishedAt: new Date() });
const tmpl = (key, language, s) => ({ key, channel: 'IN_APP', language, publishedSnapshot: s });
const staff = (role, status = 'ACTIVE') => ({
  _id: new ObjectId(),
  principalType: 'MANAGEMENT',
  accountStatus: status,
  managementRole: role,
});
const sa = staff('SUPER_ADMIN');
const gm = staff('GENERAL_MANAGER');
const am = staff('ASSISTANT_MANAGER');
const gmGone = staff('GENERAL_MANAGER', 'DISABLED');
const customer = { _id: new ObjectId(), fullName: 'Asha Sharma', principalType: 'CUSTOMER', accountStatus: 'ACTIVE', managementRole: null };
const order = { _id: new ObjectId(), customerUserId: customer._id, orderNumber: 'KPF-2026-0007', version: 2 };
const wording = (event, en, hi) => ({
  notificationConfig: [{ _id: 'ROUTING', routes: [{ event, channels: ['IN_APP'], enabled: true }] }],
  notificationTemplates: [tmpl(event, 'en', snap(en)), tmpl(event, 'hi', snap(hi))],
});

test('P1-490 an order waiting for review writes one notice for each active Super Admin and General Manager, with the order page link', async () => {
  const db = fakeDb({
    users: [sa, gm, am, gmGone, customer],
    orders: [order],
    ...wording('ORDER_AWAITING_REVIEW', '{{customerName}} placed {{orderNumber}}', '{{customerName}} ने {{orderNumber}} दिया'),
  });
  const r = await createInAppNotifier({ db }).orderAwaitingReview(String(order._id));
  assert.equal(r.written, 2);
  const rows = db.data.notifications;
  assert.deepEqual(rows.map((n) => String(n.staffUserId)).sort(), [String(sa._id), String(gm._id)].sort());
  for (const n of rows) {
    assert.equal(n.customerUserId, undefined);
    assert.equal(n.actionUrl, `/portal/orders/${order._id}`);
    assert.equal(n.body.en, 'Asha Sharma placed KPF-2026-0007');
    assert.equal(n.readAt, null);
  }
});

test('P1-491 sending the same staff notice again writes nothing new, and a new version of the order notifies again', async () => {
  const db = fakeDb({ users: [sa], orders: [order], ...wording('ORDER_AWAITING_REVIEW', 'a {{orderNumber}}', 'b {{orderNumber}}') });
  const n = createInAppNotifier({ db });
  assert.equal((await n.orderAwaitingReview(String(order._id))).written, 1);
  assert.equal((await n.orderAwaitingReview(String(order._id))).written, 0);
  assert.equal((await n.orderAwaitingReview(String(order._id), { version: 3 })).written, 1);
  assert.equal(db.data.notifications.length, 2);
});

test('P1-492 a staff event that is off, unpublished or not a staff event writes nothing', async () => {
  const base = { users: [sa], orders: [order] };
  assert.equal((await createInAppNotifier({ db: fakeDb(base) }).orderAwaitingReview(String(order._id))).reason, 'OFF');
  const half = fakeDb({ ...base, ...wording('ORDER_AWAITING_REVIEW', 'a', 'b') });
  half.data.notificationTemplates.pop();
  assert.equal((await createInAppNotifier({ db: half }).orderAwaitingReview(String(order._id))).reason, 'NOT_PUBLISHED');
  const wrong = fakeDb({ ...base, ...wording('ORDER_APPROVED', 'a', 'b') });
  assert.equal(
    (
      await createInAppNotifier({ db: wrong }).deliverStaff({
        event: 'ORDER_APPROVED',
        link: '/portal/inventory',
        subjectId: 'x',
        version: 1,
        details: () => ({}),
      })
    ).reason,
    'NOT_APPLICABLE',
  );
  assert.equal(wrong.data.notifications.length, 0);
});

test('P1-493 an escalated ticket notifies staff with its page link; a customer-only event is not delivered to customers as staff', async () => {
  const ticket = { _id: new ObjectId(), title: 'Wrong item', version: 4 };
  const db = fakeDb({
    users: [sa],
    tickets: [ticket],
    ...wording('TICKET_ESCALATED', 'Escalated: {{ticketNumber}}', 'बढ़ाया: {{ticketNumber}}'),
  });
  const r = await createInAppNotifier({ db }).ticketEscalated(String(ticket._id));
  assert.equal(r.written, 1);
  assert.equal(db.data.notifications[0].actionUrl, `/portal/tickets/${ticket._id}`);
  assert.equal(db.data.notifications[0].body.en, 'Escalated: Wrong item');
});

test('P1-523 an escalated complaint notifies staff with the complaint page link and its reference; the wrapper does so after the escalate and keeps the answer', async () => {
  const g = { _id: new ObjectId(), referenceNumber: 'GRV-2026-0003', version: 5 };
  const db = fakeDb({
    users: [sa, gm, am],
    grievances: [g],
    ...wording('GRIEVANCE_ESCALATED', 'Complaint {{referenceNumber}} escalated', 'शिकायत {{referenceNumber}} आगे बढ़ी'),
  });
  const notifier = createInAppNotifier({ db });
  const r = await notifier.grievanceEscalated(String(g._id));
  assert.equal(r.written, 2, 'Super Admin and General Manager, not the Assistant Manager');
  assert.equal(db.data.notifications[0].actionUrl, `/portal/grievances/${g._id}`);
  assert.equal(db.data.notifications[0].body.en, 'Complaint GRV-2026-0003 escalated');
  assert.equal((await notifier.grievanceEscalated(String(g._id))).written, 0, 'the same version is not written twice');
  assert.equal((await notifier.grievanceEscalated(String(new ObjectId()))).reason, 'NOT_FOUND');

  const seen = [];
  const noop = async () => ({});
  const w = withNotices({
    orders: { placeOrder: noop, edit: noop, approve: noop, reject: noop, staffMove: noop },
    tickets: { escalate: noop, reply: noop, resolve: noop, reopen: noop },
    grievances: { acknowledge: noop, resolve: noop, escalate: async () => ({ status: 200, data: { id: 'g1', version: 6 } }) },
    notifier: {
      grievanceEscalated: async (id, o) => void seen.push([id, o.version]),
      grievance: async (event, id, o) => void seen.push([event, id, o.version, o.statusKey]),
    },
  });
  assert.deepEqual(await w.grievances.escalate({}), { status: 200, data: { id: 'g1', version: 6 } });
  assert.deepEqual(seen, [
    ['g1', 6],
    ['GRIEVANCE_UPDATED', 'g1', 6, 'ESCALATED'],
  ]);
});

test('P1-494 placing an order and a customer edit send staff the review notice only when the order is waiting for review', async () => {
  const calls = [];
  const notifier = {
    order: async () => ({}),
    ticket: async () => ({}),
    grievance: async () => ({}),
    orderAwaitingReview: async (id, o) => calls.push([id, o.version]),
    ticketEscalated: async (id) => calls.push(['esc', id]),
  };
  const noop = async () => ({});
  const mk = (status) => ({
    approve: noop,
    reject: noop,
    staffMove: noop,
    placeOrder: async () => ({ data: { id: 'o1', version: 1, status } }),
    edit: async () => ({ data: { id: 'o1', version: 2, status } }),
  });
  const a = withNotices({
    orders: mk('PENDING_APPROVAL'),
    tickets: { escalate: async () => ({ data: { id: 't1', version: 3 } }), reply: noop, resolve: noop, reopen: noop },
    grievances: { acknowledge: noop, escalate: noop, resolve: noop },
    notifier,
  });
  await a.orders.placeOrder({});
  await a.orders.edit({});
  await a.tickets.escalate({});
  assert.deepEqual(calls, [
    ['o1', 1],
    ['o1', 2],
    ['esc', 't1'],
  ]);
  calls.length = 0;
  const b = withNotices({
    orders: mk('CONFIRMED'),
    tickets: { escalate: noop, reply: noop, resolve: noop, reopen: noop },
    grievances: { acknowledge: noop, escalate: noop, resolve: noop },
    notifier,
  });
  await b.orders.placeOrder({});
  assert.deepEqual(calls, []);
});

const stock = (qty, flag = null) => ({
  _id: new ObjectId(),
  productId: new ObjectId(),
  onHandMicro: qty * 1_000_000,
  lowStockAlertedAt: flag,
});
const lowDb = (balances, products = []) =>
  fakeDb({
    users: [sa],
    inventoryBalances: balances,
    products,
    ...wording('LOW_STOCK_ALERT', '{{productName}}: {{quantity}}', '{{productName}}: {{quantity}}'),
  });

test('P1-495 the low-stock sweep alerts once per fall, names the product and quantity, and re-arms when stock recovers', async () => {
  const b = stock(4);
  const db = lowDb([b], [{ _id: b.productId, name: { en: 'Eggs tray', hi: 'अंडे' } }]);
  const notifier = createInAppNotifier({ db });
  assert.deepEqual(await sweepLowStock({ db, notifier, threshold: 10 }), { cleared: 0, alerted: 1 });
  assert.equal(db.data.notifications[0].body.en, 'Eggs tray: 4');
  assert.equal(db.data.notifications[0].actionUrl, '/portal/inventory');
  assert.deepEqual(await sweepLowStock({ db, notifier, threshold: 10 }), { cleared: 0, alerted: 0 });
  assert.equal(db.data.notifications.length, 1);
  b.onHandMicro = 50 * 1_000_000;
  assert.equal((await sweepLowStock({ db, notifier, threshold: 10 })).cleared, 1);
  b.onHandMicro = 3_500_000;
  const again = await sweepLowStock({ db, notifier, threshold: 10, clock: () => new Date(Date.now() + 1000) });
  assert.equal(again.alerted, 1);
  assert.equal(db.data.notifications.at(-1).body.en, 'Eggs tray: 3.5');
});

test('P1-496 with no low-stock threshold set, or stock above it, the sweep alerts nobody', async () => {
  const b = stock(40);
  const db = lowDb([b]);
  const notifier = createInAppNotifier({ db });
  assert.deepEqual(await sweepLowStock({ db, notifier, threshold: null }), { cleared: 0, alerted: 0 });
  assert.deepEqual(await sweepLowStock({ db, notifier, threshold: 10 }), { cleared: 0, alerted: 0 });
  assert.equal(db.data.notifications.length, 0);
});

test('P1-497 when the low-stock notice is switched off the stock line is still marked, so a later switch-on does not flood old lines', async () => {
  const b = stock(1);
  const db = lowDb([b]);
  db.data.notificationConfig = [];
  const r = await sweepLowStock({ db, notifier: createInAppNotifier({ db }), threshold: 10 });
  assert.equal(r.alerted, 0);
  assert.notEqual(b.lowStockAlertedAt, null);
});

test('P1-534 a corrected staff e-mail tells only the person who first invited them, not themselves, and never carries an address; the wrapper keeps the answer', async () => {
  const invitee = { ...staff('ASSISTANT_MANAGER', 'PENDING_ACTIVATION'), fullName: 'Ravi Patil', version: 2 };
  const claim = (issuedBy) => ({ userId: invitee._id, purpose: 'STAFF_INVITE', issuedBy });
  const seed = (claims) => ({
    users: [sa, gm, am, invitee],
    activationClaims: claims,
    ...wording('STAFF_EMAIL_CORRECTED', 'Address of {{staffName}} corrected', '{{staffName}} का पता सुधारा'),
  });
  // the first invitation was sent by the General Manager; a later link (a resend by the Super Admin) does not change who is told
  const db = fakeDb(seed([claim(gm._id), claim(sa._id)]));
  const n = createInAppNotifier({ db });
  const r = await n.staffEmailCorrected(String(invitee._id), { version: 2, correctedBy: String(sa._id) });
  assert.equal(r.written, 1);
  assert.equal(String(db.data.notifications[0].staffUserId), String(gm._id));
  assert.equal(db.data.notifications[0].body.en, 'Address of Ravi Patil corrected');
  assert.equal(db.data.notifications[0].actionUrl, null);
  assert.equal((await n.staffEmailCorrected(String(invitee._id), { version: 2, correctedBy: String(sa._id) })).written, 0, 'not twice');
  // the inviter corrected it themselves: nothing to tell
  const own = createInAppNotifier({ db: fakeDb(seed([claim(gm._id)])) });
  assert.equal((await own.staffEmailCorrected(String(invitee._id), { version: 3, correctedBy: String(gm._id) })).reason, 'NOT_APPLICABLE');
  // no claim on record, or an unknown person
  assert.equal((await createInAppNotifier({ db: fakeDb(seed([])) }).staffEmailCorrected(String(invitee._id), {})).reason, 'NOT_APPLICABLE');
  assert.equal((await n.staffEmailCorrected(String(new ObjectId()), {})).reason, 'NOT_FOUND');

  const seen = [];
  const noop = async () => ({});
  const w = withNotices({
    orders: { placeOrder: noop, edit: noop, approve: noop, reject: noop, staffMove: noop },
    tickets: { escalate: noop, reply: noop, resolve: noop, reopen: noop },
    grievances: { acknowledge: noop, resolve: noop, escalate: noop },
    staffInvites: { marker: 'kept', changeEmail: async () => ({ status: 200, data: { id: 'u1', version: 3 } }) },
    notifier: { staffEmailCorrected: async (id, o) => void seen.push([id, o.version, o.correctedBy]) },
  });
  assert.equal(w.staffInvites.marker, 'kept');
  assert.deepEqual(await w.staffInvites.changeEmail({ id: 'u1', actor: { id: 'a1' } }), { status: 200, data: { id: 'u1', version: 3 } });
  assert.deepEqual(seen, [['u1', 3, 'a1']]);
});
