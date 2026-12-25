// Notification inbox (D-0138) over real HTTP against a real MongoDB replica set.
// Locally these SKIP when MONGODB_URI is unset. In CI (KPF_REQUIRE_DB=1) a missing database fails instead of skipping.
import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import crypto from 'node:crypto';
import { once } from 'node:events';
import { totp } from '@kpf/shared';
import { loadEnv } from '../src/config/env.js';
import { connect } from '../src/db/client.js';
import { ensureCollections } from '../src/db/indexes.js';
import { buildApp } from '../src/compose.js';
import { createConformanceMiddleware } from '../src/http/response-conformance.js';
import { createLogger } from '../src/logging/logger.js';
import { hashPassword } from '../src/security/passwords.js';

const URI = process.env.MONGODB_URI;
if (process.env.KPF_REQUIRE_DB === '1' && !URI) {
  test('MongoDB integration tests must not be skipped in CI', () => assert.fail('KPF_REQUIRE_DB=1 but MONGODB_URI is not set'));
}

const MANAGER_PASSWORD = 'general manager pass 4455';

describe('notification inbox on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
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
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-notify' });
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

  const as = (role) => staff[role].token;
  const T = () => as('SUPER_ADMIN');
  let pinA;
  let pinAcode;
  const geoPin = async (code) => {
    const id = new ObjectId();
    const now = new Date();
    await ctx.db.collection('geoNodes').insertOne({
      _id: id,
      type: 'PIN_CODE',
      code,
      parentId: new ObjectId(),
      nameEn: `PIN ${code}`,
      nameHi: 'पिन',
      active: true,
      sortOrder: 0,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    return id;
  };
  async function customer({ types, classId = null, pin = pinA, address = true }) {
    const email = `cust-${rand(4)}@example.test`;
    const now = new Date();
    const userId = new ObjectId();
    await users().insertOne({
      _id: userId,
      principalType: 'CUSTOMER',
      fullName: 'Cust',
      email,
      emailKey: email,
      emailVerifiedAt: now,
      passwordHash: await hashPassword(MANAGER_PASSWORD),
      accountStatus: 'ACTIVE',
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: null,
      authVersion: 1,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.collection('customerProfiles').insertOne({
      userId,
      fullName: 'Cust',
      businessName: 'Biz',
      requestedCustomerTypes: types,
      customerTypes: types,
      source: 'SELF_REGISTRATION',
      pricingClassId: classId ? new ObjectId(classId) : null,
      approval: { status: 'APPROVED', history: [] },
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    let addressId = null;
    if (address) {
      addressId = new ObjectId();
      await ctx.db.collection('customerAddresses').insertOne({
        _id: addressId,
        customerUserId: userId,
        label: 'Shop',
        contactName: 'Cust',
        addressLine1: '1 Test Road',
        stateId: new ObjectId(),
        districtId: new ObjectId(),
        talukaId: new ObjectId(),
        villageCityId: new ObjectId(),
        pinCodeId: pin,
        pinCode: pin.equals(pinA) ? pinAcode : '777002',
        isDefault: true,
        isActive: true,
        version: 1,
        createdAt: now,
        updatedAt: now,
      });
    }
    const login = await call('POST', '/auth/login', { body: { identifier: email, password: MANAGER_PASSWORD, deviceName: 'phone' } });
    assert.equal(login.status, 200, JSON.stringify(login.json));
    return { token: login.json.data.accessToken, addressId: addressId ? String(addressId) : null, id: String(userId) };
  }
  before(async () => {
    pinA = await geoPin('888001');
    pinAcode = '888001';
  });
  const col = () => ctx.db.collection('notifications');
  const bi = (en) => ({ en, hi: `${en} (hi)` });
  const mine = (who, over = {}, ageMinutes = 0) =>
    col()
      .insertOne({
        customerUserId: new ObjectId(who.id),
        title: bi('Order update'),
        channel: 'IN_APP',
        readAt: null,
        createdAt: new Date(Date.now() - ageMinutes * 60000),
        ...over,
      })
      .then((r) => String(r.insertedId));
  const list = (who, qs = '') => call('GET', `/notifications${qs}`, { token: who.token });

  test('the inbox lists only the caller own notifications, newest first, with paging and an unread filter', async () => {
    const a = await customer({ types: ['TRADER'], address: false });
    const b = await customer({ types: ['TRADER'], address: false });
    const ids = [];
    for (let i = 0; i < 5; i++)
      ids.push(await mine(a, { title: bi(`n${i}`), ...(i === 4 ? { body: bi('Details'), actionUrl: 'app:/orders/1' } : {}) }, 50 - i));
    await mine(b, { title: bi('not yours') });
    const all = await list(a, '?limit=100');
    assert.equal(all.status, 200, JSON.stringify(all.json));
    assert.deepEqual(
      all.json.items.map((n) => n.title.en),
      ['n4', 'n3', 'n2', 'n1', 'n0'],
    );
    assert.deepEqual(all.json.items[0], {
      id: ids[4],
      title: bi('n4'),
      body: bi('Details'),
      channel: 'IN_APP',
      read: false,
      createdAt: all.json.items[0].createdAt,
      actionUrl: 'app:/orders/1',
    });
    assert.equal(all.json.nextCursor, null);
    const first = await list(a, '?limit=2');
    assert.equal(first.json.items.length, 2);
    assert.ok(first.json.nextCursor);
    const second = await list(a, `?limit=2&cursor=${first.json.nextCursor}`);
    assert.deepEqual(
      second.json.items.map((n) => n.title.en),
      ['n2', 'n1'],
    );
    const third = await list(a, `?limit=2&cursor=${second.json.nextCursor}`);
    assert.deepEqual(
      third.json.items.map((n) => n.title.en),
      ['n0'],
    );
    assert.equal(third.json.nextCursor, null);
    assert.equal((await list(a, '?cursor=garbage')).status, 400);
    assert.equal((await list(a, '?limit=0')).status, 422);
    assert.equal((await list(a, '?unreadOnly=maybe')).status, 422);
    assert.equal((await call('POST', `/notifications/${ids[0]}/read`, { token: a.token })).status, 204);
    assert.equal((await list(a, '?unreadOnly=true&limit=100')).json.items.length, 4);
    assert.equal((await list(a, '?unreadOnly=false&limit=100')).json.items.length, 5);
    assert.equal((await list(a, '?limit=100')).json.items.find((n) => n.id === ids[0]).read, true);
    assert.deepEqual(
      (await list(b)).json.items.map((n) => n.title.en),
      ['not yours'],
    );
  });

  test('mark read is repeatable and keeps the first time; somebody else notification and unknown ids are 404; staff and signed-out callers are refused', async () => {
    const a = await customer({ types: ['TRADER'], address: false });
    const b = await customer({ types: ['TRADER'], address: false });
    const id = await mine(a);
    const read = (who, target) => call('POST', `/notifications/${target}/read`, { token: who?.token });
    assert.equal((await read(b, id)).status, 404, 'not yours');
    assert.equal((await read(a, id)).status, 204);
    const firstTime = (await col().findOne({ _id: new ObjectId(id) })).readAt;
    assert.ok(firstTime);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal((await read(a, id)).status, 204, 'again is fine');
    assert.equal((await col().findOne({ _id: new ObjectId(id) })).readAt.getTime(), firstTime.getTime());
    for (const bad of [String(new ObjectId()), 'nope']) assert.equal((await read(a, bad)).status, 404, bad);
    assert.equal((await call('POST', `/notifications/${id}/read`, { token: T() })).status, 403);
    assert.equal((await call('GET', '/notifications', { token: T() })).status, 403);
    assert.equal((await read(undefined, id)).status, 401);
    assert.equal((await call('GET', '/notifications')).status, 401);
  });
});
