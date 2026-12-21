import test from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { createInAppNotifier, withNotices } from '../src/notifications/in-app-notifier.js';
import { sweepCouponExpiry } from '../src/worker/jobs.js';

// A tiny in-memory database: only what these notices call.
function fakeDb(seed = {}) {
  const data = {
    notificationConfig: [],
    notificationTemplates: [],
    notifications: [],
    users: [],
    coupons: [],
    couponAssignments: [],
    ...seed,
  };
  const same = (a, b) => String(a ?? null) === String(b ?? null);
  const one = (v, x) => {
    if (v && typeof v === 'object' && !(v instanceof ObjectId) && !(v instanceof Date)) {
      if (v.$in) return v.$in.some((y) => same(x, y));
      if (v.$gt !== undefined && !(x > v.$gt)) return false;
      if (v.$lte !== undefined && !(x <= v.$lte)) return false;
      return true;
    }
    return same(x, v);
  };
  const match = (row, q) => Object.entries(q).every(([k, v]) => one(v, row[k]));
  return {
    data,
    collection: (name) => ({
      findOne: async (q) => data[name].find((r) => match(r, q)) ?? null,
      find: (q) => ({ toArray: async () => data[name].filter((r) => match(r, q)) }),
      insertOne: async (doc) => {
        if (name === 'notifications' && data[name].some((r) => r.dedupeKey === doc.dedupeKey && same(r.customerUserId, doc.customerUserId)))
          throw Object.assign(new Error('dup'), { code: 11000 });
        data[name].push(doc);
      },
    }),
  };
}
const snap = (body) => ({ subject: null, body, version: 1, publishedAt: new Date() });
const wording = (event, en, hi) => ({
  notificationConfig: [{ _id: 'ROUTING', routes: [{ event, channels: ['IN_APP'], enabled: true }] }],
  notificationTemplates: ['en', 'hi'].map((language) => ({
    key: event,
    channel: 'IN_APP',
    language,
    publishedSnapshot: snap(language === 'en' ? en : hi),
  })),
});
const noop = async () => ({});
const base = {
  orders: { placeOrder: noop, edit: noop, approve: noop, reject: noop, staffMove: noop },
  tickets: { escalate: noop, reply: noop, resolve: noop, reopen: noop },
  grievances: { acknowledge: noop, escalate: noop, resolve: noop },
};
const asha = { _id: new ObjectId(), fullName: 'Asha Sharma' };
const ravi = { _id: new ObjectId(), fullName: 'Ravi Patel' };
const coupon = {
  _id: new ObjectId(),
  code: 'WELCOME10',
  name: 'Welcome',
  status: 'PUBLISHED',
  validUntil: new Date('2026-12-31T18:29:00Z'),
};
const assignment = (c, u, status = 'ACTIVE') => ({ _id: new ObjectId(), couponId: c._id, customerUserId: u._id, status });

test('P1-499 an approved or rejected account writes the customer one notice with no link and no reason text', async () => {
  const db = fakeDb({
    users: [asha],
    ...wording('ACCOUNT_APPROVED', 'Welcome {{customerName}}, you are approved', 'स्वागत {{customerName}}'),
  });
  const n = createInAppNotifier({ db });
  assert.equal((await n.account('ACCOUNT_APPROVED', String(asha._id), { version: 4 })).written, true);
  assert.equal((await n.account('ACCOUNT_APPROVED', String(asha._id), { version: 4 })).reason, 'DUPLICATE');
  const row = db.data.notifications[0];
  assert.equal(row.body.en, 'Welcome Asha Sharma, you are approved');
  assert.equal(row.actionUrl ?? null, null);
  assert.equal((await n.account('ACCOUNT_REJECTED', String(asha._id), { version: 4 })).reason, 'OFF');
  assert.equal((await n.account('ACCOUNT_APPROVED', 'not-an-id')).reason, 'NOT_FOUND');
});

test('P1-500 the review wrapper picks the event from the operation, returns the real answer and survives a notice failure', async () => {
  const seen = [];
  const notifier = { account: async (e, id, o) => void seen.push([e, id, o.version]) };
  const real = { review: async () => ({ status: 200, data: { id: 'u1', version: 3 }, version: 3 }), other: () => 'x' };
  const w = withNotices({ ...base, notifier, onboarding: real });
  assert.equal(w.onboarding.other(), 'x');
  assert.deepEqual(await w.onboarding.review({ operationId: 'post_admin_onboarding_id_reject', id: 'u1' }), {
    status: 200,
    data: { id: 'u1', version: 3 },
    version: 3,
  });
  await w.onboarding.review({ operationId: 'post_admin_onboarding_id_approve', id: 'u1' });
  await w.onboarding.review({ operationId: 'post_admin_onboarding_id_override_approve', id: 'u1' });
  assert.deepEqual(
    seen.map((s) => s[0]),
    ['ACCOUNT_REJECTED', 'ACCOUNT_APPROVED', 'ACCOUNT_APPROVED'],
  );
  const broken = withNotices({
    ...base,
    notifier: {
      account: async () => {
        throw new Error('x');
      },
    },
    onboarding: real,
  });
  assert.equal((await broken.onboarding.review({ operationId: 'post_admin_onboarding_id_approve', id: 'u1' })).status, 200);
});

