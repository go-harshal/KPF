import test from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { createInAppNotifier, withNotices, STATUS_WORDS } from '../src/notifications/in-app-notifier.js';
import { EVENTS } from '../src/notifications/events.js';

// A tiny in-memory database: only what the notifier calls.
function fakeDb(seed = {}) {
  const data = {
    notificationConfig: [],
    notificationTemplates: [],
    notifications: [],
    users: [],
    orders: [],
    tickets: [],
    grievances: [],
    ...seed,
  };
  const match = (row, q) =>
    Object.entries(q).every(([k, v]) => (v && typeof v === 'object' && v.$in ? v.$in.includes(row[k]) : String(row[k]) === String(v)));
  return {
    data,
    collection: (name) => ({
      findOne: async (q) => data[name].find((r) => match(r, q)) ?? null,
      find: (q) => ({ toArray: async () => data[name].filter((r) => match(r, q)) }),
      insertOne: async (doc) => {
        if (
          name === 'notifications' &&
          data[name].some((r) => r.dedupeKey === doc.dedupeKey && String(r.customerUserId) === String(doc.customerUserId))
        )
          throw Object.assign(new Error('dup'), { code: 11000 });
        data[name].push(doc);
      },
    }),
  };
}
const snap = (body, subject = null) => ({ subject, body, version: 2, publishedAt: new Date() });
const tmpl = (key, language, s) => ({ key, channel: 'IN_APP', language, publishedSnapshot: s });
const user = { _id: new ObjectId(), fullName: 'Asha Sharma' };
const order = {
  _id: new ObjectId(),
  customerUserId: user._id,
  orderNumber: 'KPF-2026-0001',
  status: 'CONFIRMED',
  totalPaise: 123450,
  version: 3,
};
const on = (event) => ({ _id: 'ROUTING', routes: [{ event, channels: ['IN_APP'], enabled: true }] });
const ready = (event = 'ORDER_STATUS_CHANGED') =>
  fakeDb({
    users: [user],
    orders: [order],
    notificationConfig: [on(event)],
    notificationTemplates: [
      tmpl(event, 'en', snap('Hi {{customerName}}, order {{orderNumber}}: {{status}}', 'Order update')),
      tmpl(event, 'hi', snap('नमस्ते {{customerName}}, {{orderNumber}}: {{status}}', 'ऑर्डर')),
    ],
  });

test('with nothing set up, no notice is written and no wording of ours is used', async () => {
  const db = fakeDb({ users: [user], orders: [order] });
  const r = await createInAppNotifier({ db }).order('ORDER_STATUS_CHANGED', String(order._id));
  assert.deepEqual(r, { written: false, reason: 'OFF' });
  assert.equal(db.data.notifications.length, 0);
});

test('an event switched on for e-mail only, or switched off, writes nothing', async () => {
  for (const route of [
    { event: 'ORDER_STATUS_CHANGED', channels: ['EMAIL'], enabled: true },
    { event: 'ORDER_STATUS_CHANGED', channels: ['IN_APP'], enabled: false },
  ]) {
    const db = ready();
    db.data.notificationConfig = [{ _id: 'ROUTING', routes: [route] }];
    assert.equal((await createInAppNotifier({ db }).order('ORDER_STATUS_CHANGED', String(order._id))).reason, 'OFF');
  }
});

test('a missing or unpublished language writes nothing', async () => {
  const db = ready();
  db.data.notificationTemplates = db.data.notificationTemplates.slice(0, 1);
  assert.equal((await createInAppNotifier({ db }).order('ORDER_STATUS_CHANGED', String(order._id))).reason, 'NOT_PUBLISHED');
  const draft = ready();
  draft.data.notificationTemplates[1].publishedSnapshot = null;
  assert.equal((await createInAppNotifier({ db: draft }).order('ORDER_STATUS_CHANGED', String(order._id))).reason, 'NOT_PUBLISHED');
});

test('a set-up event writes the notice in both languages with the order link and only the allowed details', async () => {
  const db = ready();
  const r = await createInAppNotifier({ db, clock: () => new Date('2026-12-21T10:00:00Z') }).order(
    'ORDER_STATUS_CHANGED',
    String(order._id),
  );
  assert.equal(r.written, true);
  const n = db.data.notifications[0];
  assert.equal(String(n.customerUserId), String(user._id));
  assert.equal(n.channel, 'IN_APP');
  assert.equal(n.readAt, null);
  assert.equal(n.actionUrl, `app:/orders/${order._id}`);
  assert.match(n.actionUrl, /^app:\/orders\/[A-Za-z0-9_-]{1,64}$/);
  assert.deepEqual(n.title, { en: 'Order update', hi: 'ऑर्डर' });
  assert.equal(n.body.en, 'Hi Asha Sharma, order KPF-2026-0001: approved');
  assert.equal(n.body.hi, 'नमस्ते Asha Sharma, KPF-2026-0001: स्वीकृत');
  assert.equal(n.dedupeKey, `ORDER_STATUS_CHANGED:${order._id}:3`);
});

