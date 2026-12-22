// Marketing PIN assignments over real HTTP against the composed app and a real MongoDB replica set.
// Locally these SKIP when MONGODB_URI is unset. In CI (KPF_REQUIRE_DB=1) a missing database fails instead of skipping.
import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { once } from 'node:events';
import { ObjectId } from 'mongodb';
import { totp } from '@kpf/shared';
import { loadEnv } from '../src/config/env.js';
import { connect } from '../src/db/client.js';
import { ensureCollections } from '../src/db/indexes.js';
import { buildApp } from '../src/compose.js';
import { createAuthService } from '../src/services/auth-service.js';
import { createConformanceMiddleware } from '../src/http/response-conformance.js';
import { createLogger } from '../src/logging/logger.js';
import { hashPassword } from '../src/security/passwords.js';

const URI = process.env.MONGODB_URI;
if (process.env.KPF_REQUIRE_DB === '1' && !URI) {
  test('MongoDB integration tests must not be skipped in CI', () => assert.fail('KPF_REQUIRE_DB=1 but MONGODB_URI is not set'));
}

const MANAGER_PASSWORD = 'general manager pass 4455';
const DAY = 86400000;

describe('Marketing PIN assignments on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
  let ctx;
  let dbName;
  let server;
  let base;
  let env;
  let ipCounter = 10;
  const conformance = createConformanceMiddleware();
  const staff = {};
  const logLines = [];
  const log = createLogger({ write: (line) => logLines.push(line), service: 'kpf-test' });

  before(async () => {
    assert.notEqual(process.env.NODE_ENV, 'production', 'never run integration tests against production');
    dbName = `kpf_test_${crypto.randomBytes(6).toString('hex')}`;
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-pin-assignments' });
    await ensureCollections(ctx.db);
    env = loadEnv({ NODE_ENV: 'test', TRUST_PROXY_HOPS: '1' });
    const app = buildApp({ env, db: ctx.db, client: ctx.client, version: 'test', responseCheck: conformance.middleware, log });
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}/api/v1`;
    for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING']) staff[role] = await signedInManager(role);
  });
  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    if (!ctx) return;
    if (dbName.startsWith('kpf_test_')) await ctx.db.dropDatabase();
    await ctx.close();
  });

  const newIp = () => `10.4.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
  async function call(method, path, { body, token, headers = {} } = {}) {
    const res = await fetch(base + path, {
      method,
      headers: {
        'X-Forwarded-For': newIp(),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (res.status >= 500) console.error(`SERVER ERROR on ${method} ${path}:\n${logLines.slice(-6).join('\n')}`);
    let json;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { raw: text };
    }
    return { status: res.status, json, headers: res.headers };
  }
  const rand = (n) => crypto.randomBytes(n).toString('hex');
  const users = () => ctx.db.collection('users');
  const audit = (action, targetId) => ctx.db.collection('auditEvents').find({ action, targetId }).toArray();

  async function signedInManager(role) {
    const email = `${role.toLowerCase()}-${rand(4)}@example.test`;
    const { insertedId } = await users().insertOne({
      principalType: 'MANAGEMENT',
      fullName: `Test ${role}`,
      email,
      emailKey: email,
      emailVerifiedAt: new Date(),
      passwordHash: await hashPassword(MANAGER_PASSWORD),
      managementRole: role,
      accountStatus: 'ACTIVE',
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: null,
      authVersion: 1,
      mfaRequired: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const login = await call('POST', '/auth/admin/login', { body: { email, password: MANAGER_PASSWORD, deviceName: 'office pc' } });
    assert.equal(login.status, 200, JSON.stringify(login.json));
    const token = login.json.data.session.accessToken;
    const enrol = await call('POST', '/auth/admin/mfa/enrol', { token, body: { factor: 'TOTP' } });
    const confirm = await call('POST', '/auth/admin/mfa/confirm', {
      token,
      body: { challengeId: enrol.json.data.challengeId, code: totp.totp(enrol.json.data.provisioning.secret, Date.now()) },
    });
    assert.equal(confirm.status, 200, JSON.stringify(confirm.json));
    return { id: String(insertedId), email, token };
  }

  // A second, never-signed-in Marketing user per test, so every test has its own assignment (one per user).
  async function marketingUser(over = {}) {
    const email = `mk-${rand(4)}@example.test`;
    const { insertedId } = await users().insertOne({
      principalType: 'MANAGEMENT',
      fullName: 'Another Marketing',
      email,
      emailKey: email,
      passwordHash: await hashPassword(MANAGER_PASSWORD),
      managementRole: 'MARKETING',
      accountStatus: 'ACTIVE',
      failedLoginCount: 0,
      lockedUntil: null,
      authVersion: 1,
      mfaRequired: true,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...over,
    });
    return String(insertedId);
  }
  // The PIN master starts empty in real life; tests add their own places directly.
  async function pinNode(over = {}) {
    const code = String(crypto.randomInt(100000, 999999));
    const { insertedId } = await ctx.db.collection('geoNodes').insertOne({
      type: 'PIN_CODE',
      code,
      parentId: new ObjectId(),
      nameEn: `PIN ${code}`,
      nameHi: `पिन ${code}`,
      active: true,
      sortOrder: 0,
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...over,
    });
    return String(insertedId);
  }
  const SA = () => staff.SUPER_ADMIN.token;
  const create = (body, token = SA()) => call('POST', '/admin/marketing-pin-assignments', { body, token });
  const patch = (id, body, ifMatch, token = SA()) =>
    call('PATCH', `/admin/marketing-pin-assignments/${id}`, { body, token, headers: ifMatch === undefined ? {} : { 'If-Match': ifMatch } });

  test('only a Super Admin may create or change an assignment', async () => {
    const body = { marketingUserId: await marketingUser(), pinCodeIds: [await pinNode()] };
    for (const role of ['GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING']) {
      const r = await create(body, staff[role].token);
      assert.equal(r.status, 403, `${role}: ${JSON.stringify(r.json)}`);
    }
    assert.equal((await create(body, null)).status, 401);
    const made = await create(body);
    assert.equal(made.status, 200, JSON.stringify(made.json));
    for (const role of ['GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING']) {
      const r = await patch(made.json.data.id, body, made.headers.get('etag'), staff[role].token);
      assert.equal(r.status, 403, `${role}: ${JSON.stringify(r.json)}`);
    }
  });

  test('create: returns the result and ETag, writes one audit event, and a second create for the same user is 409', async () => {
    const mk = await marketingUser();
    const pin = await pinNode();
    const r = await create({ marketingUserId: mk, pinCodeIds: [pin] });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.data.status, 'ACTIVE');
    assert.equal(r.json.data.version, 1);
    assert.deepEqual(r.json.data.pinCodeIds, [pin]);
    assert.equal(r.headers.get('etag'), '"1"');
    const events = await audit('marketing_pin_assignments.create', r.json.data.id);
    assert.equal(events.length, 1);
    assert.equal(events[0].before, null);
    assert.deepEqual(events[0].after.pinCodeIds, [pin]);
    assert.equal(events[0].actorUserId, staff.SUPER_ADMIN.id);
    const again = await create({ marketingUserId: mk, pinCodeIds: [await pinNode()] });
    assert.equal(again.status, 409, JSON.stringify(again.json));
    assert.equal(again.json.code, 'PIN_ASSIGNMENT_EXISTS');
  });

  test('create: refuses a user who is not an active Marketing user, and PINs that are missing or inactive', async () => {
    const pin = await pinNode();
    const target = async (marketingUserId, pinCodeIds = [pin]) => create({ marketingUserId, pinCodeIds });
    for (const id of [staff.GENERAL_MANAGER.id, new ObjectId().toHexString(), await marketingUser({ accountStatus: 'DEACTIVATED' })]) {
      const r = await target(id);
      assert.equal(r.status, 422, JSON.stringify(r.json));
    }
    const mk = await marketingUser();
    assert.equal((await target(mk, [new ObjectId().toHexString()])).status, 422);
    assert.equal((await target(mk, [await pinNode({ active: false })])).status, 422);
    assert.equal((await target(mk, [await pinNode({ type: 'TALUKA', code: rand(3).toUpperCase() })])).status, 422);
    assert.equal((await target(mk, [pin, pin])).status, 422);
    assert.equal((await target(mk, [])).status, 422);
    assert.equal((await create({ marketingUserId: mk, pinCodeIds: [pin], extra: 1 })).status, 422);
  });

  test('update: needs If-Match, refuses a stale one, cannot change the user, and writes before and after', async () => {
    const mk = await marketingUser();
    const [p1, p2] = [await pinNode(), await pinNode()];
    const made = await create({ marketingUserId: mk, pinCodeIds: [p1] });
    const id = made.json.data.id;
    assert.equal((await patch(id, { marketingUserId: mk, pinCodeIds: [p1, p2] })).status, 428);
    assert.equal((await patch(id, { marketingUserId: mk, pinCodeIds: [p1, p2] }, '"9"')).status, 412);
    const moved = await patch(id, { marketingUserId: await marketingUser(), pinCodeIds: [p1] }, '"1"');
    assert.equal(moved.status, 422, JSON.stringify(moved.json));
    const ok = await patch(id, { marketingUserId: mk, pinCodeIds: [p1, p2] }, '"1"');
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal(ok.json.data.version, 2);
    assert.equal(ok.headers.get('etag'), '"2"');
    const events = await audit('marketing_pin_assignments.update', id);
    assert.equal(events.length, 1);
    assert.deepEqual(events[0].before.pinCodeIds, [p1]);
    assert.deepEqual(events[0].after.pinCodeIds, [p1, p2]);
    // The same body again changes nothing: no new version, no second event.
    const same = await patch(id, { marketingUserId: mk, pinCodeIds: [p1, p2] }, '"2"');
    assert.equal(same.status, 200);
    assert.equal(same.json.data.version, 2);
    assert.equal((await audit('marketing_pin_assignments.update', id)).length, 1);
    assert.equal((await patch('not-an-id', { marketingUserId: mk, pinCodeIds: [p1] }, '"1"')).status, 404);
    assert.equal((await patch(new ObjectId().toHexString(), { marketingUserId: mk, pinCodeIds: [p1] }, '"1"')).status, 404);
  });

  test('the Marketing principal carries exactly the PINs of its assignment while it is in force', async () => {
    const auth = createAuthService({ db: ctx.db, config: env });
    const pinsNow = async () => (await auth.resolveAccess(staff.MARKETING.token)).principal.assignedPins;
    assert.deepEqual(await pinsNow(), [], 'no assignment yet: no scope');
    const [p1, p2] = [await pinNode(), await pinNode()];
    const made = await create({ marketingUserId: staff.MARKETING.id, pinCodeIds: [p1] });
    assert.equal(made.status, 200, JSON.stringify(made.json));
    assert.deepEqual(await pinsNow(), [p1], 'applies at once, no new sign-in');
    const widened = await patch(made.json.data.id, { marketingUserId: staff.MARKETING.id, pinCodeIds: [p1, p2] }, '"1"');
    assert.equal(widened.status, 200);
    assert.deepEqual((await pinsNow()).sort(), [p1, p2].sort());
    const future = new Date(Date.now() + DAY).toISOString();
    const scheduled = await patch(
      made.json.data.id,
      { marketingUserId: staff.MARKETING.id, pinCodeIds: [p1], effectiveFrom: future },
      '"2"',
    );
    assert.equal(scheduled.json.data.status, 'SCHEDULED');
    assert.deepEqual(await pinsNow(), [], 'not started yet: no scope');
    const ended = await patch(
      made.json.data.id,
      {
        marketingUserId: staff.MARKETING.id,
        pinCodeIds: [p1],
        effectiveFrom: new Date(Date.now() - 2 * DAY).toISOString(),
        effectiveTo: new Date(Date.now() - DAY).toISOString(),
      },
      '"3"',
    );
    assert.equal(ended.json.data.status, 'ENDED');
    assert.deepEqual(await pinsNow(), [], 'ended: no scope');
    // Other roles never get assignedPins.
    assert.equal((await auth.resolveAccess(staff.GENERAL_MANAGER.token)).principal.assignedPins, undefined);
  });

  test('P1-574 a Super Admin reads the assignments with their codes; null removes an end date', async () => {
    const mk = await marketingUser();
    const pin = await pinNode();
    const made = await create({ marketingUserId: mk, pinCodeIds: [pin], effectiveTo: new Date(Date.now() + DAY).toISOString() });
    assert.equal(made.status, 200, JSON.stringify(made.json));
    const read = (query, token = SA()) => call('GET', `/admin/marketing-pin-assignments${query}`, { token });
    for (const role of ['GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING'])
      assert.equal((await read('', staff[role].token)).status, 403, role);
    const one = await read(`?marketingUserId=${mk}`);
    assert.equal(one.status, 200, JSON.stringify(one.json));
    assert.equal(one.json.items.length, 1);
    assert.equal(one.json.items[0].id, made.json.data.id);
    assert.equal(one.json.items[0].status, 'ACTIVE');
    assert.equal(one.json.items[0].pins[0].id, pin);
    assert.match(one.json.items[0].pins[0].code, /^\d{6}$/);
    assert.equal(one.json.items[0].pins[0].active, true);
    const first = await read('?limit=1');
    assert.equal(first.json.items.length, 1);
    const all = await read('?limit=100');
    assert.ok(all.json.items.length > 1);
    assert.equal((await read(`?limit=100&cursor=${first.json.nextCursor}`)).json.items.length, all.json.items.length - 1);
    assert.equal((await read('?marketingUserId=nope')).status, 422);
    const open = await patch(made.json.data.id, { marketingUserId: mk, pinCodeIds: [pin], effectiveTo: null }, '"1"');
    assert.equal(open.status, 200, JSON.stringify(open.json));
    assert.equal(open.json.data.effectiveTo, null);
  });
});
