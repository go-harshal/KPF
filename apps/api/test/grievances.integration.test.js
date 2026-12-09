// Statutory grievances (D-0127) over real HTTP against a real MongoDB replica set.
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

describe('grievances on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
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
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-grievances' });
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
  const body = (over = {}) => ({
    title: 'Chicken was not fresh',
    description: 'The chicken delivered on Monday smelled bad.',
    category: 'QUALITY',
    priority: 'HIGH',
    ...over,
  });
  const file = (who, over = {}, headers = idem()) =>
    call('POST', '/customers/me/grievances', { token: who.token, body: body(over), headers });
  const ack = (r, o = {}, role = 'GENERAL_MANAGER') =>
    call('POST', `/admin/grievances/${r.id}/acknowledge`, { token: as(role), body: { expectedVersion: r.version, ...o } });
  const resolveIt = (r, o = {}, role = 'SUPER_ADMIN', headers = idem()) =>
    call('POST', `/admin/grievances/${r.id}/resolve`, {
      token: as(role),
      body: { expectedVersion: r.version, resolution: 'Refunded by hand after checking the batch.', ...o },
      headers,
    });
  const escalate = (r, o = {}, role = 'SUPER_ADMIN') =>
    call('POST', `/admin/grievances/${r.id}/escalate`, {
      token: as(role),
      body: { expectedVersion: r.version, reason: 'Customer has written twice', ...o },
    });
  const sent = () => ctx.db.collection('emailOutbox').find({ template: 'grievance_copy' }).toArray();

  test('filing records the complaint with a reference number, an acknowledgement deadline of 48 hours, and is safe to repeat', async () => {
    const who = await customer({ types: ['TRADER'] });
    const headers = idem();
    const a = await file(who, {}, headers);
    assert.equal(a.status, 200, JSON.stringify(a.json));
    const g = a.json.data;
    assert.match(g.referenceNumber, /^KPF-GRV-\d{8}$/);
    assert.equal(g.status, 'OPEN');
    assert.equal(g.escalationLevel, 1);
    assert.equal(g.version, 1);
    assert.equal(new Date(g.dueAt) - new Date(g.createdAt), 48 * 3600 * 1000);
    assert.equal(g.acknowledgedAt, undefined);
    const again = await file(who, {}, headers);
    assert.equal(again.json.data.id, g.id, 'same key, same grievance');
    assert.equal(await ctx.db.collection('grievances').countDocuments({ customerUserId: new ObjectId(who.id) }), 1);
    const second = await file(who, { title: 'Second complaint here' });
    assert.notEqual(second.json.data.referenceNumber, g.referenceNumber);
    assert.equal(
      (await call('POST', '/customers/me/grievances', { token: who.token, body: body() })).status,
      400,
      'an Idempotency-Key is required',
    );
    const audit = await ctx.db.collection('auditEvents').find({ action: 'GRIEVANCE_FILED', targetId: g.id }).toArray();
    assert.equal(audit.length, 1);
    assert.equal(audit[0].actorRole, 'CUSTOMER');
  });

  test('what a customer may send: no customerId or pinCodeId, no attachments yet, only own orders, a category, and ten open at most', async () => {
    const who = await customer({ types: ['TRADER'] });
    const other = await customer({ types: ['TRADER'] });
    const bad = async (over, path) => {
      const r = await file(who, over);
      assert.equal(r.status, 422, JSON.stringify(over) + JSON.stringify(r.json));
      assert.ok(
        r.json.meta.errors.some((e) => e.path === path),
        JSON.stringify(r.json),
      );
    };
    await bad({ customerId: other.id }, 'customerId');
    await bad({ pinCodeId: String(pinA) }, 'pinCodeId');
    await bad({ attachmentAssetIds: [String(new ObjectId())] }, 'attachmentAssetIds');
    await bad({ category: '   ' }, 'category');
    await bad({ orderId: String(new ObjectId()) }, 'orderId');
    const orderId = new ObjectId();
    await ctx.db
      .collection('orders')
      .insertOne(
        { _id: orderId, orderNumber: `T-${rand(4)}`, quoteId: new ObjectId(), customerUserId: new ObjectId(other.id) },
        { bypassDocumentValidation: true },
      );
    await bad({ orderId: String(orderId) }, 'orderId');
    assert.equal((await file(who, { title: 'abc' })).status, 422);
    assert.equal((await file(who, { priority: 'EXTREME' })).status, 422);
    const mine = new ObjectId();
    await ctx.db
      .collection('orders')
      .insertOne(
        { _id: mine, orderNumber: `T-${rand(4)}`, quoteId: new ObjectId(), customerUserId: new ObjectId(who.id) },
        { bypassDocumentValidation: true },
      );
    const ok = await file(who, { orderId: String(mine) });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal(ok.json.data.orderId, String(mine));
    for (let i = 0; i < 9; i += 1) assert.equal((await file(who, { title: `Complaint number ${i}` })).status, 200);
    const eleventh = await file(who, { title: 'One complaint too many' });
    assert.equal(eleventh.status, 409);
    assert.equal(eleventh.json.code, 'TOO_MANY_OPEN_GRIEVANCES');
  });

  test('a customer sees only their own grievances; pending, rejected and suspended customers can still file and read', async () => {
    const one = await customer({ types: ['TRADER'] });
    const two = await customer({ types: ['TRADER'] });
    const g = (await file(one)).json.data;
    assert.equal((await call('GET', `/customers/me/grievances/${g.id}`, { token: two.token })).status, 404);
    assert.deepEqual((await call('GET', '/customers/me/grievances', { token: two.token })).json.items, []);
    const mine = await call('GET', `/customers/me/grievances/${g.id}`, { token: one.token });
    assert.equal(mine.json.data.title, g.title);
    assert.equal((await call('GET', '/customers/me/grievances/not-an-id', { token: one.token })).status, 404);
    for (const status of ['PENDING_APPROVAL', 'REJECTED', 'SUSPENDED']) {
      await users().updateOne({ _id: new ObjectId(one.id) }, { $set: { accountStatus: status } });
      const f = await file(one, { title: `Complaint while ${status}` });
      assert.equal(f.status, 200, `${status}: ${JSON.stringify(f.json)}`);
      assert.equal((await call('GET', '/customers/me/grievances', { token: one.token })).status, 200, status);
    }
    assert.equal((await call('GET', '/customers/me/grievances')).status, 401);
    assert.equal((await call('GET', '/customers/me/grievances', { token: T() })).status, 403);
  });

  test('the staff list is due-first and role-limited: Super Admin, General Manager and Assistant Manager read; Marketing and customers do not', async () => {
    const who = await customer({ types: ['TRADER'] });
    const a = (await file(who, { title: 'First, due first' })).json.data;
    await new Promise((r) => setTimeout(r, 15));
    const b = (await file(who, { title: 'Second one, due later' })).json.data;
    await call('POST', `/admin/grievances/${a.id}/acknowledge`, { token: as('SUPER_ADMIN'), body: { expectedVersion: a.version } });
    // a is now due at the 30-day redress deadline, b at 48 hours, so b comes first
    for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER']) {
      const r = await call('GET', '/admin/grievances?limit=100', { token: as(role) });
      assert.equal(r.status, 200, role);
      const ids = r.json.items.map((x) => x.id);
      assert.ok(ids.indexOf(b.id) < ids.indexOf(a.id), `${role}: due-first order`);
    }
    assert.equal((await call('GET', '/admin/grievances', { token: as('MARKETING') })).status, 403);
    assert.equal((await call('GET', '/admin/grievances', { token: who.token })).status, 403);
    assert.equal((await call('GET', `/admin/grievances/${a.id}`, { token: as('MARKETING') })).status, 403);
    assert.equal((await call('GET', `/admin/grievances/${a.id}`, { token: as('ASSISTANT_MANAGER') })).status, 200);
    const page1 = await call('GET', '/admin/grievances?limit=1', { token: T() });
    assert.equal(page1.json.items.length, 1);
    assert.ok(page1.json.nextCursor);
    const page2 = await call('GET', `/admin/grievances?limit=1&cursor=${page1.json.nextCursor}`, { token: T() });
    assert.notEqual(page2.json.items[0]?.id, page1.json.items[0].id);
  });

  test('acknowledge records the time, moves the deadline to 30 days, queues the complaint copy once, and Assistant Manager cannot', async () => {
    const who = await customer({ types: ['TRADER'] });
    const g = (await file(who, { description: 'Eggs arrived cracked in three trays.' })).json.data;
    assert.equal((await ack(g, {}, 'ASSISTANT_MANAGER')).status, 403);
    assert.equal((await ack(g, { expectedVersion: 99 })).status, 412);
    const done = await ack(g, { note: 'Checked the order' });
    assert.equal(done.status, 200, JSON.stringify(done.json));
    const r = done.json.data;
    assert.equal(r.status, 'ACKNOWLEDGED');
    assert.ok(r.acknowledgedAt && r.complaintCopyIssuedAt);
    assert.equal(r.version, 2);
    assert.equal(new Date(r.dueAt) - new Date(r.createdAt), 30 * 86400 * 1000);
    const mail = (await sent()).filter((m) => m.payload?.referenceNumber === g.referenceNumber);
    assert.equal(mail.length, 1);
    assert.match(mail[0].to, /@example\.test$/);
    assert.equal(mail[0].payload.description, 'Eggs arrived cracked in three trays.');
    const again = await ack(r);
    assert.equal(again.status, 409);
    assert.equal(again.json.code, 'GRIEVANCE_NOT_OPEN');
    assert.equal((await sent()).filter((m) => m.payload?.referenceNumber === g.referenceNumber).length, 1, 'no second copy');
    const seen = await call('GET', `/customers/me/grievances/${g.id}`, { token: who.token });
    assert.equal(seen.json.data.status, 'ACKNOWLEDGED');
  });

  test('resolve needs an acknowledgement first, is safe to repeat, closes the clock, and the customer can read the resolution', async () => {
    const who = await customer({ types: ['TRADER'] });
    const g = (await file(who)).json.data;
    const early = await resolveIt(g);
    assert.equal(early.status, 409);
    assert.equal(early.json.code, 'GRIEVANCE_NOT_ACKNOWLEDGED');
    const acked = (await ack(g)).json.data;
    assert.equal((await resolveIt(acked, {}, 'ASSISTANT_MANAGER')).status, 403);
    assert.equal((await resolveIt(acked, { resolution: 'x' })).status, 422);
    assert.equal((await resolveIt(acked, { expectedVersion: 1 })).status, 412);
    assert.equal(
      (
        await call('POST', `/admin/grievances/${acked.id}/resolve`, {
          token: T(),
          body: { expectedVersion: acked.version, resolution: 'Decided in your favour.' },
        })
      ).status,
      400,
      'Idempotency-Key required',
    );
    const headers = idem();
    const done = await resolveIt(acked, {}, 'GENERAL_MANAGER', headers);
    assert.equal(done.status, 200, JSON.stringify(done.json));
    assert.equal(done.json.data.status, 'RESOLVED');
    assert.ok(done.json.data.resolvedAt);
    assert.equal(done.json.data.dueAt, undefined, 'no deadline once resolved');
    const replay = await resolveIt(acked, {}, 'GENERAL_MANAGER', headers);
    assert.equal(replay.json.data.version, done.json.data.version, 'same key, same result');
    const closed = await resolveIt(done.json.data);
    assert.equal(closed.status, 409);
    assert.equal(closed.json.code, 'GRIEVANCE_CLOSED');
    const mine = await call('GET', `/customers/me/grievances/${g.id}`, { token: who.token });
    assert.equal(mine.json.data.resolution, 'Refunded by hand after checking the batch.');
    const list = (await call('GET', '/admin/grievances?limit=100', { token: T() })).json.items;
    assert.equal(list[list.length - 1].id === g.id || list.some((x) => x.id === g.id), true);
    const actions = (await ctx.db.collection('auditEvents').find({ targetId: g.id }).toArray()).map((e) => e.action).sort();
    assert.deepEqual(actions, ['GRIEVANCE_ACKNOWLEDGED', 'GRIEVANCE_FILED', 'GRIEVANCE_RESOLVED']);
  });

  test('escalation goes up one level at a time to 3 with a reason, stops there, and is refused once resolved or by Assistant Manager', async () => {
    const who = await customer({ types: ['TRADER'] });
    let g = (await file(who)).json.data;
    assert.equal((await escalate(g, {}, 'ASSISTANT_MANAGER')).status, 403);
    assert.equal((await escalate(g, { reason: 'x' })).status, 422);
    for (const level of [2, 3]) {
      const r = await escalate(g);
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.data.escalationLevel, level);
      g = r.json.data;
    }
    const top = await escalate(g);
    assert.equal(top.status, 409);
    assert.equal(top.json.code, 'MAX_ESCALATION_LEVEL');
    const stored = await ctx.db.collection('grievances').findOne({ _id: new ObjectId(g.id) });
    assert.deepEqual(
      stored.escalations.map((e) => e.level),
      [2, 3],
    );
    const acked = (await ack(g)).json.data;
    const done = (await resolveIt(acked)).json.data;
    const closed = await escalate(done);
    assert.equal(closed.json.code, 'GRIEVANCE_CLOSED');
    const reasons = (await ctx.db.collection('auditEvents').find({ targetId: g.id, action: 'GRIEVANCE_ESCALATED' }).toArray()).map(
      (e) => e.reason,
    );
    assert.deepEqual(reasons, ['Customer has written twice', 'Customer has written twice']);
  });
});