test('the approved-order notice can carry the amount in rupees', async () => {
  const db = ready('ORDER_APPROVED');
  db.data.notificationTemplates = [
    tmpl('ORDER_APPROVED', 'en', snap('Pay {{amount}}')),
    tmpl('ORDER_APPROVED', 'hi', snap('दें {{amount}}')),
  ];
  await createInAppNotifier({ db }).order('ORDER_APPROVED', String(order._id));
  assert.equal(db.data.notifications[0].body.en, 'Pay ₹1234.50');
});

test('a template with no subject uses its text as the title; a placeholder the event does not allow stays empty', async () => {
  const db = ready();
  db.data.notificationTemplates = [
    tmpl('ORDER_STATUS_CHANGED', 'en', snap('Order {{orderNumber}} {{couponCode}}')),
    tmpl('ORDER_STATUS_CHANGED', 'hi', snap('ऑर्डर {{orderNumber}}')),
  ];
  await createInAppNotifier({ db }).order('ORDER_STATUS_CHANGED', String(order._id));
  assert.equal(db.data.notifications[0].title.en, 'Order KPF-2026-0001 ');
  assert.equal(db.data.notifications[0].body.en, 'Order KPF-2026-0001 ');
});

test('the same change never writes twice; a later change does', async () => {
  const db = ready();
  const n = createInAppNotifier({ db });
  await n.order('ORDER_STATUS_CHANGED', String(order._id), { version: 3 });
  assert.equal((await n.order('ORDER_STATUS_CHANGED', String(order._id), { version: 3 })).reason, 'DUPLICATE');
  assert.equal((await n.order('ORDER_STATUS_CHANGED', String(order._id), { version: 4 })).written, true);
  assert.equal(db.data.notifications.length, 2);
});

test('tickets and complaints link to their own page; a ticket with no customer is skipped', async () => {
  const t = { _id: new ObjectId(), customerUserId: user._id, title: 'Wrong weight', version: 2 };
  const g = { _id: new ObjectId(), customerUserId: user._id, referenceNumber: 'GRV-00000001', status: 'ACKNOWLEDGED', version: 2 };
  const db = fakeDb({
    users: [user],
    tickets: [t, { _id: new ObjectId(), title: 'Internal', version: 1 }],
    grievances: [g],
    notificationConfig: [
      {
        _id: 'ROUTING',
        routes: [
          { event: 'TICKET_UPDATED', channels: ['IN_APP'], enabled: true },
          { event: 'GRIEVANCE_UPDATED', channels: ['IN_APP'], enabled: true },
        ],
      },
    ],
    notificationTemplates: [
      tmpl('TICKET_UPDATED', 'en', snap('{{ticketNumber}} is {{status}}')),
      tmpl('TICKET_UPDATED', 'hi', snap('{{ticketNumber}} {{status}}')),
      tmpl('GRIEVANCE_UPDATED', 'en', snap('{{referenceNumber}} is {{status}}')),
      tmpl('GRIEVANCE_UPDATED', 'hi', snap('{{referenceNumber}} {{status}}')),
    ],
  });
  const n = createInAppNotifier({ db });
  await n.ticket('TICKET_UPDATED', String(t._id), { statusKey: 'REPLIED' });
  await n.grievance('GRIEVANCE_UPDATED', String(g._id), { statusKey: 'RESOLVED' });
  assert.equal(db.data.notifications[0].actionUrl, `app:/tickets/${t._id}`);
  assert.equal(db.data.notifications[0].body.en, 'Wrong weight is we have replied');
  assert.equal(db.data.notifications[1].actionUrl, `app:/grievances/${g._id}`);
  assert.equal(db.data.notifications[1].body.hi, 'GRV-00000001 हल हो गया');
  assert.equal((await n.ticket('TICKET_UPDATED', String(db.data.tickets[1]._id), {})).reason, 'NOT_FOUND');
  // an escalated complaint tells the customer it was passed to a senior, in both languages
  await n.grievance('GRIEVANCE_UPDATED', String(g._id), { version: 3, statusKey: 'ESCALATED' });
  assert.equal(db.data.notifications[2].body.en, 'GRV-00000001 is passed to a senior');
  assert.equal(db.data.notifications[2].body.hi, 'GRV-00000001 वरिष्ठ को भेजा गया');
});

