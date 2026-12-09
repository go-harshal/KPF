// The 30-day purge of abandoned drafts (D-0108) against a small in-memory database. The real-database suite is handoff.integration.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { purgeAbandonedDrafts } from '../src/worker/jobs.js';

const DAY = 86400000;
const NOW = new Date('2026-12-09T08:00:00Z');
const ago = (days) => new Date(NOW.getTime() - days * DAY);

// Just enough of a filter language for the job: equality, $lt, $gt, $nin, $or, dotted names.
const get = (doc, path) => path.split('.').reduce((v, k) => (v === null || v === undefined ? v : v[k]), doc);
const same = (a, b) => (a instanceof ObjectId || b instanceof ObjectId ? String(a) === String(b) : a instanceof Date ? +a === +b : a === b);
function matches(doc, filter) {
  return Object.entries(filter).every(([k, cond]) => {
    if (k === '$or') return cond.some((f) => matches(doc, f));
    const v = get(doc, k);
    if (cond !== null && typeof cond === 'object' && !(cond instanceof Date) && !(cond instanceof ObjectId)) {
      if ('$lt' in cond && !(v < cond.$lt)) return false;
      if ('$gt' in cond && !(v > cond.$gt)) return false;
      if ('$nin' in cond && cond.$nin.some((x) => same(x, v))) return false;
      return true;
    }
    return cond === null ? v === null || v === undefined : same(v, cond);
  });
}
function fakeDb(data) {
  const rows = (n) => (data[n] ??= []);
  const coll = (n) => ({
    find: (f, o = {}) => ({
      toArray: async () =>
        rows(n)
          .filter((d) => matches(d, f))
          .slice(0, o.limit ?? Infinity),
    }),
    countDocuments: async (f) => rows(n).filter((d) => matches(d, f)).length,
    deleteOne: async (f) => {
      const i = rows(n).findIndex((d) => matches(d, f));
      if (i >= 0) rows(n).splice(i, 1);
      return { deletedCount: i >= 0 ? 1 : 0 };
    },
    deleteMany: async (f) => {
      const keep = rows(n).filter((d) => !matches(d, f));
      const deletedCount = rows(n).length - keep.length;
      data[n] = keep;
      return { deletedCount };
    },
    insertOne: async (d) => void rows(n).push(d),
  });
  return { collection: coll };
}

let seq = 100;
function draft(data, { age = 31, user = {}, profile = {}, handoff = null } = {}) {
  const userId = new ObjectId((seq++).toString(16).padStart(24, '0'));
  (data.users ??= []).push({ _id: userId, principalType: 'CUSTOMER', accountStatus: 'DRAFT', email: 'secret@example.test', ...user });
  (data.customerProfiles ??= []).push({ _id: new ObjectId(), userId, approval: { status: 'DRAFT' }, createdAt: ago(age), ...profile });
  (data.customerAddresses ??= []).push({ customerUserId: userId, addressLine1: 'secret road' });
  if (handoff)
    (data.onboardingHandoffs ??= []).push({ draftUserId: userId, redeemedAt: null, revokedAt: null, submittedAt: null, ...handoff });
  return userId;
}
const has = (data, name, key, id) => (data[name] ?? []).some((d) => String(d[key]) === String(id));
const run = (data, days = 30) => purgeAbandonedDrafts({ db: fakeDb(data), days, clock: () => NOW });

test('purge: a draft older than the period goes with its address and hand-off; a younger one stays', async () => {
  const data = {};
  const old = draft(data, { age: 31, handoff: { expiresAt: ago(30) } });
  const young = draft(data, { age: 29 });
  assert.deepEqual(await run(data), { purged: 1 });
  for (const [n, k] of [
    ['users', '_id'],
    ['customerProfiles', 'userId'],
    ['customerAddresses', 'customerUserId'],
    ['onboardingHandoffs', 'draftUserId'],
  ])
    assert.equal(has(data, n, k, old), false, n);
  assert.equal(has(data, 'users', '_id', young), true);
  assert.equal(has(data, 'customerAddresses', 'customerUserId', young), true);
  assert.deepEqual(await run(data), { purged: 0 }, 'a second run finds nothing');
});

