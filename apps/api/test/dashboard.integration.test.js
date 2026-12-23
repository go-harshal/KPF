// Dashboard, KPI list and sales reports (D-0137) over real HTTP against a real MongoDB replica set.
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

describe('dashboard and sales reports on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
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
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-dashboard' });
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
  const idem = () => ({ 'Idempotency-Key': `idem-${rand(10)}` });
  const orders = () => ctx.db.collection('orders');
  const kpi = (r, id) => r.json.data.widgets.find((w) => w.id === id)?.value;
  const daysAgo = (n) => new Date(Date.now() - n * 86400000);
  // Orders are written straight to the collection (validation bypassed) so the figures can be set exactly.
  async function seed(over = {}) {
    const doc = {
      orderNumber: `KPF-ORD-${String(Math.floor(Math.random() * 1e12)).padStart(12, '0')}`,
      customerUserId: new ObjectId(),
      onboardedBy: null,
      pinCodeId: pinA,
      pinCode: pinAcode,
      selectedCustomerType: 'TRADER',
      status: 'PENDING_APPROVAL',
      subtotalPaise: 100000,
      discountPaise: 10000,
      totalPaise: 90000,
      approvedAt: null,
      quoteId: new ObjectId(),
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...over,
    };
    await orders().insertOne(doc, { bypassDocumentValidation: true });
    return doc;
  }
  const dash = (role, qs = '') => call('GET', `/admin/dashboard${qs}`, { token: as(role) });
  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

  test('the KPI list is fixed and depends on the role; customers and anonymous callers are refused', async () => {
    const counts = {};
    for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING']) {
      const r = await call('GET', '/admin/reports/kpi-catalogue', { token: as(role) });
      assert.equal(r.status, 200, role);
      counts[role] = r.json.items.length;
      assert.equal(r.json.nextCursor, null);
      assert.ok(r.json.items.every((k) => k.roles.includes(role)));
    }
    assert.deepEqual(counts, { SUPER_ADMIN: 57, GENERAL_MANAGER: 57, ASSISTANT_MANAGER: 57, MARKETING: 19 });
    const who = await customer({ types: ['TRADER'], address: false });
    assert.equal((await call('GET', '/admin/reports/kpi-catalogue', { token: who.token })).status, 403);
    assert.equal((await call('GET', '/admin/reports/kpi-catalogue')).status, 401);
    assert.equal((await call('GET', '/admin/dashboard', { token: who.token })).status, 403);
  });

  test('dashboard figures: orders counted by order date, cancelled and rejected left out of money, a custom range and bad input', async () => {
    await orders().deleteMany({});
    await seed();
    await seed({ status: 'COMPLETED', approvedAt: new Date(), subtotalPaise: 200000, discountPaise: 0, totalPaise: 200000 });
    await seed({ status: 'CANCELLED' });
    await seed({ status: 'REJECTED' });
    await seed({ createdAt: daysAgo(100), subtotalPaise: 999999, discountPaise: 0, totalPaise: 999999 });
    const r = await dash('SUPER_ADMIN', `?range=CUSTOM&from=${today}&to=${today}`);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.data.role, 'SUPER_ADMIN');
    assert.deepEqual(r.json.data.dateRange, { range: 'CUSTOM', from: today, to: today, timeZone: 'Asia/Kolkata' });
    const want = {
      orders_placed: 4,
      orders_pending_approval: 1,
      orders_approved: 1,
      orders_rejected: 1,
      orders_cancelled: 1,
      orders_completed: 1,
      gross_order_value: 300000,
      discount_given: 10000,
      net_order_value: 290000,
      average_order_value: 145000,
      orders_with_coupon: 1,
      repeat_customers: 0,
    };
    for (const [id, v] of Object.entries(want)) assert.equal(kpi(r, id), v, id);
    assert.equal(r.json.data.widgets.length, 57);
    const wide = await dash('GENERAL_MANAGER', '?range=FINANCIAL_YEAR');
    assert.equal(wide.status, 200);
    assert.doesNotMatch(r.headers.get('etag') ?? '', /^"\d+"$/, 'no saved choice yet, so no version');
    for (const qs of ['?range=SOMEDAY', '?range=CUSTOM', `?range=CUSTOM&from=${today}&to=2000-01-01`, `?from=${today}`, '?limit=5'])
      assert.equal((await dash('SUPER_ADMIN', qs)).status, 422, qs);
  });

  test('comparison with the period before: each figure of the period has its earlier value, figures of this moment none', async () => {
    await orders().deleteMany({});
    await seed();
    await seed({ createdAt: daysAgo(1) });
    await seed({ createdAt: daysAgo(1) });
    const r = await dash('SUPER_ADMIN', `?range=CUSTOM&from=${today}&to=${today}&compare=PREVIOUS`);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const card = (id) => r.json.data.widgets.find((w) => w.id === id);
    assert.equal(card('orders_placed').value, 1);
    // today is still running, so yesterday is counted only up to the same time of day: seeded a day ago to the moment, or just before
    assert.equal(r.json.data.comparedWith.sameElapsed, true);
    assert.ok([0, 2].includes(card('orders_placed').previous), String(card('orders_placed').previous));
    assert.equal('previous' in card('tickets_open'), false);
    const whole = await dash('SUPER_ADMIN', '?range=YESTERDAY&compare=PREVIOUS');
    assert.equal(whole.json.data.comparedWith.sameElapsed, false);
    assert.equal(whole.json.data.widgets.find((w) => w.id === 'orders_placed').value, 2);
    assert.equal((await dash('SUPER_ADMIN', '?compare=LAST_YEAR')).status, 422);
    assert.equal((await dash('SUPER_ADMIN', '?range=MONTH')).json.data.comparedWith, undefined);
  });

  test('manager figures: registrations, approvals and tickets; Marketing gets no such cards', async () => {
    const before = await dash('ASSISTANT_MANAGER', '?range=TODAY');
    const t0 = kpi(before, 'tickets_open');
    const c = await customer({ types: ['TRADER'], address: false });
    await call('POST', '/tickets', {
      token: c.token,
      body: { title: 'Need help', description: 'Please help me.', category: 'ORDER', priority: 'NORMAL' },
      headers: idem(),
    });
    const after = await dash('ASSISTANT_MANAGER', '?range=TODAY');
    assert.equal(kpi(after, 'tickets_open'), t0 + 1);
    assert.equal(kpi(after, 'tickets_opened') >= 1, true);
    assert.equal(kpi(after, 'new_registrations') >= 1, true);
    assert.equal(kpi(after, 'active_customers') >= 1, true);
    assert.equal(kpi(after, 'registrations_approved'), kpi(before, 'registrations_approved'), 'no decision was recorded');
    // decisions are counted by the day they were made
    const decision = (d) => ({ decision: d, actorId: new ObjectId(), actorName: 'A', actorRole: 'GENERAL_MANAGER', at: new Date() });
    await ctx.db
      .collection('customerProfiles')
      .updateOne(
        { 'approval.status': 'APPROVED' },
        { $push: { 'approval.history': { $each: [decision('REJECTED'), decision('OVERRIDE_APPROVED')] } } },
      );
    const decidedNow = await dash('ASSISTANT_MANAGER', '?range=TODAY');
    assert.equal(kpi(decidedNow, 'registrations_approved'), kpi(before, 'registrations_approved') + 1);
    assert.equal(kpi(decidedNow, 'registrations_rejected'), kpi(before, 'registrations_rejected') + 1);
    assert.equal(kpi(after, 'oldest_open_ticket_days'), 0, 'the only open tickets were made just now');
    // one ticket resolved five and a half hours after it was opened counts as five whole hours
    const tickets = ctx.db.collection('tickets');
    await tickets.deleteMany({ status: 'RESOLVED' });
    const now = new Date();
    await tickets.insertOne(
      { status: 'RESOLVED', createdAt: new Date(now.getTime() - 5.5 * 3_600_000), resolvedAt: now },
      { bypassDocumentValidation: true },
    );
    await tickets.insertOne(
      { status: 'REOPENED', createdAt: new Date(now.getTime() - 3.2 * 86_400_000), resolvedAt: null },
      { bypassDocumentValidation: true },
    );
    const later = await dash('ASSISTANT_MANAGER', '?range=TODAY');
    assert.equal(kpi(later, 'ticket_resolution_hours'), 5);
    assert.equal(kpi(later, 'tickets_reopened'), 1);
    assert.equal(kpi(later, 'oldest_open_ticket_days'), 3);
    await tickets.deleteMany({ _id: { $exists: true }, title: { $exists: false } });
    const m = await dash('MARKETING');
    assert.equal(m.status, 200);
    assert.deepEqual(
      m.json.data.widgets.filter((w) => /\.(customers|support)$/.test(w.permissionKey)).map((w) => w.id),
      ['onboarded_customers'],
      'the one customer card Marketing has: its own onboarding',
    );
  });

  test('trend: one point per India-time day with zeros, cancelled and rejected left out; action queue counts what is waiting', async () => {
    await orders().deleteMany({});
    const istDay = (d) => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);
    const yesterday = istDay(daysAgo(1));
    const dayBefore = istDay(daysAgo(2));
    await seed({ totalPaise: 90000 });
    await seed({ totalPaise: 50000, status: 'COMPLETED', createdAt: daysAgo(1) });
    await seed({ status: 'CANCELLED' });
    const t = await call('GET', `/admin/dashboard/trend?range=CUSTOM&from=${dayBefore}&to=${today}`, { token: as('SUPER_ADMIN') });
    assert.equal(t.status, 200, JSON.stringify(t.json));
    assert.deepEqual(t.json.data.dateRange, { range: 'CUSTOM', from: dayBefore, to: today, timeZone: 'Asia/Kolkata' });
    assert.deepEqual(t.json.data.points, [
      { date: dayBefore, orders: 0, netSalesPaise: 0 },
      { date: yesterday, orders: 1, netSalesPaise: 50000 },
      { date: today, orders: 1, netSalesPaise: 90000 },
    ]);
    for (const qs of ['?range=SOMEDAY', '?limit=5', `?from=${today}`])
      assert.equal((await call('GET', `/admin/dashboard/trend${qs}`, { token: as('SUPER_ADMIN') })).status, 422, qs);
    const q = await call('GET', '/admin/dashboard/action-queue', { token: as('GENERAL_MANAGER') });
    assert.equal(q.status, 200, JSON.stringify(q.json));
    assert.deepEqual(
      q.json.data.items.map((i) => i.id),
      ['ORDERS_AWAITING_APPROVAL', 'CUSTOMERS_AWAITING_APPROVAL', 'OPEN_TICKETS', 'PAYMENTS_NEEDING_REVIEW'],
    );
    assert.equal(q.json.data.items[0].count, 1, 'only the first seeded order is still pending approval');
    const m = await call('GET', '/admin/dashboard/action-queue', { token: as('MARKETING') });
    assert.equal(m.status, 200);
    assert.deepEqual(
      m.json.data.items.map((i) => i.id),
      ['ORDERS_AWAITING_APPROVAL'],
    );
    assert.equal(m.json.data.items[0].count, 0, 'no assigned PIN code or onboarded customer, so nothing in scope');
    const who = await customer({ types: ['TRADER'], address: false });
    for (const path of ['/admin/dashboard/trend', '/admin/dashboard/action-queue']) {
      assert.equal((await call('GET', path, { token: who.token })).status, 403, path);
      assert.equal((await call('GET', path)).status, 401, path);
    }
  });

  test('low-stock threshold setting and the two queue items it feeds', async () => {
    const put = (role, body, headers = {}) => call('PATCH', '/admin/settings/LOW_STOCK_THRESHOLD', { token: as(role), body, headers });
    const queue = async (role) => (await call('GET', '/admin/dashboard/action-queue', { token: as(role) })).json.data.items;
    const count = (items, id) => items.find((i) => i.id === id)?.count;
    assert.equal(count(await queue('GENERAL_MANAGER'), 'LOW_STOCK_ITEMS'), undefined, 'no threshold yet, so no low-stock item');
    // who may touch it
    assert.equal((await put('MARKETING', { value: { quantity: 20 } })).status, 403);
    assert.equal((await put('ASSISTANT_MANAGER', { value: { quantity: 20 } })).status, 403, 'read grant only');
    assert.equal(
      (await call('PATCH', '/admin/settings/SOMETHING_ELSE', { token: as('SUPER_ADMIN'), body: { value: { a: 1 } } })).status,
      404,
    );
    // values
    for (const value of [{ quantity: -1 }, { quantity: 1.5 }, { quantity: 1000001 }, { quantity: '5' }, {}, { quantity: 5, extra: 1 }])
      assert.equal((await put('GENERAL_MANAGER', { value })).status, 422, JSON.stringify(value));
    // first save, then versions
    const first = await put('GENERAL_MANAGER', { value: { quantity: 20 } });
    assert.equal(first.status, 200, JSON.stringify(first.json));
    assert.equal(first.json.data.version, 1);
    assert.equal(first.headers.get('etag'), '"1"');
    assert.equal((await put('GENERAL_MANAGER', { value: { quantity: 30 } })).status, 428);
    assert.equal((await put('GENERAL_MANAGER', { value: { quantity: 30 } }, { 'If-Match': '"7"' })).status, 412);
    const second = await put('SUPER_ADMIN', { value: { quantity: 20 }, reason: 'Test' }, { 'If-Match': '"1"' });
    assert.equal(second.status, 200, JSON.stringify(second.json));
    assert.equal(second.json.data.version, 2);
    const got = await call('GET', '/admin/settings/LOW_STOCK_THRESHOLD', { token: as('GENERAL_MANAGER') });
    assert.deepEqual(got.json.data.value, { quantity: 20 });
    assert.deepEqual((await call('GET', '/admin/settings', { token: as('ASSISTANT_MANAGER') })).json.items, []);
    assert.equal((await call('GET', '/admin/settings/LOW_STOCK_THRESHOLD', { token: as('ASSISTANT_MANAGER') })).status, 404);
    // stock lines at or below 20 units count; 50 units does not
    const line = (units) => ({
      locationCode: 'CENTRAL',
      productId: new ObjectId(),
      variantId: new ObjectId(),
      unitCode: 'KG',
      onHandMicro: units * 1000000,
      version: 1,
      updatedAt: new Date(),
    });
    const before = count(await queue('GENERAL_MANAGER'), 'LOW_STOCK_ITEMS');
    await ctx.db.collection('inventoryBalances').insertMany([line(5), line(20), line(50)], { bypassDocumentValidation: true });
    assert.equal(count(await queue('GENERAL_MANAGER'), 'LOW_STOCK_ITEMS'), before + 2);
    assert.equal(count(await queue('ASSISTANT_MANAGER'), 'LOW_STOCK_ITEMS'), undefined, 'not shown to Assistant Manager');
    // payments needing review: a refund is due, or the payment is disputed
    const pay = (over) => ({
      orderId: new ObjectId(),
      customerUserId: new ObjectId(),
      provider: 'RAZORPAY',
      providerOrderId: `order_${new ObjectId()}`,
      status: 'CAPTURED',
      amountPaise: 1000,
      currency: 'INR',
      priceHash: 'x',
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...over,
    });
    const p0 = count(await queue('SUPER_ADMIN'), 'PAYMENTS_NEEDING_REVIEW');
    await ctx.db
      .collection('payments')
      .insertMany([pay({ refundRequired: true }), pay({ status: 'DISPUTED' }), pay({})], { bypassDocumentValidation: true });
    assert.equal(count(await queue('SUPER_ADMIN'), 'PAYMENTS_NEEDING_REVIEW'), p0 + 2);
    // the change is on the audit trail with old and new value
    const audit = await ctx.db.collection('auditEvents').find({ action: 'SETTING_CHANGED', targetId: 'LOW_STOCK_THRESHOLD' }).toArray();
    assert.equal(audit.length, 2);
  });

  test('WhatsApp destination: Super Admin saves it, anyone can read it, nothing is shown before (PRD 17.4)', async () => {
    const save = (role, value, headers = {}) =>
      call('PATCH', '/admin/settings/WHATSAPP_CONTACT', { token: as(role), body: { value }, headers });
    const hours = { opens: '10:00', closes: '18:00' };
    assert.deepEqual((await call('GET', '/contact')).json.data, { whatsapp: null, pickup: { hours } });
    const good = { number: '+91 98765-43210', message: { en: 'Hello', hi: '' } };
    assert.equal((await save('GENERAL_MANAGER', good)).status, 404, 'the General Manager cannot reach this setting');
    for (const value of [
      { number: '9876543210', message: { en: 'Hi' } },
      { number: '+91987', message: { en: 'Hi' } },
      { number: '+919876543210', message: { en: '  ' } },
      { number: '+919876543210', message: { en: 'two\nlines' } },
      { number: '+919876543210', message: { en: 'x'.repeat(201) } },
      { number: '+919876543210', message: { en: 'Hi', fr: 'Salut' } },
      { number: '+919876543210' },
    ])
      assert.equal((await save('SUPER_ADMIN', value)).status, 422, JSON.stringify(value));
    const first = await save('SUPER_ADMIN', good);
    assert.equal(first.status, 200, JSON.stringify(first.json));
    const read = await call('GET', '/contact');
    assert.deepEqual(read.json.data, { whatsapp: { number: '+919876543210', message: { en: 'Hello' } }, pickup: { hours } });
    const listed = await call('GET', '/admin/settings', { token: as('GENERAL_MANAGER') });
    assert.ok(!listed.json.items.some((i) => i.key === 'WHATSAPP_CONTACT'));
  });

  test('collection point and hours: shown to anyone; the address only once validated; the hours only by the Super Admin (PRD 12.5)', async () => {
    const save = (role, value) => call('PATCH', '/admin/settings/PICKUP_HOURS', { token: as(role), body: { value } });
    const read = async () => (await call('GET', '/contact')).json.data.pickup;
    const places = ctx.db.collection('inventoryLocations');
    await places.deleteMany({});
    const doc = {
      code: 'CENTRAL',
      name: 'Test farm',
      address: 'Test address, not real',
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    await places.insertOne({ ...doc, validatedAt: null, validatedBy: null });
    assert.equal((await read()).place, undefined, 'not shown before it is validated');
    await places.updateOne({ code: 'CENTRAL' }, { $set: { validatedAt: new Date() } });
    assert.deepEqual((await read()).place, { name: 'Test farm', address: 'Test address, not real' });
    assert.equal((await save('GENERAL_MANAGER', { opens: '09:00', closes: '17:00' })).status, 404);
    for (const value of [
      { opens: '18:00', closes: '10:00' },
      { opens: '10:00', closes: '10:00' },
      { opens: '9:00', closes: '17:00' },
      { opens: '10:00' },
    ])
      assert.equal((await save('SUPER_ADMIN', value)).status, 422, JSON.stringify(value));
    assert.equal((await save('SUPER_ADMIN', { opens: '09:00', closes: '17:30' })).status, 200);
    assert.deepEqual((await read()).hours, { opens: '09:00', closes: '17:30' });
    // PRD 3.2: the optional same-day cut-off (D-0320)
    assert.equal((await read()).sameDayCutoff, undefined);
    const held = await call('GET', '/admin/settings/PICKUP_HOURS', { token: as('SUPER_ADMIN') });
    const next = (value, etag) =>
      call('PATCH', '/admin/settings/PICKUP_HOURS', { token: as('SUPER_ADMIN'), body: { value }, headers: { 'If-Match': etag } });
    const tag = held.headers.get('etag');
    for (const sameDayCutoff of ['17:30', '23:00', '4pm', 16])
      assert.equal((await next({ opens: '09:00', closes: '17:30', sameDayCutoff }, tag)).status, 422, String(sameDayCutoff));
    const cut = await next({ opens: '09:00', closes: '17:30', sameDayCutoff: '15:00' }, tag);
    assert.equal(cut.status, 200, JSON.stringify(cut.json));
    assert.equal((await read()).sameDayCutoff, '15:00');
    const none = await next({ opens: '09:00', closes: '17:30', sameDayCutoff: null }, cut.headers.get('etag'));
    assert.equal(none.status, 200, JSON.stringify(none.json));
    assert.equal((await read()).sameDayCutoff, undefined);
    await places.deleteMany({});
  });

  test('P1-750 advance orders: only the Super Admin; the apps are told the window only while it is switched on (PRD 12.5; D-0326)', async () => {
    const save = (role, value, etag) =>
      call('PATCH', '/admin/settings/ADVANCE_ORDERS', {
        token: as(role),
        body: { value },
        ...(etag ? { headers: { 'If-Match': etag } } : {}),
      });
    const read = async () => (await call('GET', '/contact')).json.data.pickup?.advance;
    await ctx.db.collection('settings').deleteOne({ key: 'ADVANCE_ORDERS' });
    assert.equal(await read(), undefined, 'off until the Super Admin switches it on');
    const on = { enabled: true, maxDaysAhead: 14, note: { en: 'Ask a day early.' } };
    assert.equal((await save('GENERAL_MANAGER', on)).status, 404);
    for (const value of [
      { enabled: 'yes', maxDaysAhead: 14 },
      { enabled: true },
      { enabled: true, maxDaysAhead: 0 },
      { enabled: true, maxDaysAhead: 61 },
      { enabled: true, maxDaysAhead: 2.5 },
      { ...on, slot: 'morning' },
      { enabled: true, maxDaysAhead: 14, note: { hi: 'पहले' } },
    ])
      assert.equal((await save('SUPER_ADMIN', value)).status, 422, JSON.stringify(value));
    const first = await save('SUPER_ADMIN', on);
    assert.equal(first.status, 200, JSON.stringify(first.json));
    assert.deepEqual(await read(), { maxDaysAhead: 14, note: { en: 'Ask a day early.' } });
    const off = await save('SUPER_ADMIN', { ...on, enabled: false }, first.headers.get('etag'));
    assert.equal(off.status, 200, JSON.stringify(off.json));
    assert.equal(await read(), undefined);
  });

  test('support categories: only the Super Admin; anyone may read them once saved (PRD 18.1; D-0257)', async () => {
    const save = (role, value) => call('PATCH', '/admin/settings/TICKET_CATEGORIES', { token: as(role), body: { value } });
    const read = async () => (await call('GET', '/contact')).json.data.ticketCategories;
    assert.equal(await read(), undefined, 'the apps use their own list until one is saved');
    assert.equal((await save('GENERAL_MANAGER', { categories: [{ en: 'Order' }] })).status, 404);
    for (const categories of [
      [],
      [{ hi: 'ऑर्डर' }],
      [{ en: 'x'.repeat(61) }],
      [{ en: 'Order' }, { en: 'order' }],
      Array.from({ length: 13 }, (_, i) => ({ en: `Kind ${i}` })),
    ])
      assert.equal((await save('SUPER_ADMIN', { categories })).status, 422, JSON.stringify(categories).slice(0, 60));
    const saved = await save('SUPER_ADMIN', { categories: [{ en: ' Order issue ', hi: 'ऑर्डर' }, { en: 'Feed' }] });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    assert.deepEqual(await read(), [{ en: 'Order issue', hi: 'ऑर्डर' }, { en: 'Feed' }]);
  });

  test('closure dates: only the Super Admin; customers see the coming ones with the message (PRD 3.2; D-0256)', async () => {
    const save = (role, value) => call('PATCH', '/admin/settings/FARM_CLOSURES', { token: as(role), body: { value } });
    const read = async () => (await call('GET', '/contact')).json.data.pickup;
    assert.equal((await save('GENERAL_MANAGER', { dates: [], note: {} })).status, 404);
    for (const value of [
      { dates: ['2027-02-30'], note: {} },
      { dates: ['26-01-2027'], note: {} },
      { dates: '2027-01-26', note: {} },
      { dates: [], note: { hi: 'बंद' } },
      { dates: [] },
    ])
      assert.equal((await save('SUPER_ADMIN', value)).status, 422, JSON.stringify(value));
    const first = await save('SUPER_ADMIN', {
      dates: ['2099-02-01', '2001-01-01', '2099-01-26', '2099-02-01'],
      note: { en: 'Closed for the holiday' },
    });
    assert.equal(first.status, 200, JSON.stringify(first.json));
    assert.deepEqual(first.json.data.value.dates, ['2001-01-01', '2099-01-26', '2099-02-01']);
    const shown = await read();
    assert.deepEqual(shown.closedOn, ['2099-01-26', '2099-02-01'], 'a day that has passed is not shown');
    assert.deepEqual(shown.notice, { en: 'Closed for the holiday' });
    await ctx.db.collection('settings').updateOne({ key: 'FARM_CLOSURES' }, { $set: { 'value.dates': ['2001-01-01'] } });
    const after = await read();
    assert.equal(after.closedOn, undefined);
    assert.equal(after.notice, undefined, 'the message goes with the last closure');
  });

  test('Marketing sees only orders onboarded by them in their assigned PIN codes', async () => {
    await orders().deleteMany({});
    await seed({ onboardedBy: new ObjectId(staff.MARKETING.id) });
    await seed();
    const none = await dash('MARKETING', '?range=TODAY');
    assert.equal(kpi(none, 'orders_placed'), 0, 'no assigned PIN code yet');
    await ctx.db.collection('marketingPinAssignments').insertOne({
      marketingUserId: new ObjectId(staff.MARKETING.id),
      pinCodeIds: [pinA],
      effectiveFrom: new Date(Date.now() - 86400000),
      effectiveTo: null,
      assignedBy: new ObjectId(staff.SUPER_ADMIN.id),
      active: true,
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const mine = await dash('MARKETING', '?range=TODAY');
    assert.equal(kpi(mine, 'orders_placed'), 1);
    assert.equal(kpi(mine, 'net_order_value'), 90000);
    assert.equal(kpi(await dash('SUPER_ADMIN', '?range=TODAY'), 'orders_placed'), 2);
    const saved = await call('PUT', '/admin/dashboard/preferences', {
      token: as('MARKETING'),
      body: { selectedKpiIds: ['orders_placed'] },
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    assert.equal(kpi(saved, 'orders_placed'), 1, 'the answer to a save is scoped too');
    await ctx.db.collection('dashboardPreferences').deleteMany({ userId: new ObjectId(staff.MARKETING.id) });
  });

  test('onboarding, approval rate, first orders, first response and stock issue or wastage cards (PRD 16.2)', async () => {
    const profiles = ctx.db.collection('customerProfiles');
    const all = async () => dash('SUPER_ADMIN', '?range=TODAY');
    const mine = async () => kpi(await dash('MARKETING', '?range=TODAY'), 'onboarded_customers');
    await orders().deleteMany({});
    await ctx.db.collection('tickets').deleteMany({});
    await profiles.deleteMany({});
    await ctx.db.collection('inventoryMovements').deleteMany({});
    const now = new Date();
    const profile = (over = {}) =>
      profiles.insertOne(
        { userId: new ObjectId(), createdAt: now, approval: { status: 'PENDING', history: [] }, ...over },
        { bypassDocumentValidation: true },
      );
    const me = new ObjectId(staff.MARKETING.id);
    await profile({ createdByMarketingUserId: me, primaryPinCodeId: pinA });
    await profile({ createdByMarketingUserId: me, primaryPinCodeId: new ObjectId() }); // not an assigned PIN code
    await profile({ createdByMarketingUserId: new ObjectId(), primaryPinCodeId: pinA }); // somebody else's
    await profile({ createdByMarketingUserId: me, primaryPinCodeId: pinA, approval: { status: 'DRAFT', history: [] } });
    assert.equal(kpi(await all(), 'onboarded_customers'), 3);
    assert.equal(await mine(), 1);

    let r = await all();
    assert.equal(kpi(r, 'registration_approval_rate'), 0);
    assert.equal(kpi(r, 'first_order_rate'), 0);
    assert.equal(kpi(r, 'ticket_first_response_hours'), 0);
    const approved = (decision) => ({ status: 'APPROVED', history: [{ decision, at: now }] });
    const buyer = new ObjectId();
    await profile({ userId: buyer, approval: approved('APPROVED') });
    await profile({ approval: approved('APPROVED') });
    await profile({ approval: approved('APPROVED') });
    await profile({ approval: { status: 'REJECTED', history: [{ decision: 'REJECTED', at: now }] } });
    await seed({ customerUserId: buyer });
    await seed({ customerUserId: buyer });
    r = await all();
    assert.equal(kpi(r, 'registration_approval_rate'), 75);
    assert.equal(kpi(r, 'first_order_rate'), 33, 'one of three approved customers, however many orders');

    const hoursAgo = (h) => new Date(now.getTime() - h * 3_600_000);
    const ticket = async (createdByType, replyAfterHours) => {
      const _id = new ObjectId();
      const createdAt = hoursAgo(10);
      await ctx.db
        .collection('tickets')
        .insertOne({ _id, status: 'ASSIGNED', createdByType, createdAt }, { bypassDocumentValidation: true });
      for (const h of replyAfterHours)
        await ctx.db
          .collection('ticketMessages')
          .insertOne({ ticketId: _id, authorType: 'STAFF', createdAt: hoursAgo(10 - h) }, { bypassDocumentValidation: true });
    };
    await ticket('CUSTOMER', [2, 9]);
    await ticket('CUSTOMER', [5]);
    await ticket('CUSTOMER', []);
    await ticket('STAFF', [1]);
    const spans = await dash('SUPER_ADMIN', '?range=WEEK');
    assert.equal(kpi(spans, 'ticket_first_response_hours'), 3, 'mean of 2 and 5 hours, whole hours; staff and unanswered left out');

    for (const movementType of ['STOCK_ISSUE', 'WASTAGE', 'WASTAGE', 'ADJUSTMENT_OUT'])
      await ctx.db.collection('inventoryMovements').insertOne({ movementType, postedAt: new Date() }, { bypassDocumentValidation: true });
    r = await all();
    assert.equal(kpi(r, 'stock_issues'), 1);
    assert.equal(kpi(r, 'stock_wastage'), 2);
    assert.equal(kpi(r, 'stock_adjustments'), 1);
  });

  test('order frequency, repeat rate, stock problem and on-time ticket cards (PRD 16.2)', async () => {
    await orders().deleteMany({});
    await ctx.db.collection('tickets').deleteMany({});
    await ctx.db.collection('inventoryMovements').deleteMany({});
    await ctx.db.collection('inventoryBalances').deleteMany({});
    await ctx.db.collection('stockExceptions').deleteMany({});
    const all = async () => dash('SUPER_ADMIN', '?range=TODAY');
    const buyer = new ObjectId();
    await seed({ customerUserId: buyer });
    await seed({ customerUserId: buyer });
    await seed({ customerUserId: new ObjectId() });
    let r = await all();
    assert.equal(kpi(r, 'repeat_customer_rate'), 50);
    assert.equal(kpi(r, 'orders_per_customer'), 1.5);
    assert.ok(kpi(r, 'products_per_order') >= 0);
    assert.equal(kpi(r, 'low_stock_products'), 0, 'no threshold set');
    assert.equal(kpi(r, 'tickets_on_time_rate'), 0, 'no target set');

    const loose = (name, doc) => ctx.db.collection(name).insertOne(doc, { bypassDocumentValidation: true });
    const settings = ctx.db.collection('settings');
    await settings.deleteMany({ key: { $in: ['LOW_STOCK_THRESHOLD', 'TICKET_TARGETS', 'TICKET_POLICY'] } });
    await settings.insertMany(
      [
        { key: 'LOW_STOCK_THRESHOLD', value: { quantity: 5 } },
        { key: 'TICKET_TARGETS', value: { targets: { NORMAL: { respondHours: 1, resolveHours: 4 } } } },
      ],
      { bypassDocumentValidation: true },
    );
    for (const onHandMicro of [3_000_000, 5_000_000, 9_000_000])
      await loose('inventoryBalances', { locationCode: 'CENTRAL', productId: new ObjectId(), variantId: null, onHandMicro });
    await loose('stockExceptions', { status: 'OPEN' });
    await loose('stockExceptions', { status: 'RESOLVED' });
    await loose('inventoryMovements', { movementType: 'COUNT_VARIANCE', postedAt: new Date() });
    const now = Date.now();
    const resolved = (priority, tookHours) =>
      loose('tickets', {
        status: 'RESOLVED',
        priority,
        createdAt: new Date(now - tookHours * 3_600_000),
        resolvedAt: new Date(now),
      });
    await resolved('NORMAL', 2);
    await resolved('NORMAL', 3);
    await resolved('NORMAL', 9);
    await resolved('HIGH', 90); // no target for this priority
    r = await dash('SUPER_ADMIN', '?range=WEEK');
    assert.equal(kpi(r, 'low_stock_products'), 2);
    assert.equal(kpi(r, 'open_stock_exceptions'), 1);
    assert.equal(kpi(r, 'stock_count_differences'), 1);
    assert.equal(kpi(r, 'tickets_on_time_rate'), 66);
    await settings.deleteMany({ key: { $in: ['LOW_STOCK_THRESHOLD', 'TICKET_TARGETS'] } });
    await ctx.db.collection('inventoryBalances').deleteMany({});
    await ctx.db.collection('stockExceptions').deleteMany({});
  });

  test('preferences: choose and order cards; only permitted cards; the version rules; each person has their own', async () => {
    const put = (role, body, headers = {}) => call('PUT', '/admin/dashboard/preferences', { token: as(role), body, headers });
    assert.equal((await put('MARKETING', { selectedKpiIds: ['tickets_open'] })).status, 422, 'not a Marketing card');
    assert.equal((await put('SUPER_ADMIN', { selectedKpiIds: ['nonsense'] })).status, 422);
    assert.equal(
      (await put('SUPER_ADMIN', { selectedKpiIds: ['orders_placed', 'orders_placed'] })).status,
      422,
      'a unique list is required by the contract',
    );
    assert.equal(
      (await put('SUPER_ADMIN', { selectedKpiIds: ['orders_placed'], layout: [{ kpiId: 'tickets_open', position: 0 }] })).status,
      422,
    );
    const first = await put('SUPER_ADMIN', {
      selectedKpiIds: ['orders_placed', 'tickets_open', 'net_order_value'],
      layout: [
        { kpiId: 'net_order_value', position: 0 },
        { kpiId: 'orders_placed', position: 1 },
      ],
    });
    assert.equal(first.status, 200, JSON.stringify(first.json));
    assert.deepEqual(
      first.json.data.widgets.map((w) => w.id),
      ['net_order_value', 'orders_placed', 'tickets_open'],
    );
    assert.equal(first.headers.get('etag'), '"1"');
    assert.equal((await put('SUPER_ADMIN', { selectedKpiIds: ['orders_placed'] })).status, 428, 'a change needs the version');
    assert.equal((await put('SUPER_ADMIN', { selectedKpiIds: ['orders_placed'] }, { 'If-Match': '"7"' })).status, 412);
    const second = await put('SUPER_ADMIN', { selectedKpiIds: ['orders_placed'] }, { 'If-Match': '"1"' });
    assert.equal(second.status, 200, JSON.stringify(second.json));
    assert.equal(second.headers.get('etag'), '"2"');
    const read = await dash('SUPER_ADMIN');
    assert.deepEqual(
      read.json.data.widgets.map((w) => w.id),
      ['orders_placed'],
    );
    assert.equal(read.headers.get('etag'), '"2"');
    assert.equal((await dash('GENERAL_MANAGER')).json.data.widgets.length, 57, 'another user keeps the defaults');
    assert.equal((await put('SUPER_ADMIN', { selectedKpiIds: [] }, { 'If-Match': '"2"' })).status, 200);
  });

  test('monthly and yearly sales reports: totals and breakdown, other months left out, bad input refused, Marketing and customers refused, every view audited', async () => {
    await orders().deleteMany({});
    const may = new Date('2026-05-10T06:00:00Z');
    await seed({ createdAt: may });
    await seed({ createdAt: may, selectedCustomerType: 'RESTAURANT', subtotalPaise: 50000, discountPaise: 0, totalPaise: 50000 });
    await seed({ createdAt: may, status: 'CANCELLED' });
    await seed({ createdAt: new Date('2026-04-30T18:29:00Z') }); // 30 April 23:59 in India
    await seed({ createdAt: new Date('2026-06-10T06:00:00Z') });
    const m = await call('GET', '/admin/reports/sales/monthly?year=2026&month=5', { token: as('GENERAL_MANAGER') });
    assert.equal(m.status, 200, JSON.stringify(m.json));
    const d = m.json.data;
    assert.deepEqual(
      [d.period, d.basis, d.totalOrders, d.grossSalesPaise, d.discountPaise, d.refundPaise, d.netSalesPaise, d.currency],
      ['2026-05', 'ORDER_DATE', 2, 150000, 10000, 0, 140000, 'INR'],
    );
    assert.deepEqual(
      d.breakdown.filter((b) => b.dimension === 'CUSTOMER_TYPE').map((b) => [b.key, b.orders, b.netSalesPaise]),
      [
        ['RESTAURANT', 1, 50000],
        ['TRADER', 1, 90000],
      ],
    );
    assert.deepEqual(
      d.breakdown.filter((b) => b.dimension === 'PIN_CODE').map((b) => [b.key, b.orders]),
      [[pinAcode, 2]],
    );
    const only = await call('GET', '/admin/reports/sales/monthly?year=2026&month=5&customerType=RESTAURANT', { token: T() });
    assert.equal(only.json.data.totalOrders, 1);
    const y = await call('GET', '/admin/reports/sales/yearly?financialYear=2026-27', { token: T() });
    assert.equal(y.status, 200, JSON.stringify(y.json));
    assert.equal(y.json.data.totalOrders, 4, 'April 2026 to June 2026 orders, with the 30 April late order');
    const prior = await call('GET', '/admin/reports/sales/yearly?financialYear=2025-26', { token: T() });
    assert.equal(prior.json.data.totalOrders, 0);
    const byPin = await call('GET', `/admin/reports/sales/monthly?year=2026&month=5&pinCodeId=${new ObjectId()}`, { token: T() });
    assert.equal(byPin.json.data.totalOrders, 0);
    for (const qs of [
      '?year=2026',
      '?year=2026&month=13',
      '?year=abc&month=5',
      '?year=2026&month=5&customerType=KING',
      '?year=2026&month=5&pinCodeId=zz',
      '?year=2026&month=5&limit=3',
    ])
      assert.equal((await call('GET', `/admin/reports/sales/monthly${qs}`, { token: T() })).status, 422, qs);
    for (const qs of ['', '?financialYear=2026', '?financialYear=2026-28'])
      assert.equal((await call('GET', `/admin/reports/sales/yearly${qs}`, { token: T() })).status, 422, qs);
    assert.equal((await call('GET', '/admin/reports/sales/monthly?year=2026&month=5', { token: as('MARKETING') })).status, 403);
    assert.equal((await call('GET', '/admin/reports/sales/monthly?year=2026&month=5')).status, 401);
    const who = await customer({ types: ['TRADER'], address: false });
    assert.equal((await call('GET', '/admin/reports/sales/yearly?financialYear=2026-27', { token: who.token })).status, 403);
    const events = await ctx.db.collection('auditEvents').find({ action: 'REPORT_VIEWED' }).toArray();
    assert.equal(events.length, 5, 'one per successful view');
    assert.equal(
      events.every((e) => e.module === 'reports'),
      true,
    );
  });

  test('sales report dimensions: product, category, customer, District, Taluka, Marketing member and manager add up', async () => {
    await orders().deleteMany({});
    const at = new Date('2026-07-10T06:00:00Z');
    const [boss, member, buyer, categoryId, eggs, birds, addressId] = Array.from({ length: 7 }, () => new ObjectId());
    const raw = (name, doc) => ctx.db.collection(name).insertOne(doc, { bypassDocumentValidation: true });
    await raw('users', { _id: boss, principalType: 'MANAGEMENT', fullName: 'Boss B', emailKey: `b${boss}`, mobileKey: `b${boss}` });
    await raw('users', {
      _id: member,
      principalType: 'MANAGEMENT',
      fullName: 'Member M',
      reportsToUserId: boss,
      emailKey: `m${member}`,
      mobileKey: `m${member}`,
    });
    await raw('categories', { _id: categoryId, code: `C${categoryId}`.slice(0, 30), name: { en: 'Eggs and birds' } });
    await raw('products', { _id: eggs, categoryId, code: `E${eggs}`, sku: `E${eggs}`, slug: `e${eggs}`, name: { en: 'Eggs' } });
    await raw('products', { _id: birds, categoryId, code: `B${birds}`, sku: `B${birds}`, slug: `b${birds}`, name: { en: 'Birds' } });
    await raw('customerProfiles', { userId: buyer, fullName: 'Asha', businessName: 'Asha Stores' });
    await raw('customerAddresses', { _id: addressId, customerUserId: buyer, talukaName: 'Tal', districtName: 'Dist' });
    const [large, retail, classRule, plainRule] = Array.from({ length: 4 }, () => new ObjectId());
    await raw('pricingClasses', { _id: retail, code: `R${retail}`.slice(0, 40), name: { en: 'Retail' } });
    await raw('priceRules', { _id: classRule, pricingClassId: retail });
    await raw('priceRules', { _id: plainRule, pricingClassId: null });
    const line = (productId, en, lineTotalPaise, discountPaise = 0, more = {}) => ({
      productId,
      productName: { en },
      lineTotalPaise,
      discountPaise,
      priceRuleId: String(plainRule),
      ...more,
    });
    const inClass = { variantId: large, variantName: { en: 'Large' }, priceRuleId: String(classRule) };
    const shared = { createdAt: at, customerUserId: buyer, addressId };
    // two lines of one product in an order still count as one order of it
    await seed({
      ...shared,
      onboardedBy: member,
      lines: [line(eggs, 'Eggs', 60000, 10000, inClass), line(eggs, 'Eggs', 10000, 0, inClass), line(birds, 'Birds', 30000)],
      subtotalPaise: 100000,
      discountPaise: 10000,
      totalPaise: 90000,
    });
    await seed({ ...shared, lines: [line(eggs, 'Eggs', 5000)], subtotalPaise: 5000, discountPaise: 0, totalPaise: 5000 });
    const r = await call('GET', '/admin/reports/sales/monthly?year=2026&month=7', { token: as('GENERAL_MANAGER') });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const rows = (dimension) =>
      r.json.data.breakdown.filter((b) => b.dimension === dimension).map((b) => [b.key, b.orders, b.grossSalesPaise, b.netSalesPaise]);
    assert.deepEqual(rows('PRODUCT'), [
      ['Eggs', 2, 75000, 65000],
      ['Birds', 1, 30000, 30000],
    ]);
    assert.deepEqual(rows('VARIANT'), [
      ['Eggs - Large', 1, 70000, 60000],
      ['', 2, 35000, 35000],
    ]);
    assert.deepEqual(rows('PRICING_CLASS'), [
      ['Retail', 1, 70000, 60000],
      ['', 2, 35000, 35000],
    ]);
    assert.deepEqual(rows('CATEGORY'), [['Eggs and birds', 2, 105000, 95000]]);
    assert.deepEqual(rows('CUSTOMER'), [['Asha Stores - Asha', 2, 105000, 95000]]);
    assert.deepEqual(rows('DISTRICT'), [['Dist', 2, 105000, 95000]]);
    assert.deepEqual(rows('TALUKA'), [['Tal, Dist', 2, 105000, 95000]]);
    assert.deepEqual(rows('MARKETING_MEMBER'), [
      ['Member M', 1, 100000, 90000],
      ['', 1, 5000, 5000],
    ]);
    assert.deepEqual(rows('MANAGER'), [
      ['Boss B', 1, 100000, 90000],
      ['', 1, 5000, 5000],
    ]);
  });

  test('support ticket report: counts, ageing, response times and breakdown; Marketing and customers refused; audited', async () => {
    const raw = (name, doc) => ctx.db.collection(name).insertOne(doc, { bypassDocumentValidation: true });
    await ctx.db.collection('tickets').deleteMany({});
    await ctx.db.collection('ticketMessages').deleteMany({});
    const HOUR = 3_600_000;
    const at = (text) => new Date(text);
    const asha = new ObjectId();
    const pin = new ObjectId();
    await raw('geoNodes', { _id: pin, type: 'PIN_CODE', code: '455999', name: { en: 'x' } });
    await raw('customerProfiles', { userId: asha, fullName: 'Asha' });
    await raw('customerAddresses', { customerUserId: asha, pinCodeId: pin, districtName: 'Dewas', isDefault: true, isActive: true });
    const boss = { id: 'm1', role: 'ASSISTANT_MANAGER', fullName: 'Meera' };
    const opened = at('2026-05-10T06:00:00Z');
    // answered after 3 hours and resolved after 10
    const first = new ObjectId();
    await raw('tickets', {
      _id: first,
      status: 'RESOLVED',
      category: 'Order issue',
      priority: 'NORMAL',
      assignee: boss,
      customerUserId: asha,
      createdByType: 'CUSTOMER',
      createdAt: opened,
      resolvedAt: new Date(opened.getTime() + 10 * HOUR),
    });
    for (const h of [3, 5])
      await raw('ticketMessages', { ticketId: first, authorType: 'STAFF', createdAt: new Date(opened.getTime() + h * HOUR), body: 'x' });
    // still open, not answered; and an old internal one, open but opened before the period
    await raw('tickets', {
      status: 'ESCALATED',
      category: 'Other',
      priority: 'HIGH',
      assignee: null,
      customerUserId: asha,
      createdByType: 'CUSTOMER',
      createdAt: opened,
      resolvedAt: null,
    });
    await raw('tickets', {
      status: 'NEW',
      category: 'Other',
      priority: 'NORMAL',
      assignee: null,
      customerUserId: null,
      createdByType: 'STAFF',
      createdAt: at('2026-04-01T06:00:00Z'),
      resolvedAt: null,
    });
    const url = '/admin/reports/tickets?from=2026-05-01&to=2026-05-31';
    const r = await call('GET', url, { token: as('ASSISTANT_MANAGER') });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const d = r.json.data;
    assert.deepEqual(
      [d.from, d.to, d.opened, d.resolved, d.openNow, d.escalatedNow, d.reopenedNow, d.awaitingFirstResponse],
      ['2026-05-01', '2026-05-31', 2, 1, 2, 1, 0, 1],
    );
    assert.deepEqual([d.averageFirstResponseHours, d.averageResolutionHours, d.truncated], [3, 10, false]);
    assert.equal(
      d.ageing.reduce((a, b) => a + b.count, 0),
      2,
    );
    const rows = (dimension) => d.breakdown.filter((b) => b.dimension === dimension).map((b) => [b.key, b.opened, b.openNow, b.resolved]);
    assert.deepEqual(rows('CATEGORY'), [
      ['Other', 1, 2, 0],
      ['Order issue', 1, 0, 1],
    ]);
    assert.deepEqual(rows('MANAGER'), [
      ['', 1, 2, 0],
      ['Meera', 1, 0, 1],
    ]);
    assert.deepEqual(rows('DISTRICT'), [
      ['Dewas', 2, 1, 1],
      ['', 0, 1, 0],
    ]);
    assert.deepEqual(rows('PIN_CODE'), [
      ['455999', 2, 1, 1],
      ['', 0, 1, 0],
    ]);
    assert.deepEqual(rows('CUSTOMER'), [
      ['Asha', 2, 1, 1],
      ['', 0, 1, 0],
    ]);
    const empty = await call('GET', '/admin/reports/tickets', { token: T() });
    assert.equal(empty.status, 200);
    assert.deepEqual([empty.json.data.averageFirstResponseHours, empty.json.data.averageResolutionHours], [null, null]);
    for (const bad of ['?from=2026-05-01', '?from=2026-05-31&to=2026-05-01', '?from=nope&to=2026-05-01'])
      assert.equal((await call('GET', `/admin/reports/tickets${bad}`, { token: T() })).status, 422, bad);
    assert.equal((await call('GET', url, { token: as('MARKETING') })).status, 403);
    assert.equal((await call('GET', url)).status, 401);
    assert.equal(await ctx.db.collection('auditEvents').countDocuments({ targetType: 'ticketReport' }), 2);
  });

  test('new and returning customers, coupons given, availability and stock movements (PRD 16.2)', async () => {
    const raw = (name, doc) => ctx.db.collection(name).insertOne(doc, { bypassDocumentValidation: true });
    for (const c of ['orders', 'products', 'inventoryBalances', 'inventoryMovements', 'couponAssignments'])
      await ctx.db.collection(c).deleteMany({});
    const [regular, newcomer] = [new ObjectId(), new ObjectId()];
    const now = new Date();
    const long = new Date(now.getTime() - 90 * 86_400_000);
    await seed({ customerUserId: regular, createdAt: long, totalPaise: 1000 });
    await seed({ customerUserId: regular, createdAt: now, totalPaise: 4000 });
    await seed({ customerUserId: newcomer, createdAt: now, totalPaise: 2500 });
    // a cancelled order long ago does not make the newcomer a returning customer
    await seed({ customerUserId: newcomer, createdAt: long, totalPaise: 9999, status: 'CANCELLED' });
    const [a, b, variant] = [new ObjectId(), new ObjectId(), new ObjectId()];
    await raw('products', { _id: a, sku: `A${a}`, slug: `a${a}`, status: 'PUBLISHED', visibility: 'VISIBLE', variants: [] });
    await raw('products', {
      _id: b,
      sku: `B${b}`,
      slug: `b${b}`,
      status: 'PUBLISHED',
      visibility: 'VISIBLE',
      variants: [{ _id: variant, isActive: true }],
    });
    await raw('inventoryBalances', { locationCode: 'CENTRAL', productId: a, variantId: null, onHandMicro: 5 });
    await raw('inventoryBalances', { locationCode: 'CENTRAL', productId: b, variantId: null, onHandMicro: 5 });
    for (const movementType of ['RECEIPT', 'ADJUSTMENT_OUT', 'COUNT_VARIANCE', 'SALE_ISSUE'])
      await raw('inventoryMovements', { movementType, postedAt: now });
    await raw('couponAssignments', { couponId: new ObjectId(), customerUserId: regular, status: 'REVOKED', assignedAt: now });
    const r = await dash('GENERAL_MANAGER', '?range=TODAY');
    assert.deepEqual(
      [
        'first_time_customers',
        'new_customer_sales',
        'returning_customer_sales',
        'coupons_assigned',
        'products_available',
        'products_unavailable',
        'stock_receipts',
        'stock_adjustments',
      ].map((id) => kpi(r, id)),
      [1, 2500, 4000, 1, 1, 1, 1, 2],
    );
  });

  test('figures switched off for a role are not listed, shown or choosable for that role; the Super Admin alone decides (PRD 16.1)', async () => {
    const save = (role, value, headers) => call('PATCH', '/admin/settings/KPI_ROLE_WIDGETS', { token: as(role), body: { value }, headers });
    const list = async (role) => (await call('GET', '/admin/reports/kpi-catalogue', { token: as(role) })).json.items.map((k) => k.id);
    assert.equal((await save('GENERAL_MANAGER', { hidden: {} })).status, 404);
    for (const value of [
      { hidden: { SUPER_ADMIN: ['orders_placed'] } },
      { hidden: { MARKETING: ['tickets_open'] } }, // not a Marketing figure in the first place
      { hidden: { GENERAL_MANAGER: ['nonsense'] } },
      { hidden: { GENERAL_MANAGER: 'orders_placed' } },
      { hidden: [] },
      { hidden: {}, more: 1 },
    ])
      assert.equal((await save('SUPER_ADMIN', value)).status, 422, JSON.stringify(value));
    await ctx.db.collection('dashboardPreferences').deleteMany({});
    const first = await save('SUPER_ADMIN', {
      hidden: { MARKETING: [], ASSISTANT_MANAGER: ['net_order_value', 'gross_order_value'] },
    });
    assert.equal(first.status, 200, JSON.stringify(first.json));
    // only roles with something switched off are kept, in the library's order
    assert.deepEqual(first.json.data.value, { hidden: { ASSISTANT_MANAGER: ['gross_order_value', 'net_order_value'] } });
    const am = await list('ASSISTANT_MANAGER');
    assert.equal(am.length, 55);
    assert.ok(!am.includes('net_order_value') && !am.includes('gross_order_value'));
    assert.equal((await list('GENERAL_MANAGER')).length, 57);
    assert.equal((await list('SUPER_ADMIN')).length, 57);
    const shown = (await dash('ASSISTANT_MANAGER')).json.data.widgets.map((w) => w.id);
    assert.equal(shown.length, 55);
    assert.ok(!shown.includes('net_order_value'));
    const put = await call('PUT', '/admin/dashboard/preferences', {
      token: as('ASSISTANT_MANAGER'),
      body: { selectedKpiIds: ['net_order_value'] },
    });
    assert.equal(put.status, 422);
    assert.equal(put.json.meta.errors[0].message, 'KPI_NOT_PERMITTED');
    // a figure chosen before it was switched off drops out of the display and comes back when switched on again
    const chose = await call('PUT', '/admin/dashboard/preferences', {
      token: as('GENERAL_MANAGER'),
      body: { selectedKpiIds: ['orders_placed', 'net_order_value'] },
    });
    assert.equal(chose.status, 200, JSON.stringify(chose.json));
    const off = await save('SUPER_ADMIN', { hidden: { GENERAL_MANAGER: ['net_order_value'] } }, { 'If-Match': first.headers.get('etag') });
    assert.equal(off.status, 200);
    assert.deepEqual(
      (await dash('GENERAL_MANAGER')).json.data.widgets.map((w) => w.id),
      ['orders_placed'],
    );
    const on = await save('SUPER_ADMIN', { hidden: {} }, { 'If-Match': off.headers.get('etag') });
    assert.equal(on.status, 200);
    assert.deepEqual(
      (await dash('GENERAL_MANAGER')).json.data.widgets.map((w) => w.id),
      ['orders_placed', 'net_order_value'],
    );
    await ctx.db.collection('dashboardPreferences').deleteMany({});
    await ctx.db.collection('settings').deleteOne({ key: 'KPI_ROLE_WIDGETS' });
  });
});