test('a staff event, an unknown event or a bad id writes nothing and never throws', async () => {
  const db = ready();
  const n = createInAppNotifier({ db });
  assert.equal(
    (
      await n.deliver({
        event: 'LOW_STOCK_ALERT',
        customerUserId: user._id,
        link: 'app:/orders',
        subjectId: 'x',
        version: 1,
        details: () => ({}),
      })
    ).reason,
    'NOT_APPLICABLE',
  );
  assert.equal(
    (await n.deliver({ event: 'NOPE', customerUserId: user._id, link: 'app:/orders', subjectId: 'x', version: 1, details: () => ({}) }))
      .reason,
    'NOT_APPLICABLE',
  );
  assert.equal((await n.order('ORDER_STATUS_CHANGED', 'not-an-id')).reason, 'NOT_FOUND');
  const broken = createInAppNotifier({
    db: {
      collection: () => ({
        findOne: async () => {
          throw new Error('db down');
        },
      }),
    },
    log: () => {},
  });
  assert.equal(
    (
      await broken.deliver({
        event: 'ORDER_STATUS_CHANGED',
        customerUserId: user._id,
        link: 'app:/orders',
        subjectId: 'x',
        version: 1,
        details: () => ({}),
      })
    ).reason,
    'ERROR',
  );
});

test('wrapped services return exactly what the real ones return, call the right event, and survive a notice failure', async () => {
  const calls = [];
  const notifier = {
    order: async (e, id, o) => void calls.push(['order', e, id, o.version]),
    ticket: async (e, id, o) => void calls.push(['ticket', e, id, o.statusKey]),
    grievance: async (e, id, o) => void calls.push(['grievance', e, id, o.statusKey]),
    orderAwaitingReview: async () => {},
    ticketEscalated: async () => {},
  };
  const orders = {
    marker: 'kept',
    placeOrder: async () => ({ status: 201, data: { id: 'o1', version: 1 } }),
    approve: async () => ({ status: 200, data: { id: 'o1', version: 2 } }),
    reject: async () => ({ status: 200, data: { id: 'o1', version: 2 } }),
    staffMove: async () => ({ status: 200, data: { id: 'o1', version: 5 } }),
    edit: async () => ({ status: 200, data: { id: 'o1', version: 6 } }),
  };
  const tickets = {
    reply: async () => ({ data: { id: 't1', version: 2 } }),
    resolve: async () => ({ data: { id: 't1' } }),
    reopen: async () => ({ data: { id: 't1' } }),
    escalate: async () => ({ data: { id: 't1' } }),
    other: async () => 'x',
  };
  const grievances = {
    acknowledge: async () => ({ data: { id: 'g1' } }),
    resolve: async () => ({ data: { id: 'g1' } }),
    escalate: async () => ({ data: { id: 'g1' } }),
  };
  const w = withNotices({ orders, tickets, grievances, notifier });
  assert.equal(w.orders.marker, 'kept');
  assert.deepEqual(await w.orders.placeOrder(), { status: 201, data: { id: 'o1', version: 1 } });
  await w.orders.approve();
  await w.orders.reject();
  await w.orders.staffMove({ to: 'CANCELLED' });
  await w.orders.staffMove({ to: 'READY_FOR_PICKUP' });
  await w.tickets.reply();
  await w.tickets.resolve();
  await w.tickets.reopen();
  await w.grievances.acknowledge();
  await w.grievances.resolve();
  assert.equal(await w.tickets.other(), 'x');
  assert.deepEqual(
    calls.map((c) => `${c[0]}:${c[1]}`),
    [
      'order:ORDER_PLACED',
      'order:ORDER_APPROVED',
      'order:ORDER_REJECTED',
      'order:ORDER_CANCELLED',
      'order:ORDER_STATUS_CHANGED',
      'ticket:TICKET_UPDATED',
      'ticket:TICKET_UPDATED',
      'ticket:TICKET_UPDATED',
      'grievance:GRIEVANCE_UPDATED',
      'grievance:GRIEVANCE_UPDATED',
    ],
  );
  assert.deepEqual(
    calls.slice(5, 8).map((c) => c[3]),
    ['REPLIED', 'RESOLVED', 'REOPENED'],
  );
  const bad = withNotices({
    orders,
    tickets,
    grievances,
    notifier: {
      order: async () => {
        throw new Error('x');
      },
    },
  });
  assert.deepEqual(await bad.orders.approve(), { status: 200, data: { id: 'o1', version: 2 } });
  const failing = withNotices({
    orders: {
      ...orders,
      approve: async () => {
        throw Object.assign(new Error('refused'), { status: 409 });
      },
    },
    tickets,
    grievances,
    notifier,
  });
  await assert.rejects(() => failing.orders.approve(), /refused/);
  assert.equal(calls.length, 10);
});