test('P1-501 assigning a coupon notifies each active assignee with the code and expiry date in their language, once per assignment', async () => {
  const a1 = assignment(coupon, asha);
  const a2 = assignment(coupon, ravi, 'REVOKED');
  const db = fakeDb({
    users: [asha, ravi],
    coupons: [coupon],
    couponAssignments: [a1, a2],
    ...wording('COUPON_ASSIGNED', '{{couponCode}} ends {{expiryDate}}', '{{couponCode}} समाप्ति {{expiryDate}}'),
  });
  const n = createInAppNotifier({ db });
  const ids = [String(asha._id), String(ravi._id)];
  assert.equal((await n.couponAssigned(String(coupon._id), ids)).written, 1);
  assert.equal((await n.couponAssigned(String(coupon._id), ids)).written, 0);
  const row = db.data.notifications[0];
  assert.equal(String(row.customerUserId), String(asha._id));
  assert.equal(row.actionUrl, 'app:/offers');
  assert.match(row.body.en, /^WELCOME10 ends 31 Dec 2026$/);
  assert.match(row.body.hi, /^WELCOME10 समाप्ति /);
});

test('P1-502 the coupon sweep notifies only active assignees of published coupons ending within three days, and again if the end is extended', async () => {
  const now = new Date('2026-12-21T06:00:00Z');
  const soon = { ...coupon, _id: new ObjectId(), validUntil: new Date('2026-12-23T06:00:00Z') };
  const far = { ...coupon, _id: new ObjectId(), validUntil: new Date('2027-01-30T06:00:00Z') };
  const ended = { ...coupon, _id: new ObjectId(), validUntil: new Date('2026-12-20T06:00:00Z') };
  const draft = { ...coupon, _id: new ObjectId(), status: 'DRAFT', validUntil: new Date('2026-12-23T06:00:00Z') };
  const rows = [
    assignment(soon, asha),
    assignment(soon, ravi, 'REVOKED'),
    assignment(far, asha),
    assignment(ended, asha),
    assignment(draft, asha),
  ];
  const db = fakeDb({
    users: [asha, ravi],
    coupons: [soon, far, ended, draft],
    couponAssignments: rows,
    ...wording('COUPON_EXPIRING', '{{couponCode}} ends {{expiryDate}}', '{{couponCode}} {{expiryDate}}'),
  });
  const notifier = createInAppNotifier({ db });
  assert.deepEqual(await sweepCouponExpiry({ db, notifier, clock: () => now }), { notified: 1 });
  assert.deepEqual(await sweepCouponExpiry({ db, notifier, clock: () => now }), { notified: 0 });
  soon.validUntil = new Date('2026-12-24T06:00:00Z');
  assert.deepEqual(await sweepCouponExpiry({ db, notifier, clock: () => now }), { notified: 1 });
  assert.equal(db.data.notifications.length, 2);
});

test('P1-503 the coupon assign wrapper notifies the listed customers and never changes the answer', async () => {
  const seen = [];
  const notifier = { couponAssigned: async (id, ids) => void seen.push([id, ids]) };
  const real = { assign: async () => ({ status: 200, data: { id: 'c1' } }), revoke: async () => ({}) };
  const w = withNotices({ ...base, notifier, coupons: real });
  assert.deepEqual(await w.coupons.assign({ id: 'c1', body: { customerIds: ['u1', 'u2'] } }), { status: 200, data: { id: 'c1' } });
  assert.deepEqual(seen, [['c1', ['u1', 'u2']]]);
});

test('P1-521 a revoked coupon assignment tells the customer the code and nothing about the reason; an active one, or a repeat, writes nothing', async () => {
  const revoked = { ...assignment(coupon, asha, 'REVOKED'), version: 2, revokeReason: 'SECRET REASON' };
  const active = assignment(coupon, ravi);
  const db = fakeDb({
    users: [asha, ravi],
    coupons: [coupon],
    couponAssignments: [revoked, active],
    ...wording('COUPON_REVOKED', '{{couponCode}} was taken back', '{{couponCode}} वापस लिया गया'),
  });
  const n = createInAppNotifier({ db });
  assert.equal((await n.couponRevoked(String(revoked._id))).written, true);
  assert.equal((await n.couponRevoked(String(revoked._id))).written, false, 'the same revoke is not written twice');
  assert.equal((await n.couponRevoked(String(active._id))).written, false, 'an assignment that is still active is not announced');
  const row = db.data.notifications[0];
  assert.equal(String(row.customerUserId), String(asha._id));
  assert.equal(row.actionUrl, 'app:/offers');
  assert.equal(row.body.en, 'WELCOME10 was taken back');
  assert.equal(JSON.stringify(row).includes('SECRET REASON'), false);
});

test('P1-522 the coupon revoke wrapper notifies for the assignment revoked and never changes the answer', async () => {
  const seen = [];
  const notifier = { couponRevoked: async (id) => void seen.push(id) };
  const real = { assign: async () => ({}), revoke: async () => ({ status: 200, data: { id: 'a1' } }) };
  const w = withNotices({ ...base, notifier, coupons: real });
  assert.deepEqual(await w.coupons.revoke({ id: 'c1', assignmentId: 'a1', body: { reason: 'x' } }), { status: 200, data: { id: 'a1' } });
  assert.deepEqual(seen, ['a1']);
});
