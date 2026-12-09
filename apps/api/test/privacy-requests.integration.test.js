// Data-protection requests (D-0128) over real HTTP against a real MongoDB replica set.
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

describe('privacy requests on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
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
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-privacy' });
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

  const idem = () => ({ 'Idempotency-Key': `idem-${rand(10)}` });
  const file = (who, over = {}, headers = idem()) =>
    call('POST', '/customers/me/privacy-requests', {
      token: who.token,
      body: { requestType: 'ACCESS', details: 'I would like a copy of my data.', ...over },
      headers,
    });
  const act = (r, action, over = {}, role = 'SUPER_ADMIN', headers = idem()) =>
    call('POST', `/admin/privacy-requests/${r.id}/process`, {
      token: as(role),
      body: { action, expectedVersion: r.version, ...over },
      headers,
    });
  const toProgress = async (r) => {
    const v = (await act(r, 'VERIFY_IDENTITY')).json.data;
    return (await act(v, 'START')).json.data;
  };

  test('filing records the request with no due date when no period is set; the same key is the same request; one open per type', async () => {
    const who = await customer({ types: ['TRADER'] });
    const headers = idem();
    const a = await file(who, {}, headers);
    assert.equal(a.status, 201, JSON.stringify(a.json));
    const r = a.json.data;
    assert.equal(r.status, 'RECEIVED');
    assert.equal(r.requestType, 'ACCESS');
    assert.equal(r.legalHoldApplied, false);
    assert.equal(r.dueAt, undefined, 'no period configured, so no due date is invented');
    assert.equal(r.customerId, undefined, 'customer id is for admin responses only');
    assert.equal((await file(who, {}, headers)).json.data.id, r.id, 'same key, same request');
    const dup = await file(who);
    assert.equal(dup.status, 409);
    assert.equal(dup.json.code, 'PRIVACY_REQUEST_ALREADY_OPEN');
    assert.equal((await file(who, { requestType: 'ERASURE' })).status, 201, 'another type is fine');
    assert.equal(
      (await call('POST', '/customers/me/privacy-requests', { token: who.token, body: { requestType: 'ACCESS' } })).status,
      400,
      'key required',
    );
    const audit = await ctx.db.collection('auditEvents').find({ action: 'PRIVACY_REQUEST_FILED', targetId: r.id }).toArray();
    assert.equal(audit.length, 1);
  });

  test('the due date comes from the setting: set to 14 days it is 14 days after receipt', async () => {
    const { createPrivacyRequestService } = await import('../src/services/privacy-request-service.js');
    const svc = createPrivacyRequestService({ client: ctx.client, db: ctx.db, config: { privacyRequestDueDays: 14 } });
    const who = await customer({ types: ['TRADER'] });
    const made = await svc.create({
      user: { _id: new ObjectId(who.id), fullName: 'Cust' },
      body: { requestType: 'CORRECTION' },
      idempotencyKey: `idem-${rand(10)}`,
      requestId: 'r1',
    });
    assert.equal(new Date(made.data.dueAt) - new Date(made.data.receivedAt), 14 * 86400 * 1000);
  });

  test('what a customer may send: type, consent codes only for withdrawal, details length', async () => {
    const who = await customer({ types: ['TRADER'] });
    assert.equal((await file(who, { requestType: 'SELL_MY_DATA' })).status, 422);
    const stray = await file(who, { consentPurposeCodes: ['MARKETING'] });
    assert.equal(stray.status, 422);
    assert.ok(stray.json.meta.errors.some((e) => e.path === 'consentPurposeCodes'));
    for (const codes of [[], ['marketing'], ['A', 'A'], Array.from({ length: 11 }, (_, i) => `CODE_${i}`)])
      assert.equal((await file(who, { requestType: 'CONSENT_WITHDRAWAL', consentPurposeCodes: codes })).status, 422, JSON.stringify(codes));
    assert.equal((await file(who, { details: 'x'.repeat(2001) })).status, 422);
    const ok = await file(who, { requestType: 'CONSENT_WITHDRAWAL', consentPurposeCodes: ['MARKETING', 'ANALYTICS'] });
    assert.equal(ok.status, 201, JSON.stringify(ok.json));
    const stored = await ctx.db.collection('privacyRequests').findOne({ _id: new ObjectId(ok.json.data.id) });
    assert.deepEqual(stored.consentPurposeCodes, ['MARKETING', 'ANALYTICS']);
  });

  test('a customer sees only their own requests; pending, rejected and suspended customers can still file and read', async () => {
    const one = await customer({ types: ['TRADER'] });
    const two = await customer({ types: ['TRADER'] });
    const r = (await file(one)).json.data;
    assert.equal((await call('GET', `/customers/me/privacy-requests/${r.id}`, { token: two.token })).status, 404);
    assert.deepEqual((await call('GET', '/customers/me/privacy-requests', { token: two.token })).json.items, []);
    assert.equal((await call('GET', `/customers/me/privacy-requests/${r.id}`, { token: one.token })).json.data.id, r.id);
    assert.equal((await call('GET', '/customers/me/privacy-requests/nope', { token: one.token })).status, 404);
    let n = 0;
    for (const status of ['PENDING_APPROVAL', 'REJECTED', 'SUSPENDED']) {
      await users().updateOne({ _id: new ObjectId(one.id) }, { $set: { accountStatus: status } });
      const type = ['CORRECTION', 'ERASURE', 'NOMINATION'][n++];
      assert.equal((await file(one, { requestType: type })).status, 201, status);
      assert.equal((await call('GET', '/customers/me/privacy-requests', { token: one.token })).status, 200, status);
    }
    assert.equal((await call('GET', '/customers/me/privacy-requests')).status, 401);
    assert.equal((await call('GET', '/customers/me/privacy-requests', { token: T() })).status, 403);
  });

  test('staff read access: Super Admin, General Manager and Assistant Manager read; Marketing and customers do not; filter and paging work; only Super Admin processes', async () => {
    const who = await customer({ types: ['TRADER'] });
    const a = (await file(who, { requestType: 'ACCESS' })).json.data;
    const b = (await file(who, { requestType: 'ERASURE' })).json.data;
    for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER']) {
      const r = await call('GET', '/admin/privacy-requests?limit=100', { token: as(role) });
      assert.equal(r.status, 200, role);
      assert.ok(
        r.json.items.some((x) => x.id === a.id && x.customerId === who.id),
        `${role}: customer id shown to staff`,
      );
      assert.equal((await call('GET', `/admin/privacy-requests/${a.id}`, { token: as(role) })).status, 200, role);
    }
    assert.equal((await call('GET', '/admin/privacy-requests', { token: as('MARKETING') })).status, 403);
    assert.equal((await call('GET', '/admin/privacy-requests', { token: who.token })).status, 403);
    for (const role of ['GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING'])
      assert.equal((await act(a, 'VERIFY_IDENTITY', {}, role)).status, 403, role);
    await act(a, 'VERIFY_IDENTITY');
    const byStatus = await call('GET', '/admin/privacy-requests?status=IDENTITY_VERIFICATION&limit=100', { token: T() });
    assert.ok(byStatus.json.items.some((x) => x.id === a.id) && !byStatus.json.items.some((x) => x.id === b.id));
    assert.equal((await call('GET', '/admin/privacy-requests?status=NONSENSE', { token: T() })).status, 422);
    const page1 = await call('GET', '/admin/privacy-requests?limit=1', { token: T() });
    assert.ok(page1.json.nextCursor);
    const page2 = await call('GET', `/admin/privacy-requests?limit=1&cursor=${page1.json.nextCursor}`, { token: T() });
    assert.notEqual(page2.json.items[0]?.id, page1.json.items[0].id);
  });

  test('the process steps run in order: verify, start, fulfil; a step out of order is refused; replays are safe; the version is checked; everything is audited', async () => {
    const who = await customer({ types: ['TRADER'] });
    const r = (await file(who)).json.data;
    const early = await act(r, 'START');
    assert.equal(early.status, 409);
    assert.equal(early.json.code, 'IDENTITY_NOT_VERIFIED');
    const noFulfil = await act(r, 'FULFIL');
    assert.equal(noFulfil.json.code, 'PRIVACY_REQUEST_STATE');
    assert.equal((await act(r, 'VERIFY_IDENTITY', { expectedVersion: 9 })).status, 412);
    const headers = idem();
    const v = await act(r, 'VERIFY_IDENTITY', {}, 'SUPER_ADMIN', headers);
    assert.equal(v.status, 200, JSON.stringify(v.json));
    assert.equal(v.json.data.status, 'IDENTITY_VERIFICATION');
    assert.equal(
      (await act(r, 'VERIFY_IDENTITY', {}, 'SUPER_ADMIN', headers)).json.data.version,
      v.json.data.version,
      'same key, same result',
    );
    assert.equal((await act(v.json.data, 'VERIFY_IDENTITY')).json.code, 'PRIVACY_REQUEST_STATE', 'cannot verify twice');
    const s = (await act(v.json.data, 'START')).json.data;
    assert.equal(s.status, 'IN_PROGRESS');
    const bad = await act(s, 'FULFIL', { legalHoldReason: 'Tax records' });
    assert.equal(bad.status, 422);
    const done = await act(s, 'FULFIL', { outcomeSummary: 'A copy of the data was sent to the registered email.' });
    assert.equal(done.status, 200, JSON.stringify(done.json));
    assert.equal(done.json.data.status, 'FULFILLED');
    assert.ok(done.json.data.completedAt);
    assert.equal(done.json.data.legalHoldApplied, false);
    const mine = (await call('GET', `/customers/me/privacy-requests/${r.id}`, { token: who.token })).json.data;
    assert.equal(mine.outcomeSummary, 'A copy of the data was sent to the registered email.');
    assert.equal(
      (await act(done.json.data, 'REJECT', { reason: 'too late' })).json.code,
      'PRIVACY_REQUEST_STATE',
      'a finished request stays finished',
    );
    const actions = (await ctx.db.collection('auditEvents').find({ targetId: r.id }).toArray()).map((e) => e.action).sort();
    assert.deepEqual(actions, [
      'PRIVACY_REQUEST_FILED',
      'PRIVACY_REQUEST_FULFIL',
      'PRIVACY_REQUEST_START',
      'PRIVACY_REQUEST_VERIFY_IDENTITY',
    ]);
    // a new request of the same type may now be filed
    assert.equal((await file(who)).status, 201);
  });

  test('partial fulfilment and rejection need a reason the customer can read; a legal hold is recorded; outcome text only when finishing', async () => {
    const who = await customer({ types: ['TRADER'] });
    const r = (await file(who, { requestType: 'ERASURE' })).json.data;
    const s = await toProgress(r);
    assert.equal((await act(s, 'PARTIALLY_FULFIL')).status, 422);
    assert.equal((await act(s, 'REJECT', {})).status, 422);
    assert.equal((await act(s, 'START', { outcomeSummary: 'x' })).status, 422);
    assert.equal((await act(s, 'START', { legalHoldReason: 'x' })).status, 422);
    const part = await act(s, 'PARTIALLY_FULFIL', {
      reason: 'Invoices must be kept for tax records.',
      legalHoldReason: 'Tax record retention',
      outcomeSummary: 'Profile details erased; invoices kept.',
    });
    assert.equal(part.status, 200, JSON.stringify(part.json));
    assert.equal(part.json.data.status, 'PARTIALLY_FULFILLED');
    assert.equal(part.json.data.legalHoldApplied, true);
    const mine = (await call('GET', `/customers/me/privacy-requests/${r.id}`, { token: who.token })).json.data;
    assert.equal(mine.reason, 'Invoices must be kept for tax records.');
    assert.equal(mine.legalHoldApplied, true);
    assert.ok(!JSON.stringify(mine).includes('Tax record retention'), 'the internal legal-hold text is not shown to the customer');
    const other = await customer({ types: ['TRADER'] });
    const q = (await file(other, { requestType: 'NOMINATION' })).json.data;
    const rej = await act(q, 'REJECT', { reason: 'We could not match you to the account.' });
    assert.equal(rej.json.data.status, 'REJECTED');
    assert.equal(
      (await call('GET', `/customers/me/privacy-requests/${q.id}`, { token: other.token })).json.data.reason,
      'We could not match you to the account.',
    );
    const list = (await call('GET', '/admin/privacy-requests?limit=100', { token: T() })).json.items;
    const closed = list.filter((x) => ['PARTIALLY_FULFILLED', 'REJECTED'].includes(x.status)).map((x) => list.indexOf(x));
    const open = list.filter((x) => ['RECEIVED', 'IN_PROGRESS', 'IDENTITY_VERIFICATION'].includes(x.status)).map((x) => list.indexOf(x));
    assert.ok(open.length === 0 || Math.max(...open) < Math.min(...closed), 'finished requests are listed after open ones');
  });
});
