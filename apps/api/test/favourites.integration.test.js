// Customer favourites (D-0125) over real HTTP against a real MongoDB replica set.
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

describe('favourites on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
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
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-favourites' });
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

  const fav = (productId) => `/customers/me/favourites/${productId}`;
  const favRows = (id) =>
    ctx.db
      .collection('favourites')
      .find({ customerUserId: new ObjectId(id) })
      .toArray();

  test('add is idempotent, list is newest first and pages, remove is idempotent', async () => {
    const who = await customer({ types: ['TRADER'] });
    const a = await call('PUT', fav(eggs), { token: who.token });
    assert.equal(a.status, 200, JSON.stringify(a.json));
    assert.equal(a.json.data.productId, eggs);
    const again = await call('PUT', fav(eggs), { token: who.token });
    assert.equal(again.status, 200);
    assert.equal(again.json.data.addedAt, a.json.data.addedAt, 'repeating keeps the first time');
    assert.equal((await favRows(who.id)).length, 1);
    await new Promise((r) => setTimeout(r, 15));
    assert.equal((await call('PUT', fav(chicken), { token: who.token })).status, 200);
    const l = await call('GET', '/customers/me/favourites?limit=1', { token: who.token });
    assert.equal(l.status, 200, JSON.stringify(l.json));
    assert.deepEqual(
      l.json.items.map((x) => x.productId),
      [chicken],
    );
    assert.ok(l.json.nextCursor);
    const l2 = await call('GET', `/customers/me/favourites?limit=1&cursor=${l.json.nextCursor}`, { token: who.token });
    assert.deepEqual(
      l2.json.items.map((x) => x.productId),
      [eggs],
    );
    assert.equal(l2.json.nextCursor, null);
    assert.equal((await call('DELETE', fav(eggs), { token: who.token })).status, 204);
    assert.equal((await call('DELETE', fav(eggs), { token: who.token })).status, 204, 'removing an absent favourite is still 204');
    assert.equal((await call('DELETE', fav('not-an-id'), { token: who.token })).status, 204);
    assert.equal((await favRows(who.id)).length, 1);
  });

  test('each customer sees and changes only their own list', async () => {
    const one = await customer({ types: ['TRADER'] });
    const two = await customer({ types: ['TRADER'] });
    await call('PUT', fav(eggs), { token: one.token });
    const mine = await call('GET', '/customers/me/favourites', { token: two.token });
    assert.deepEqual(mine.json.items, []);
    await call('DELETE', fav(eggs), { token: two.token });
    assert.equal((await favRows(one.id)).length, 1, 'another customer cannot remove it');
  });

  test('only a product visible to the customer can be added: not served, not published, hidden, unknown, bad id', async () => {
    const restaurant = await customer({ types: ['RESTAURANT'] });
    assert.equal((await call('PUT', fav(eggs), { token: restaurant.token })).status, 404, 'served to Trader only');
    const noAddress = await customer({ types: ['TRADER'], address: false });
    assert.equal((await call('PUT', fav(eggs), { token: noAddress.token })).status, 404, 'no active address, so no PIN code');
    const who = await customer({ types: ['TRADER'] });
    assert.equal((await call('PUT', fav(String(new ObjectId())), { token: who.token })).status, 404);
    assert.equal((await call('PUT', fav('nope'), { token: who.token })).status, 404);
    await ctx.db.collection('products').updateOne({ _id: new ObjectId(chicken) }, { $set: { visibility: 'HIDDEN' } });
    assert.equal((await call('PUT', fav(chicken), { token: who.token })).status, 404, 'hidden');
    await ctx.db.collection('products').updateOne({ _id: new ObjectId(chicken) }, { $set: { visibility: 'VISIBLE', status: 'DRAFT' } });
    assert.equal((await call('PUT', fav(chicken), { token: who.token })).status, 404, 'not published');
    await ctx.db.collection('products').updateOne({ _id: new ObjectId(chicken) }, { $set: { status: 'PUBLISHED' } });
    assert.equal((await favRows(who.id)).length, 0);
  });

  test('management and signed-out callers are refused; at most 200 favourites', async () => {
    assert.equal((await call('GET', '/customers/me/favourites', { token: T() })).status, 403);
    assert.equal((await call('PUT', fav(eggs), { token: T() })).status, 403);
    assert.equal((await call('GET', '/customers/me/favourites')).status, 401);
    const who = await customer({ types: ['TRADER'] });
    const now = new Date();
    await ctx.db.collection('favourites').insertMany(
      Array.from({ length: 200 }, (_, i) => ({
        customerUserId: new ObjectId(who.id),
        productId: new ObjectId(),
        addedAt: new Date(now - i),
      })),
    );
    const over = await call('PUT', fav(eggs), { token: who.token });
    assert.equal(over.status, 409, JSON.stringify(over.json));
    assert.equal(over.json.code, 'FAVOURITES_LIMIT_REACHED');
    await ctx.db.collection('favourites').deleteOne({ customerUserId: new ObjectId(who.id) });
    assert.equal((await call('PUT', fav(eggs), { token: who.token })).status, 200, 'one removed, so one more fits');
  });
});