test('every customer event has words for the statuses the notifier sends, in both languages', () => {
  for (const k of [
    'CONFIRMED',
    'PROCESSING',
    'READY_FOR_PICKUP',
    'COLLECTED',
    'COMPLETED',
    'CANCELLED',
    'ON_HOLD',
    'REPLIED',
    'RESOLVED',
    'REOPENED',
    'ACKNOWLEDGED',
  ]) {
    assert.ok(STATUS_WORDS[k].en && STATUS_WORDS[k].hi, k);
  }
  assert.ok(EVENTS.some((e) => e.key === 'GRIEVANCE_UPDATED' && e.audience === 'CUSTOMER'));
});

test('recorded cash asks the customer to confirm; only a confirmed payment says it is confirmed (D-0281)', async () => {
  const calls = [];
  const notifier = { order: async (...args) => calls.push(args) };
  const cash = {
    record: async () => ({ status: 201, data: { id: 'c1', orderId: 'o1' } }),
    confirm: async (args) => ({ status: 200, data: { id: 'c1', orderId: 'o1', status: args.status } }),
    list: () => 'untouched',
  };
  const services = { placeOrder() {}, edit() {}, approve() {}, reject() {}, staffMove() {} };
  const staffDesk = { escalate() {}, reply() {}, resolve() {}, reopen() {} };
  const complaints = { acknowledge() {}, escalate() {}, resolve() {} };
  assert.equal(withNotices({ orders: services, tickets: staffDesk, grievances: complaints, notifier }).cash, undefined);
  const wrapped = withNotices({ orders: services, tickets: staffDesk, grievances: complaints, notifier, cash });
  await wrapped.cash.record({});
  await wrapped.cash.confirm({ status: 'DISPUTED' });
  await wrapped.cash.confirm({ status: 'APPROVED' });
  assert.equal(wrapped.cash.list(), 'untouched');
  assert.deepEqual(calls, [
    ['CASH_REQUEST_DECIDED', 'o1', { statusKey: 'CASH_TO_CONFIRM' }],
    ['PAYMENT_CONFIRMED', 'o1'],
  ]);
  assert.equal(STATUS_WORDS.CASH_TO_CONFIRM.en, 'recorded, please confirm it');
});

test('a staff change that leaves a new total waiting tells the customer; one that changes no price does not', async () => {
  const calls = [];
  const notifier = { order: async (...args) => calls.push(args) };
  const change = async (pending) => ({ status: 200, data: { id: 'o9', version: 4, ...(pending ? { pendingPrice: {} } : {}) } });
  const noop = () => {};
  const orders = { placeOrder: noop, edit: noop, approve: noop, reject: noop, staffMove: noop };
  Object.assign(orders, { adminEdit: change, reprice: change, setActualQuantity: change, partialFulfilment: change });
  const w = withNotices({
    orders,
    tickets: { escalate: noop, reply: noop, resolve: noop, reopen: noop },
    grievances: { acknowledge: noop, escalate: noop, resolve: noop },
    notifier,
  });
  for (const name of ['adminEdit', 'reprice', 'setActualQuantity', 'partialFulfilment']) await w.orders[name](false);
  assert.equal(calls.length, 0);
  for (const name of ['adminEdit', 'reprice', 'setActualQuantity', 'partialFulfilment']) await w.orders[name](true);
  assert.equal(calls.length, 4);
  assert.deepEqual(calls[0], ['ORDER_STATUS_CHANGED', 'o9', { version: 4, statusKey: 'NEW_PRICE' }]);
});

test('a collection date set or removed by staff is told in the customer’s language', async () => {
  const db = ready();
  const notifier = createInAppNotifier({ db });
  let answer = { data: { id: String(order._id), version: 4, collectionDate: '2027-01-05' } };
  const none = async () => ({});
  const names = (list) => Object.fromEntries(list.map((n) => [n, none]));
  const w = withNotices({
    orders: { ...names(['placeOrder', 'edit', 'approve', 'reject', 'staffMove']), setCollectionDate: async () => answer },
    tickets: names(['escalate', 'reply', 'resolve', 'reopen']),
    grievances: names(['acknowledge', 'escalate', 'resolve']),
    notifier,
  });
  await w.orders.setCollectionDate({});
  assert.match(db.data.notifications[0].body.en, /set for collection on 5 Jan 2027/);
  assert.match(db.data.notifications[0].body.hi, /को पिकअप तय/);
  answer = { data: { id: String(order._id), version: 5 } };
  await w.orders.setCollectionDate({});
  assert.match(db.data.notifications[1].body.en, /collection date removed/);
});