test('purge: the period is the setting, counted in whole days from the day the draft was made', async () => {
  const data = {};
  const d = draft(data, { age: 10 });
  assert.deepEqual(await run(data, 30), { purged: 0 });
  assert.deepEqual(await run(data, 9), { purged: 1 });
  assert.equal(has(data, 'users', '_id', d), false);
});

test('purge: a draft with a link waiting or a session open is left alone; one whose link and session have ended is not', async () => {
  const data = {};
  const waiting = draft(data, { handoff: { expiresAt: new Date(NOW.getTime() + 60000) } });
  const open = draft(data, { handoff: { expiresAt: ago(1), redeemedAt: ago(0.01), sessionExpiresAt: new Date(NOW.getTime() + 60000) } });
  const ended = draft(data, { handoff: { expiresAt: ago(2), redeemedAt: ago(2), sessionExpiresAt: ago(1.9) } });
  const revoked = draft(data, { handoff: { expiresAt: new Date(NOW.getTime() + 60000), revokedAt: ago(0.1) } });
  assert.deepEqual(await run(data), { purged: 2 });
  assert.equal(has(data, 'users', '_id', waiting), true);
  assert.equal(has(data, 'users', '_id', open), true);
  assert.equal(has(data, 'users', '_id', ended), false);
  assert.equal(has(data, 'users', '_id', revoked), false);
});

test('purge: a submitted customer is never touched, and an account that is no longer a draft keeps everything', async () => {
  const data = {};
  const submitted = draft(data, { user: { accountStatus: 'PENDING_APPROVAL' }, profile: { approval: { status: 'PENDING' } } });
  const odd = draft(data, { user: { accountStatus: 'ACTIVE' } }); // a profile still marked DRAFT but an account that moved on
  assert.deepEqual(await run(data), { purged: 0 });
  for (const id of [submitted, odd]) {
    assert.equal(has(data, 'users', '_id', id), true);
    assert.equal(has(data, 'customerProfiles', 'userId', id), true);
    assert.equal(has(data, 'customerAddresses', 'customerUserId', id), true);
  }
});

test('purge: a crash after the account was deleted is finished by the next run (the profile drives the search)', async () => {
  const data = {};
  const id = draft(data);
  data.users = data.users.filter((u) => String(u._id) !== String(id)); // the account is already gone
  assert.deepEqual(await run(data), { purged: 1 });
  assert.equal(has(data, 'customerProfiles', 'userId', id), false);
  assert.equal(has(data, 'customerAddresses', 'customerUserId', id), false);
});

test('purge: the audit event holds a count only, and nothing is audited when nothing was deleted', async () => {
  const data = {};
  draft(data);
  draft(data);
  await run(data);
  const [event] = data.auditEvents;
  assert.equal(event.action, 'ABANDONED_DRAFTS_PURGED');
  assert.equal(event.actorRole, 'SYSTEM');
  assert.deepEqual(event.after, { count: 2, olderThanDays: 30 });
  assert.equal(JSON.stringify(event).includes('secret'), false);
  await run(data);
  assert.equal(data.auditEvents.length, 1);
});

test('purge: more drafts than one batch are all handled', async () => {
  const data = {};
  for (let i = 0; i < 7; i += 1) draft(data);
  draft(data, { handoff: { expiresAt: new Date(NOW.getTime() + 60000) } }); // one that must stay, in the way of the batches
  const r = await purgeAbandonedDrafts({ db: fakeDb(data), days: 30, clock: () => NOW, batchSize: 3 });
  assert.equal(r.purged, 7);
  assert.equal(data.users.length, 1);
});

test('purge: it only ever asks for old DRAFT profiles, so it never walks every customer', async () => {
  const data = {};
  draft(data);
  const db = fakeDb(data);
  const asked = [];
  const inner = db.collection;
  db.collection = (n) => {
    const c = inner(n);
    if (n !== 'customerProfiles') return c;
    return { ...c, find: (f, o) => (asked.push(f), c.find(f, o)) };
  };
  await purgeAbandonedDrafts({ db, days: 30, clock: () => NOW });
  assert.ok(asked.length >= 1);
  for (const f of asked) {
    assert.equal(f['approval.status'], 'DRAFT');
    assert.deepEqual(f.createdAt, { $lt: ago(30) });
  }
});
