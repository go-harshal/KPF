// Customer push devices (D-0126) over real HTTP against a real MongoDB replica set.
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

describe('push devices on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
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
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-devices' });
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

  const etag = (r) => r.headers.get('etag');
  const bi = (en, hi = 'हिंदी') => ({ en, hi });
  const hdr = (r) => ({ 'If-Match': etag(r) });
  const as = (role) => staff[role].token;
  const T = () => as('SUPER_ADMIN');
  const t0 = Date.now();
  const day = (n) => new Date(t0 + n * 86400000).toISOString();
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
  const publish = async (made) => {
    const r = await call('POST', `/admin/catalogue/products/${made.json.data.id}/publish`, {
      token: T(),
      body: { publishNow: true },
      headers: hdr(made),
    });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return r.json.data.id;
  };
  // Publishing needs a start that is not in the past, so a rule is made to start tomorrow and then moved back in the database
  // (a test-only step) so that it applies now. A rule given its own `effectiveFrom` keeps it.
  const newRule = async (over) => {
    const made = await call('POST', '/admin/pricing/rules', {
      token: T(),
      body: { customerType: 'TRADER', pinCodeId: String(pinA), unitCode: 'PCSX', effectiveFrom: day(1), ...over },
    });
    assert.equal(made.status, 200, JSON.stringify(made.json));
    const r = await call('POST', `/admin/pricing/rules/${made.json.data.id}/publish`, {
      token: T(),
      body: { publishNow: true },
      headers: hdr(made),
    });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    if (over.effectiveFrom === undefined)
      await ctx.db
        .collection('priceRules')
        .updateOne({ _id: new ObjectId(made.json.data.id) }, { $set: { effectiveFrom: new Date(day(-1)) } });
    return made.json.data.id;
  };
  let eggs;
  let chicken;
  let chickenVariant;

  before(async () => {
    await call('POST', '/admin/catalogue/units', { token: T(), body: { code: 'PCSO', name: bi('Pieces'), precision: 0 } });
    await call('POST', '/admin/catalogue/units', { token: T(), body: { code: 'KGO', name: bi('Kilogram'), precision: 3 } });
    const c = await call('POST', '/admin/catalogue/categories', { token: T(), body: { code: 'ORD-SHOWN', name: bi('Shown') } });
    const cat = c.json.data.id;
    await call('POST', `/admin/catalogue/categories/${cat}/publish`, { token: T(), body: { publishNow: true }, headers: hdr(c) });
    pinA = await geoPin('888001');
    pinAcode = '888001';
    const unitId = async (code) => (await ctx.db.collection('unitsOfMeasure').findOne({ code }))._id.toString();
    const mk = async (sku, unitCode, over = {}) =>
      publish(
        await call('POST', '/admin/catalogue/products', {
          token: T(),
          body: {
            sku,
            name: bi(sku),
            categoryId: cat,
            unitId: await unitId(unitCode),
            visibility: 'VISIBLE',
            taxCode: '0207',
            gstRateBps: 500,
            serviceability: { pinCodeIds: [String(pinA)], customerTypes: ['TRADER'] },
            ...over,
          },
        }),
      );
    eggs = await mk('ORD-EGGS', 'PCSO');
    chicken = await mk('ORD-CHICKEN', 'KGO', { variantDefinitions: [{ code: 'WHOLE', name: bi('Whole') }] });
    const prod = await ctx.db.collection('products').findOne({ _id: new ObjectId(chicken) });
    chickenVariant = String(prod.variants[0]._id);
    await newRule({ productId: eggs, unitCode: 'PCSO', unitPricePaise: 600 });
    await newRule({ productId: chicken, variantId: chickenVariant, unitCode: 'KGO', unitPricePaise: 25000 });
  });

  const TOKEN = (n) => `fcm-token-${n}-${'x'.repeat(20)}`;
  const reg = (who, token, over = {}) =>
    call('POST', '/customers/me/devices', {
      token: who.token,
      body: { platform: 'ANDROID', pushToken: token, appVersion: '1.0.0', locale: 'hi', ...over },
    });
  const rows = (id) =>
    ctx.db
      .collection('devices')
      .find({ customerUserId: new ObjectId(id) })
      .toArray();

  test('register returns the device without its token; the same token again is the same device; rotate replaces the token', async () => {
    const who = await customer({ types: ['TRADER'] });
    const a = await reg(who, TOKEN(1));
    assert.equal(a.status, 201, JSON.stringify(a.json));
    assert.deepEqual(Object.keys(a.json.data).sort(), ['appVersion', 'id', 'platform', 'registeredAt']);
    assert.ok(!JSON.stringify(a.json).includes('fcm-token'), 'the token is never returned');
    const again = await reg(who, TOKEN(1), { appVersion: '1.1.0' });
    assert.equal(again.status, 201);
    assert.equal(again.json.data.id, a.json.data.id);
    assert.equal(again.json.data.appVersion, '1.1.0');
    assert.equal((await rows(who.id)).length, 1);
    const rot = await call('PUT', `/customers/me/devices/${a.json.data.id}`, { token: who.token, body: { pushToken: TOKEN(2) } });
    assert.equal(rot.status, 200, JSON.stringify(rot.json));
    assert.ok(rot.json.data.lastRotatedAt);
    assert.ok(!JSON.stringify(rot.json).includes('fcm-token'));
    const [row] = await rows(who.id);
    assert.equal(row.pushToken, TOKEN(2));
    assert.equal(
      logLines.some((l) => l.includes('fcm-token')),
      false,
      'no log line names a push token',
    );
  });

  test('a token held by another customer moves to the caller; each customer can change only their own devices', async () => {
    const one = await customer({ types: ['TRADER'] });
    const two = await customer({ types: ['TRADER'] });
    const d1 = (await reg(one, TOKEN(3))).json.data;
    const d2 = (await reg(two, TOKEN(3))).json.data;
    assert.equal((await rows(one.id)).length, 0, 'the phone changed hands');
    assert.equal((await rows(two.id)).length, 1);
    const mine = (await reg(one, TOKEN(4))).json.data;
    const stolen = await call('PUT', `/customers/me/devices/${d2.id}`, { token: one.token, body: { pushToken: TOKEN(5) } });
    assert.equal(stolen.status, 404);
    assert.equal((await call('DELETE', `/customers/me/devices/${d2.id}`, { token: one.token })).status, 204);
    assert.equal((await rows(two.id)).length, 1, 'not removed by another customer');
    assert.equal((await call('DELETE', `/customers/me/devices/${mine.id}`, { token: one.token })).status, 204);
    assert.equal((await call('DELETE', `/customers/me/devices/${mine.id}`, { token: one.token })).status, 204, 'idempotent');
    assert.equal((await call('DELETE', '/customers/me/devices/nope', { token: one.token })).status, 204);
    void d1;
  });

  test('validation, caller type, and the limit of 10 devices (the oldest goes)', async () => {
    const who = await customer({ types: ['TRADER'] });
    assert.equal((await reg(who, 'short')).status, 422);
    assert.equal((await reg(who, TOKEN(6), { platform: 'WINDOWS' })).status, 422);
    assert.equal((await call('POST', '/customers/me/devices', { token: who.token, body: { platform: 'IOS' } })).status, 422);
    assert.equal((await call('POST', '/customers/me/devices', { token: T(), body: { platform: 'IOS', pushToken: TOKEN(7) } })).status, 403);
    assert.equal((await call('POST', '/customers/me/devices', { body: { platform: 'IOS', pushToken: TOKEN(7) } })).status, 401);
    for (let i = 0; i < 11; i += 1) assert.equal((await reg(who, TOKEN(100 + i))).status, 201);
    const kept = await rows(who.id);
    assert.equal(kept.length, 10);
    assert.ok(!kept.some((r) => r.pushToken === TOKEN(100)), 'the oldest was dropped');
  });

  test('logout drops the devices of that session; logout-all drops every device of the customer', async () => {
    const who = await customer({ types: ['TRADER'] });
    await reg(who, TOKEN(200));
    const second = await call('POST', '/auth/login', {
      body: {
        identifier: (await ctx.db.collection('users').findOne({ _id: new ObjectId(who.id) })).email,
        password: MANAGER_PASSWORD,
        deviceName: 'tablet',
      },
    });
    const other = { token: second.json.data.accessToken, id: who.id };
    await reg(other, TOKEN(201));
    assert.equal((await rows(who.id)).length, 2);
    assert.equal((await call('POST', '/auth/logout', { token: other.token })).status, 204);
    const left = await rows(who.id);
    assert.deepEqual(
      left.map((r) => r.pushToken),
      [TOKEN(200)],
    );
    assert.equal((await call('POST', '/auth/logout-all', { token: who.token })).status, 204);
    assert.equal((await rows(who.id)).length, 0);
  });
});
