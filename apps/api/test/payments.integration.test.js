// Razorpay payments (D-0117) over real HTTP against the composed app and a real MongoDB replica set.
// Locally these SKIP when MONGODB_URI is unset. In CI (KPF_REQUIRE_DB=1) a missing database fails instead of skipping.
import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { Long, ObjectId } from 'mongodb';
import crypto from 'node:crypto';
import { once } from 'node:events';
import { ApiError, totp } from '@kpf/shared';
import { loadEnv } from '../src/config/env.js';
import { connect } from '../src/db/client.js';
import { ensureCollections } from '../src/db/indexes.js';
import { buildApp } from '../src/compose.js';
import { createInventoryService } from '../src/services/inventory-service.js';
import { createPaymentService } from '../src/services/payment-service.js';
import { createInvoiceService } from '../src/services/invoice-service.js';
import { createConformanceMiddleware } from '../src/http/response-conformance.js';
import { createLogger } from '../src/logging/logger.js';
import { hashPassword } from '../src/security/passwords.js';

const URI = process.env.MONGODB_URI;
if (process.env.KPF_REQUIRE_DB === '1' && !URI) {
  test('MongoDB integration tests must not be skipped in CI', () => assert.fail('KPF_REQUIRE_DB=1 but MONGODB_URI is not set'));
}

const MANAGER_PASSWORD = 'general manager pass 4455';
const WEBHOOK_SECRET = 'whsec_test_only_value_1';
// The provider is replaced by a fake with the same two methods; what it "knows" about a payment is set by each test.
const provider = new Map();
let providerOrderCalls = 0;
// What the provider knows of refunds, and how it behaves when one is asked for.
const providerRefunds = new Map();
let refundMode = 'processed';
let refundCalls = 0;
const gateway = {
  keyId: 'rzp_test_fake01',
  async fetchOrderPayments(orderId) {
    if (refundMode === 'down') throw new ApiError(502, 'PAYMENT_GATEWAY_ERROR', 'x', 'x');
    return [...provider.values()].filter((p) => p.orderId === orderId);
  },
  async fetchRefunds(paymentId) {
    return providerRefunds.get(paymentId) ?? [];
  },
  async createRefund({ paymentId, amountPaise, ourId }) {
    refundCalls += 1;
    if (refundMode === 'down') throw new ApiError(502, 'PAYMENT_GATEWAY_ERROR', 'x', 'x');
    if (refundMode === 'refused') throw Object.assign(new ApiError(502, 'PAYMENT_GATEWAY_ERROR', 'x', 'x'), { refused: true });
    const made = { id: `rfnd_${crypto.randomBytes(7).toString('hex')}`, paymentId, status: refundMode, amountPaise, ourId };
    providerRefunds.set(paymentId, [...(providerRefunds.get(paymentId) ?? []), made]);
    return made;
  },
  async createOrder({ amountPaise }) {
    providerOrderCalls += 1;
    return { id: `order_${crypto.randomBytes(7).toString('hex')}`, amountPaise };
  },
  async fetchPayment(id) {
    const p = provider.get(id);
    if (!p) throw new Error('unknown test payment');
    return p;
  },
};

describe('payments on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
  let ctx;
  let dbName;
  let server;
  let base;
  let env;
  let ipCounter = 10;
  let inventory;
  const conformance = createConformanceMiddleware();
  const staff = {};
  const logLines = [];
  const log = createLogger({ write: (line) => logLines.push(line), service: 'kpf-test' });

  before(async () => {
    assert.notEqual(process.env.NODE_ENV, 'production', 'never run integration tests against production');
    dbName = `kpf_test_${crypto.randomBytes(6).toString('hex')}`;
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-payments' });
    await ensureCollections(ctx.db);
    inventory = createInventoryService({ client: ctx.client, db: ctx.db });
    env = loadEnv({
      NODE_ENV: 'test',
      TRUST_PROXY_HOPS: '1',
      RAZORPAY_KEY_ID: 'rzp_test_fake01',
      RAZORPAY_KEY_SECRET: 'fake-key-secret-for-tests',
      RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET,
    });
    const app = buildApp({ env, db: ctx.db, client: ctx.client, version: 'test', responseCheck: conformance.middleware, log, gateway });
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
  const idem = () => ({ 'Idempotency-Key': `idem-${rand(10)}` });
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
  let cust;
  let other;
  const moneyCards = async () => {
    const r = await call('GET', '/admin/dashboard', { token: T() });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return Object.fromEntries(r.json.data.widgets.map((w) => [w.id, w.value]));
  };
  const ordersCol = () => ctx.db.collection('orders');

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
    cust = await customer({ types: ['TRADER'] });
    other = await customer({ types: ['TRADER'] });
  });

  const lines = [
    { productId: '', quantity: '10', unitCode: 'PCSO' },
    { productId: '', variantId: '', quantity: '2.5', unitCode: 'KGO' },
  ];
  const basket = (who = cust, over = {}) => ({
    addressId: who.addressId,
    selectedCustomerType: 'TRADER',
    lines: [
      { productId: eggs, quantity: '10', unitCode: 'PCSO' },
      { productId: chicken, variantId: chickenVariant, quantity: '2.5', unitCode: 'KGO' },
    ],
    ...over,
  });
  void lines;
  const getQuote = async (who = cust, over = {}) => {
    const r = await call('POST', '/orders/quote', { token: who.token, body: basket(who, over) });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return r.json.data;
  };
  const place = (who, quote, headers = idem(), extra = {}) =>
    call('POST', '/orders', {
      token: who.token,
      body: { quoteId: quote.quoteId, quoteHash: quote.quoteHash, acceptedTermsVersion: 'terms-test-1', ...extra },
      headers,
    });
  const approve = (token, o, body = {}, headers = idem()) =>
    call('POST', `/admin/orders/${o.id}/approve`, { token, body: { expectedVersion: o.version, ...body }, headers });

  const sign = (raw) => crypto.createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex');
  async function hook(event, { eventId = `evt_${rand(8)}`, signature, rawOverride } = {}) {
    const raw = rawOverride ?? JSON.stringify(event);
    const res = await fetch(`${base}/webhooks/razorpay`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': newIp(),
        'X-Razorpay-Event-Id': eventId,
        ...(signature === null ? {} : { 'X-Razorpay-Signature': signature ?? sign(raw) }),
      },
      body: raw,
    });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : null, eventId };
  }
  const evt = (type, pay, order, extra = {}) => ({
    event: type,
    payload: { payment: { entity: { id: pay, order_id: order, amount: 0, ...extra } } },
  });
  const events = () => ctx.db.collection('paymentEvents');
  const paymentsCol = () => ctx.db.collection('payments');
  const balance = async (productId, variantId = null) =>
    await ctx.db
      .collection('inventoryBalances')
      .findOne({ productId: new ObjectId(productId), variantId: variantId ? new ObjectId(variantId) : null });
  const setStock = async (productId, variantId, unitCode, units) => {
    await ctx.db
      .collection('inventoryBalances')
      .updateOne(
        { locationCode: 'CENTRAL', productId: new ObjectId(productId), variantId: variantId ? new ObjectId(variantId) : null },
        { $set: { unitCode, onHandMicro: Long.fromNumber(units * 1_000_000), version: 1, updatedAt: new Date() } },
        { upsert: true },
      );
  };
  const stockUp = async () => {
    await setStock(eggs, null, 'PCSO', 100);
    await setStock(chicken, chickenVariant, 'KGO', 50);
  };
  // An approved order waiting for payment, plus the hash the customer paid against.
  async function payable(who = cust) {
    const quote = await getQuote(who);
    const placed = await place(who, quote);
    assert.equal(placed.status, 201, JSON.stringify(placed.json));
    const ap = await approve(T(), placed.json.data);
    assert.equal(ap.status, 200, JSON.stringify(ap.json));
    assert.equal(ap.json.data.status, 'PAYMENT_PENDING');
    return { order: ap.json.data, hash: quote.quoteHash };
  }
  const pay = (who, orderId, hash, headers = idem()) =>
    call('POST', `/orders/${orderId}/payments/razorpay`, { token: who.token, body: { quoteHash: hash }, headers });
  async function started(who = cust) {
    const { order, hash } = await payable(who);
    const r = await pay(who, order.id, hash);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return { order, hash, payment: r.json.data };
  }
  const know = (payId, providerOrderId, amountPaise, status = 'captured') =>
    provider.set(payId, { id: payId, orderId: providerOrderId, status, amountPaise, feePaise: 118 });
  const orderNow = async (id) => ordersCol().findOne({ _id: new ObjectId(id) });

  describe('creating a payment', () => {
    test('only for an approved order, at the exact price the customer saw; a repeat returns the same payment', async () => {
      const q = await getQuote();
      const placed = await place(cust, q);
      const early = await pay(cust, placed.json.data.id, q.quoteHash);
      assert.equal(early.status, 409, 'not approved yet');
      assert.equal(early.json.code, 'ORDER_NOT_PAYABLE');
      await approve(T(), placed.json.data);
      const wrong = await pay(cust, placed.json.data.id, 'a'.repeat(64));
      assert.equal(wrong.status, 409);
      assert.equal(wrong.json.code, 'PRICE_HASH_MISMATCH');
      assert.equal((await pay(cust, placed.json.data.id, 'nothex')).status, 422);
      const key = idem();
      const ok = await pay(cust, placed.json.data.id, q.quoteHash, key);
      assert.equal(ok.status, 200, JSON.stringify(ok.json));
      assert.equal(ok.json.data.status, 'CREATED');
      assert.equal(ok.json.data.amountPaise, 68500);
      assert.equal(ok.json.data.currency, 'INR');
      const replay = await pay(cust, placed.json.data.id, q.quoteHash, key);
      assert.equal(replay.json.data.id, ok.json.data.id);
      const calls = providerOrderCalls;
      const again = await pay(cust, placed.json.data.id, q.quoteHash);
      assert.equal(again.status, 200);
      assert.equal(again.json.data.id, ok.json.data.id, 'one open payment per order');
      assert.equal(providerOrderCalls, calls, 'no second provider order');
    });

    test('ownership: another customer, staff and anonymous cannot create or read it', async () => {
      const { order, hash, payment } = await started();
      assert.equal((await pay(other, order.id, hash)).status, 404);
      assert.equal(
        (await call('POST', `/orders/${order.id}/payments/razorpay`, { token: T(), body: { quoteHash: hash }, headers: idem() })).status,
        403,
      );
      assert.equal(
        (await call('POST', `/orders/${order.id}/payments/razorpay`, { body: { quoteHash: hash }, headers: idem() })).status,
        401,
      );
      const mine = await call('GET', `/payments/${payment.id}`, { token: cust.token });
      assert.equal(mine.status, 200);
      assert.equal(mine.json.data.id, payment.id);
      assert.equal((await call('GET', `/payments/${payment.id}`, { token: other.token })).status, 404);
      assert.equal((await call('GET', `/payments/${payment.id}`, { token: T() })).status, 403);
    });
  });

  describe('the webhook', () => {
    test('a missing or wrong signature is refused and nothing is stored', async () => {
      const { payment } = await started();
      const before = await events().countDocuments();
      const ev = evt('payment.captured', 'pay_x1', payment.providerOrderId);
      assert.equal((await hook(ev, { signature: null })).status, 401);
      assert.equal((await hook(ev, { signature: 'f'.repeat(64) })).status, 401);
      assert.equal((await hook(ev, { signature: 'zz' })).status, 401);
      // A signature made over different bytes is wrong even though the content is "the same".
      assert.equal((await hook(ev, { signature: sign(JSON.stringify(ev) + ' ') })).status, 401);
      assert.equal(await events().countDocuments(), before);
    });

    test('a verified capture deducts stock once and starts processing; a repeat delivery or a second event changes nothing', async () => {
      await stockUp();
      const { order, payment } = await started();
      const payId = `pay_${rand(7)}`;
      know(payId, payment.providerOrderId, 68500);
      const first = await hook(evt('payment.captured', payId, payment.providerOrderId));
      assert.equal(first.status, 202, JSON.stringify(first.json));
      assert.equal(first.json.data.accepted, true);
      const o = await orderNow(order.id);
      assert.equal(o.status, 'PROCESSING');
      assert.equal(o.paymentStatus, 'CAPTURED');
      const p = await paymentsCol().findOne({ _id: new ObjectId(payment.id) });
      assert.equal(p.status, 'CAPTURED');
      assert.equal(p.providerPaymentId, payId);
      assert.equal(Number(p.providerFeePaise), 118);
      assert.equal(Number((await balance(eggs)).onHandMicro), 90_000_000);
      assert.equal(Number((await balance(chicken, chickenVariant)).onHandMicro), 47_500_000);
      const dup = await hook(evt('payment.captured', payId, payment.providerOrderId), { eventId: first.eventId });
      assert.equal(dup.status, 200);
      assert.equal(dup.json.data.duplicate, true);
      const second = await hook(evt('order.paid', payId, payment.providerOrderId));
      assert.equal(second.status, 202);
      assert.equal(Number((await balance(eggs)).onHandMicro), 90_000_000, 'stock is deducted once');
      assert.equal(await ctx.db.collection('inventoryMovements').countDocuments({ referenceId: order.id, movementType: 'SALE_ISSUE' }), 2);
      assert.equal((await orderNow(order.id)).status, 'PROCESSING');
      const read = await call('GET', `/payments/${payment.id}`, { token: cust.token });
      assert.equal(read.json.data.status, 'CAPTURED');
      assert.ok(read.json.data.capturedAt);
    });

    test('an order that holds a coupon is paid at the discounted total, and its coupon use becomes final', async () => {
      await stockUp();
      const code = `P${rand(5).toUpperCase()}`;
      const made = await call('POST', '/admin/coupons', {
        token: T(),
        body: {
          name: { en: 'Offer', hi: 'ऑफर' },
          code,
          discountType: 'PERCENTAGE',
          discountValue: 1000,
          targeting: { customerTypes: ['TRADER'] },
          validFrom: new Date(Date.now() - 86400000).toISOString(),
          validUntil: new Date(Date.now() + 30 * 86400000).toISOString(),
          usageLimit: 10,
          perCustomerLimit: 5,
          maxDiscountPaise: 5000,
          stackingPolicy: 'STACKABLE',
        },
      });
      assert.equal(made.status, 201, JSON.stringify(made.json));
      const pub = await call('POST', `/admin/coupons/${made.json.data.id}/publish`, {
        token: T(),
        body: { publishNow: true },
        headers: hdr(made),
      });
      assert.equal(pub.status, 200, JSON.stringify(pub.json));
      const quote = await getQuote(cust, { couponCodes: [code] });
      assert.equal(quote.totalPaise, 63500);
      const placed = await place(cust, quote);
      assert.equal(placed.status, 201, JSON.stringify(placed.json));
      const ap = await approve(T(), placed.json.data);
      assert.equal(ap.json.data.status, 'PAYMENT_PENDING');
      const r = await pay(cust, ap.json.data.id, quote.quoteHash);
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.data.amountPaise, 63500, 'the customer pays the discounted total');
      const redemptions = () =>
        ctx.db
          .collection('couponRedemptions')
          .find({ orderId: new ObjectId(ap.json.data.id) })
          .toArray();
      assert.equal((await redemptions())[0].status, 'HELD');
      const payId = `pay_${rand(7)}`;
      know(payId, r.json.data.providerOrderId, 63500);
      assert.equal((await hook(evt('payment.captured', payId, r.json.data.providerOrderId))).status, 202);
      const rows = await redemptions();
      assert.equal(rows.length, 1);
      assert.equal(rows[0].status, 'CONSUMED');
      // A paid order cannot be cancelled here, so its use is not given back.
      const cancel = await call('POST', `/admin/orders/${ap.json.data.id}/cancel`, {
        token: T(),
        body: { reason: 'staff cancel', customerConsentConfirmed: true, expectedVersion: (await orderNow(ap.json.data.id)).version },
        headers: idem(),
      });
      assert.equal(cancel.status, 409);
      assert.equal((await ctx.db.collection('coupons').findOne({ _id: new ObjectId(made.json.data.id) })).redeemedCount, 1);
    });

    test('a capture the provider does not confirm (wrong amount, not captured, other order) changes nothing', async () => {
      await stockUp();
      const { order, payment } = await started();
      const cases = [
        ['pay_amt' + rand(4), payment.providerOrderId, 100, 'captured'],
        ['pay_stat' + rand(4), payment.providerOrderId, 68500, 'authorized'],
        ['pay_oth' + rand(4), 'order_somethingelse', 68500, 'captured'],
      ];
      for (const [payId, remoteOrder, amount, status] of cases) {
        know(payId, remoteOrder, amount, status);
        const r = await hook(evt('payment.captured', payId, payment.providerOrderId));
        assert.equal(r.status, 202);
        assert.equal((await events().findOne({ eventId: r.eventId })).outcome, 'MISMATCH');
      }
      assert.equal((await orderNow(order.id)).status, 'PAYMENT_PENDING');
      assert.equal((await paymentsCol().findOne({ _id: new ObjectId(payment.id) })).status, 'CREATED');
      assert.equal(Number((await balance(eggs)).onHandMicro), 100_000_000);
    });

    test('short stock keeps the money, parks the order as a stock exception and opens an exception per short item', async () => {
      await setStock(eggs, null, 'PCSO', 100);
      await setStock(chicken, chickenVariant, 'KGO', 1);
      const { order, payment } = await started();
      const payId = `pay_${rand(7)}`;
      know(payId, payment.providerOrderId, 68500);
      const r = await hook(evt('payment.captured', payId, payment.providerOrderId));
      assert.equal(r.status, 202);
      const o = await orderNow(order.id);
      assert.equal(o.status, 'STOCK_EXCEPTION');
      assert.equal(o.paymentStatus, 'CAPTURED');
      assert.equal((await paymentsCol().findOne({ _id: new ObjectId(payment.id) })).status, 'CAPTURED');
      const ex = await ctx.db
        .collection('stockExceptions')
        .find({ orderId: new ObjectId(order.id) })
        .toArray();
      assert.equal(ex.length, 1);
      assert.equal(String(ex[0].productId), chicken);
      assert.equal(Number(ex[0].requiredMicro), 2_500_000);
      assert.equal(Number(ex[0].availableMicro), 1_000_000);
      assert.equal(Number((await balance(eggs)).onHandMicro), 100_000_000, 'nothing was deducted for a partly short order');
      assert.equal(Number((await balance(chicken, chickenVariant)).onHandMicro), 1_000_000);
    });

    test('a failed payment is recorded and the customer may start another', async () => {
      const { order, hash, payment } = await started();
      const payId = `pay_${rand(7)}`;
      const r = await hook(evt('payment.failed', payId, payment.providerOrderId, { error_code: 'BAD_REQUEST_ERROR' }));
      assert.equal(r.status, 202);
      assert.equal((await paymentsCol().findOne({ _id: new ObjectId(payment.id) })).status, 'FAILED');
      assert.equal((await orderNow(order.id)).status, 'PAYMENT_PENDING');
      const retry = await pay(cust, order.id, hash);
      assert.equal(retry.status, 200);
      assert.notEqual(retry.json.data.id, payment.id);
    });

    test('money arriving for an order that was cancelled meanwhile is kept and flagged for refund, with no stock deducted', async () => {
      await stockUp();
      const { order, payment } = await started();
      await ordersCol().updateOne({ _id: new ObjectId(order.id) }, { $set: { status: 'CANCELLED' } });
      const payId = `pay_${rand(7)}`;
      know(payId, payment.providerOrderId, 68500);
      assert.equal((await hook(evt('payment.captured', payId, payment.providerOrderId))).status, 202);
      const p = await paymentsCol().findOne({ _id: new ObjectId(payment.id) });
      assert.equal(p.status, 'CAPTURED');
      assert.equal(p.refundRequired, true);
      assert.equal((await orderNow(order.id)).status, 'CANCELLED');
      assert.equal(await ctx.db.collection('inventoryMovements').countDocuments({ referenceId: order.id }), 0);
    });

    test('an unknown payment or an event type we do not act on is acknowledged and ignored', async () => {
      const r1 = await hook(evt('payment.captured', 'pay_nobody', 'order_unknown'));
      assert.equal(r1.status, 202);
      assert.equal((await events().findOne({ eventId: r1.eventId })).outcome, 'IGNORED');
      const r2 = await hook({ event: 'refund.created', payload: {} });
      assert.equal(r2.status, 202);
    });

    test('the audit trail names the system as the actor and never holds the secret', async () => {
      const audits = await ctx.db.collection('auditEvents').find({ module: 'payments' }).toArray();
      assert.ok(audits.some((a) => a.action === 'PAYMENT_CAPTURED' && a.actorRole === 'SYSTEM'));
      assert.ok(audits.some((a) => a.action === 'PAYMENT_CREATED' && a.actorRole === 'CUSTOMER'));
      assert.ok(!JSON.stringify(audits).includes(WEBHOOK_SECRET));
      assert.ok(!logLines.join('\n').includes(WEBHOOK_SECRET));
    });
  });

  describe('staff steps after payment', () => {
    const step = (token, op, o, body = {}, headers = idem()) =>
      call('POST', `/admin/orders/${o.id}/${op}`, { token, body: { expectedVersion: o.version, ...body }, headers });
    async function processing() {
      await stockUp();
      const { order, payment } = await started();
      const payId = `pay_${rand(7)}`;
      know(payId, payment.providerOrderId, 68500);
      await hook(evt('payment.captured', payId, payment.providerOrderId));
      const got = await call('GET', `/admin/orders/${order.id}`, { token: T() });
      assert.equal(got.json.data.status, 'PROCESSING');
      return got.json.data;
    }
    test('processing -> ready for pickup -> collected -> completed, each with the right order, roles and version', async () => {
      const o = await processing();
      assert.equal((await step(T(), 'collected', o)).status, 409, 'cannot skip a step');
      assert.equal((await step(as('ASSISTANT_MANAGER'), 'ready-for-pickup', o)).status, 403);
      assert.equal((await step(as('MARKETING'), 'ready-for-pickup', o)).status, 403);
      assert.equal((await step(undefined, 'ready-for-pickup', o)).status, 401);
      assert.equal((await step(T(), 'ready-for-pickup', { id: o.id, version: o.version + 5 })).status, 412);
      assert.equal((await step(T(), 'ready-for-pickup', o, { notes: 'x'.repeat(501) })).status, 422);
      const key = idem();
      const ready = await step(as('GENERAL_MANAGER'), 'ready-for-pickup', o, { notes: 'Packed' }, key);
      assert.equal(ready.status, 200, JSON.stringify(ready.json));
      assert.equal(ready.json.data.status, 'READY_FOR_PICKUP');
      assert.equal(
        (await step(as('GENERAL_MANAGER'), 'ready-for-pickup', o, { notes: 'Packed' }, key)).json.data.status,
        'READY_FOR_PICKUP',
        'replay',
      );
      assert.equal((await step(T(), 'ready-for-pickup', o)).status, 409, 'the order has already moved on');
      const collected = await step(T(), 'collected', ready.json.data);
      assert.equal(collected.json.data.status, 'COLLECTED');
      const done = await step(T(), 'complete', collected.json.data);
      assert.equal(done.json.data.status, 'COMPLETED');
      assert.equal((await step(T(), 'complete', done.json.data)).status, 409);
      const hist = (await orderNow(o.id)).statusHistory.map((h) => h.status);
      assert.deepEqual(hist.slice(-3), ['READY_FOR_PICKUP', 'COLLECTED', 'COMPLETED']);
    });

    test('staff cancel works before payment with a reason; a paid order is not cancellable here', async () => {
      const { order } = await payable();
      assert.equal((await step(T(), 'cancel', order)).status, 422, 'reason needed');
      const c = await step(T(), 'cancel', order, { reason: 'Customer asked by phone', customerConsentConfirmed: true });
      assert.equal(c.status, 200, JSON.stringify(c.json));
      assert.equal(c.json.data.status, 'CANCELLED');
      assert.equal(c.json.data.statusReason, 'Customer asked by phone');
      const paid = await processing();
      assert.equal((await step(T(), 'cancel', paid, { reason: 'Mistake' })).status, 409);
      const half = await payable();
      await ordersCol().updateOne({ _id: new ObjectId(half.order.id) }, { $set: { paymentStatus: 'CAPTURED' } });
      const r = await step(T(), 'cancel', half.order, { reason: 'Mistake' });
      assert.equal(r.status, 409);
      assert.equal(r.json.code, 'PAID_ORDER_NEEDS_REFUND');
    });
  });

  describe('hold, resume and stock exception recovery', () => {
    const step = (token, op, o, body = {}, headers = idem()) =>
      call('POST', `/admin/orders/${o.id}/${op}`, { token, body: { expectedVersion: o.version, ...body }, headers });
    const view = async (id) => (await call('GET', `/admin/orders/${id}`, { token: T() })).json.data;
    async function paid() {
      await stockUp();
      const { order, payment } = await started();
      const payId = `pay_${rand(7)}`;
      know(payId, payment.providerOrderId, 68500);
      await hook(evt('payment.captured', payId, payment.providerOrderId));
      return view(order.id);
    }
    test('hold needs a reason, blocks the next step, and processing puts the order back where it was', async () => {
      const o = await paid();
      assert.equal((await step(T(), 'hold', o)).status, 422);
      assert.equal((await step(as('ASSISTANT_MANAGER'), 'hold', o, { reason: 'Cold room fault' })).status, 403);
      const held = await step(T(), 'hold', o, { reason: 'Cold room fault' });
      assert.equal(held.status, 200, JSON.stringify(held.json));
      assert.equal(held.json.data.status, 'ON_HOLD');
      assert.equal(held.json.data.statusReason, 'Cold room fault');
      assert.equal((await step(T(), 'ready-for-pickup', held.json.data)).status, 409);
      assert.equal((await step(T(), 'hold', held.json.data, { reason: 'again' })).status, 409);
      const back = await step(T(), 'processing', held.json.data, { notes: 'Fixed' });
      assert.equal(back.status, 200, JSON.stringify(back.json));
      assert.equal(back.json.data.status, 'PROCESSING');
      assert.equal(back.json.data.statusReason, undefined);
      const ready = await step(T(), 'ready-for-pickup', back.json.data);
      const held2 = await step(T(), 'hold', ready.json.data, { reason: 'Customer called' });
      assert.equal((await step(T(), 'processing', held2.json.data)).json.data.status, 'READY_FOR_PICKUP', 'back to the step it left');
      assert.equal((await step(T(), 'processing', ready.json.data)).status, 409, 'processing is only for held or stock-exception orders');
    });

    test('a stock exception stays until the stock is back, then processing deducts it once and closes the exceptions', async () => {
      await setStock(eggs, null, 'PCSO', 100);
      await setStock(chicken, chickenVariant, 'KGO', 1);
      const { order, payment } = await started();
      const payId = `pay_${rand(7)}`;
      know(payId, payment.providerOrderId, 68500);
      await hook(evt('payment.captured', payId, payment.providerOrderId));
      const o = await view(order.id);
      assert.equal(o.status, 'STOCK_EXCEPTION');
      const still = await step(T(), 'processing', o);
      assert.equal(still.status, 409);
      assert.equal(still.json.code, 'INSUFFICIENT_STOCK');
      assert.equal((await orderNow(order.id)).status, 'STOCK_EXCEPTION');
      // The exception can be listed and read by staff who read inventory, and by nobody else.
      const open = await call('GET', '/admin/inventory/exceptions?status=OPEN&limit=100', { token: as('ASSISTANT_MANAGER') });
      assert.equal(open.status, 200, JSON.stringify(open.json));
      const mine = open.json.items.find((e) => e.orderId === order.id);
      assert.ok(mine, 'the open exception is listed');
      assert.equal(mine.productId, chicken);
      assert.equal(mine.requiredQuantity, '2.5');
      assert.equal(mine.availableQuantity, '1');
      assert.equal(mine.unitCode, 'KGO');
      assert.equal(mine.status, 'OPEN');
      const one = await call('GET', `/admin/inventory/exceptions/${mine.id}`, { token: as('GENERAL_MANAGER') });
      assert.equal(one.status, 200, JSON.stringify(one.json));
      assert.equal(one.json.data.id, mine.id);
      assert.ok(one.headers.get('etag'));
      assert.equal((await call('GET', '/admin/inventory/exceptions', { token: as('MARKETING') })).status, 403);
      assert.equal((await call('GET', '/admin/inventory/exceptions', { token: cust.token })).status, 403);
      assert.equal((await call('GET', '/admin/inventory/exceptions')).status, 401);
      assert.equal((await call('GET', '/admin/inventory/exceptions?status=DONE', { token: T() })).status, 422);
      assert.equal((await call('GET', '/admin/inventory/exceptions/not-an-id', { token: T() })).status, 404);
      const first = await call('GET', '/admin/inventory/exceptions?limit=1', { token: T() });
      assert.equal(first.json.items.length, 1);
      assert.ok(first.json.nextCursor);
      assert.equal(Number((await balance(eggs)).onHandMicro), 100_000_000, 'the failed attempt deducted nothing');
      await setStock(chicken, chickenVariant, 'KGO', 50);
      const ok = await step(T(), 'processing', o);
      assert.equal(ok.status, 200, JSON.stringify(ok.json));
      assert.equal(ok.json.data.status, 'PROCESSING');
      assert.equal(Number((await balance(eggs)).onHandMicro), 90_000_000);
      assert.equal(Number((await balance(chicken, chickenVariant)).onHandMicro), 47_500_000);
      const ex = await ctx.db
        .collection('stockExceptions')
        .find({ orderId: new ObjectId(order.id) })
        .toArray();
      assert.ok(ex.length > 0 && ex.every((e) => e.status === 'RESOLVED'));
      const closed = await call('GET', `/admin/inventory/exceptions/${mine.id}`, { token: T() });
      assert.equal(closed.json.data.status, 'RESOLVED');
      assert.equal(closed.json.data.resolution, 'ADJUST_AND_FULFIL', 'the stock was put back and the order fulfilled');
      assert.ok(closed.json.data.resolvedAt);
      assert.equal((await step(T(), 'processing', ok.json.data)).status, 409);
    });
  });

  describe('changing the price of an unpaid approved order', () => {
    const step = (token, op, o, body = {}, headers = idem()) => call('POST', `/admin/orders/${o.id}/${op}`, { token, body, headers });
    const setEggPrice = (p) =>
      ctx.db.collection('priceRules').updateMany({ productId: new ObjectId(eggs) }, { $set: { unitPricePaise: p } });
    const accept = (who, o) =>
      call('POST', `/orders/${o.id}/price-acceptance`, {
        token: who.token,
        body: { accepted: true, quoteId: o.pendingPrice.quoteId, quoteHash: o.pendingPrice.quoteHash },
        headers: idem(),
      });

    test('reprice: nothing changes without a price change; a new price waits for the customer, cancels the open payment, then is paid at the new hash', async () => {
      const { order, hash } = await payable();
      const open = await pay(cust, order.id, hash);
      assert.equal(open.status, 200);
      assert.equal((await step(T(), 'reprice', order, { expectedVersion: order.version, reason: 'Check' })).status, 409, 'same price');
      assert.equal(
        (await step(as('ASSISTANT_MANAGER'), 'reprice', order, { expectedVersion: order.version, reason: 'Check' })).status,
        403,
      );
      assert.equal((await step(T(), 'reprice', order, { expectedVersion: order.version })).status, 422);
      assert.equal((await step(T(), 'reprice', order, { expectedVersion: 99, reason: 'Check' })).status, 412);
      await setEggPrice(700);
      try {
        const r = await step(T(), 'reprice', order, { expectedVersion: order.version, reason: 'Egg rate changed' });
        assert.equal(r.status, 200, JSON.stringify(r.json));
        assert.equal(r.json.data.status, 'CONFIRMED');
        assert.equal(r.json.data.totalPaise, 68500, 'the order keeps its old total until the customer accepts');
        assert.equal(r.json.data.pendingPrice.totalPaise, 69500);
        assert.equal((await paymentsCol().findOne({ _id: new ObjectId(open.json.data.id) })).status, 'CANCELLED');
        assert.equal((await pay(cust, order.id, hash)).status, 409, 'cannot pay until the new price is accepted');
        assert.equal((await accept(other, r.json.data)).status, 404);
        const acc = await accept(cust, r.json.data);
        assert.equal(acc.status, 200, JSON.stringify(acc.json));
        assert.equal(acc.json.data.totalPaise, 69500);
        assert.equal(acc.json.data.status, 'PAYMENT_PENDING');
        const np = await pay(cust, order.id, r.json.data.pendingPrice.quoteHash);
        assert.equal(np.status, 200);
        assert.equal(np.json.data.amountPaise, 69500);
      } finally {
        await setEggPrice(600);
      }
    });

    test('set actual quantity changes one line by its unit and waits for acceptance; bad input is refused', async () => {
      const { order } = await payable();
      const body = (over) => ({ measuredQuantity: '2.4', unitCode: 'KGO', measurementSource: 'MANUAL', ...over });
      assert.equal((await step(T(), 'set-actual-quantity', order, body({ unitCode: 'NOPE' }))).status, 422);
      assert.equal(
        (await step(T(), 'set-actual-quantity', order, body({ measuredQuantity: '10.5', unitCode: 'PCSO' }))).status,
        422,
        'pieces are whole',
      );
      assert.equal((await step(T(), 'set-actual-quantity', order, body({ measurementSource: 'SCALE' }))).status, 422);
      assert.equal((await step(T(), 'set-actual-quantity', order, body({ measuredQuantity: '2.500' }))).status, 409, 'unchanged');
      // PRD 10.4: the measured quantity is recorded by the Super Admin only
      for (const role of ['GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING'])
        assert.equal((await step(as(role), 'set-actual-quantity', order, body())).status, 403, role);
      const r = await step(T(), 'set-actual-quantity', order, body({ reason: 'Weighed at the counter' }));
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.data.status, 'CONFIRMED');
      assert.equal(r.json.data.pendingPrice.totalPaise, 6000 + 60000);
      assert.equal(r.json.data.pendingPrice.lines[1].quantity, '2.4');
      const weighed = await ctx.db
        .collection('auditEvents')
        .findOne({ action: 'ORDER_PRICE_REVISED', targetId: order.id, 'after.via': 'post_admin_orders_id_set_actual_quantity' });
      assert.equal(weighed?.actorRole, 'SUPER_ADMIN');
    });

    test('partial fulfilment only lowers a named line, never to zero or above the order, and needs the consent reference', async () => {
      const { order } = await payable();
      const one = (orderLineId, fulfilledQuantity) => ({
        lines: [{ orderLineId, fulfilledQuantity }],
        customerConsentReference: 'Phone call 9 Dec, 5pm',
      });
      assert.equal((await step(T(), 'partial-fulfilment', order, { lines: one(eggs, '5').lines })).status, 422, 'reference needed');
      assert.equal((await step(T(), 'partial-fulfilment', order, one(eggs, '11'))).status, 422, 'above the order');
      assert.equal((await step(T(), 'partial-fulfilment', order, one(eggs, '0'))).status, 422, 'to zero');
      assert.equal((await step(T(), 'partial-fulfilment', order, one('somethingelse', '5'))).status, 422);
      assert.equal((await step(T(), 'partial-fulfilment', order, one(eggs, '10'))).status, 409, 'unchanged');
      const r = await step(T(), 'partial-fulfilment', order, one(eggs, '8'));
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.data.pendingPrice.totalPaise, 4800 + 62500);
      const v = await step(T(), 'partial-fulfilment', order, one(`${chicken}:${chickenVariant}`, '2'));
      assert.equal(v.status, 200, JSON.stringify(v.json));
      assert.equal(v.json.data.pendingPrice.totalPaise, 6000 + 50000, 'a newer change replaces the waiting one, from the unchanged order');
    });

    test('an order waiting for approval, a paid order and a cancelled one are not changed this way', async () => {
      const q = await getQuote();
      const placed = await place(cust, q);
      const early = await step(T(), 'reprice', placed.json.data, { expectedVersion: placed.json.data.version, reason: 'Check' });
      assert.equal(early.status, 409);
      await stockUp();
      const { order, payment } = await started();
      const payId = `pay_${rand(7)}`;
      know(payId, payment.providerOrderId, 68500);
      await hook(evt('payment.captured', payId, payment.providerOrderId));
      const done = (await call('GET', `/admin/orders/${order.id}`, { token: T() })).json.data;
      assert.equal((await step(T(), 'reprice', done, { expectedVersion: done.version, reason: 'Check' })).status, 409);
      assert.equal(
        (
          await step(T(), 'partial-fulfilment', done, {
            lines: [{ orderLineId: eggs, fulfilledQuantity: '5' }],
            customerConsentReference: 'x',
          })
        ).status,
        409,
      );
    });
  });

  describe('without provider keys', () => {
    test('payments answer 503 and nothing else is affected', async () => {
      const bare = buildApp({
        env: loadEnv({ NODE_ENV: 'test', TRUST_PROXY_HOPS: '1' }),
        db: ctx.db,
        client: ctx.client,
        version: 'test',
        log,
      });
      const s2 = bare.listen(0, '127.0.0.1');
      await once(s2, 'listening');
      try {
        const u = `http://127.0.0.1:${s2.address().port}/api/v1`;
        const w = await fetch(`${u}/webhooks/razorpay`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Razorpay-Signature': 'a'.repeat(64),
            'X-Razorpay-Event-Id': 'e1',
            'X-Forwarded-For': newIp(),
          },
          body: '{}',
        });
        assert.equal(w.status, 503);
        assert.equal((await w.json()).code, 'PAYMENTS_NOT_CONFIGURED');
        const { order, hash } = await payable();
        const c = await fetch(`${u}/orders/${order.id}/payments/razorpay`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cust.token}`,
            'Idempotency-Key': `idem-${rand(10)}`,
            'X-Forwarded-For': newIp(),
          },
          body: JSON.stringify({ quoteHash: hash }),
        });
        assert.equal(c.status, 503);
      } finally {
        await new Promise((r) => s2.close(r));
      }
    });
  });

  describe('counter cash (PRD 13.3)', () => {
    const record = (order, over = {}, headers = idem(), token = T()) =>
      call('POST', '/admin/cash-collections', {
        token,
        headers,
        body: {
          orderId: order.id,
          amountPaise: order.totalPaise,
          currency: 'INR',
          receiptReference: `CB-${rand(3)}`,
          collectedAt: new Date().toISOString(),
          ...over,
        },
      });
    const confirm = (entry, confirmed = true, who = cust, headers = idem(), amountPaise = entry.amountPaise) =>
      call('POST', `/cash-collections/${entry.id}/customer-confirmation`, {
        token: who.token,
        headers,
        body: { confirmed, amountPaise },
      });
    const withdraw = (entry, token = T(), headers = idem()) =>
      call('POST', `/admin/cash-collections/${entry.id}/withdraw`, { token, headers, body: { reason: 'typed on the wrong order' } });
    const cashRow = (id) => ctx.db.collection('cashCollectionRequests').findOne({ _id: new ObjectId(id) });
    const eggStock = async () => Number((await balance(eggs)).onHandMicro) / 1_000_000;
    const recorded = async () => {
      await stockUp();
      const { order, hash } = await payable();
      const r = await record(order);
      assert.equal(r.status, 201, JSON.stringify(r.json));
      return { order, hash, entry: r.json.data };
    };

    test('it is off until the Super Admin switches it on, and only the Super Admin can', async () => {
      await stockUp();
      const { order } = await payable();
      const off = await record(order);
      assert.equal(off.status, 409, JSON.stringify(off.json));
      assert.equal(off.json.code, 'COUNTER_CASH_OFF');
      const set = (token, value) => call('PATCH', '/admin/settings/COUNTER_CASH', { token, body: { value } });
      assert.equal((await set(as('GENERAL_MANAGER'), { enabled: true })).status, 404);
      assert.equal((await set(T(), { enabled: 'yes' })).status, 422);
      const on = await set(T(), { enabled: true });
      assert.equal(on.status, 200, JSON.stringify(on.json));
      for (const role of ['GENERAL_MANAGER', 'ASSISTANT_MANAGER'])
        assert.equal((await record(order, {}, idem(), as(role))).status, 403, role);
      assert.equal((await record(order, {}, idem(), cust.token)).status, 403);
      const marketing = await record(order, {}, idem(), as('MARKETING'));
      assert.ok([403, 501].includes(marketing.status), `marketing got ${marketing.status}`);
      assert.equal(await ctx.db.collection('cashCollectionRequests').countDocuments(), 0);
    });

    test('recording takes no stock; only the customer confirming does, once, and the order can then be collected', async () => {
      await stockUp();
      const quote = await getQuote();
      const placed = await place(cust, quote);
      const early = await record(placed.json.data);
      assert.equal(early.json.code, 'ORDER_NOT_PAYABLE', 'not approved yet');
      const order = (await approve(T(), placed.json.data)).json.data;
      const short = await record(order, { amountPaise: order.totalPaise - 100 });
      assert.equal(short.status, 422, JSON.stringify(short.json));
      assert.equal((await record(order, { customerId: other.id })).status, 422);
      assert.equal((await record(order, { invoiceId: String(new ObjectId()) })).status, 422);
      assert.equal((await record(order, { collectedAt: day(1) })).status, 422);

      const key = idem();
      const collectedAt = new Date().toISOString();
      const r = await record(order, { receiptReference: 'CB-17', collectedAt }, key);
      assert.equal(r.status, 201, JSON.stringify(r.json));
      const entry = r.json.data;
      assert.equal(entry.status, 'PENDING_CUSTOMER_CONFIRMATION');
      assert.equal(entry.approvalMode, 'WAIVED_SUPER_ADMIN_COUNTER');
      assert.equal(entry.orderNumber, order.orderNumber);
      assert.equal((await record(order, { receiptReference: 'CB-17', collectedAt }, key)).json.data.id, entry.id);
      assert.equal((await record(order)).json.code, 'ORDER_NOT_PAYABLE', 'one live entry per order');
      assert.equal(await eggStock(), 100);

      const seen = await call('GET', `/orders/${order.id}`, { token: cust.token });
      assert.equal(seen.json.data.paymentStatus, 'CASH_AWAITING_CONFIRMATION');
      assert.deepEqual(seen.json.data.cashConfirmation, { id: entry.id, amountPaise: order.totalPaise });
      assert.equal((await pay(cust, order.id, quote.quoteHash)).json.code, 'ORDER_NOT_PAYABLE', 'no paying twice');
      const version = seen.json.data.version;
      const byCustomer = await call('POST', `/orders/${order.id}/cancel`, {
        token: cust.token,
        headers: idem(),
        body: { reason: 'not wanted', expectedVersion: version },
      });
      assert.equal(byCustomer.status, 409, JSON.stringify(byCustomer.json));
      const byStaff = await call('POST', `/admin/orders/${order.id}/cancel`, {
        token: T(),
        headers: idem(),
        body: { reason: 'not wanted', customerConsentConfirmed: true, expectedVersion: version },
      });
      assert.equal(byStaff.status, 409, JSON.stringify(byStaff.json));

      assert.equal((await confirm(entry, true, other)).status, 404);
      assert.equal(
        (
          await call('POST', `/cash-collections/${entry.id}/customer-confirmation`, {
            token: T(),
            headers: idem(),
            body: { confirmed: true, amountPaise: entry.amountPaise },
          })
        ).status,
        403,
      );
      assert.equal((await confirm(entry, true, cust, idem(), entry.amountPaise + 1)).status, 422);
      const moneyBefore = await moneyCards();
      const yes = idem();
      const done = await confirm(entry, true, cust, yes);
      assert.equal(done.status, 200, JSON.stringify(done.json));
      assert.equal(done.json.data.status, 'APPROVED');
      assert.equal(done.json.data.reconciliationStatus, undefined, 'the customer is not told the reconciliation state');
      assert.equal((await confirm(entry, true, cust, yes)).status, 200, 'a repeat of the same answer');
      assert.equal((await confirm(entry)).json.code, 'CASH_NOT_AWAITING');
      assert.equal((await withdraw(entry)).json.code, 'CASH_NOT_AWAITING');
      assert.equal(await eggStock(), 90);
      assert.equal(await ctx.db.collection('inventoryMovements').countDocuments({ referenceId: order.id, movementType: 'SALE_ISSUE' }), 2);
      const paid = await orderNow(order.id);
      assert.equal(paid.status, 'PROCESSING');
      assert.equal(paid.paymentStatus, 'CAPTURED');
      assert.equal(paid.cashConfirmation, undefined);
      assert.equal((await cashRow(entry.id)).reconciliationStatus, 'AWAITING_BANK_NUMBER');
      // P1-787: the dashboard counts the cash once it is approved
      const moneyAfter = await moneyCards();
      assert.equal(moneyAfter.cash_collected - moneyBefore.cash_collected, entry.amountPaise);
      assert.equal(moneyAfter.collected_amount - moneyBefore.collected_amount, entry.amountPaise);
      assert.equal(moneyAfter.cash_paid_orders - moneyBefore.cash_paid_orders, 1);
      assert.equal(moneyAfter.online_collected, moneyBefore.online_collected);
      const actions = (await ctx.db.collection('auditEvents').find({ targetId: entry.id }).toArray()).map((a) => a.action).sort();
      assert.deepEqual(actions, ['CASH_CONFIRMED_BY_CUSTOMER', 'CASH_COUNTER_RECORDED']);

      const banked = await call('POST', `/admin/cash-collections/${entry.id}/bank-transaction-number`, {
        token: T(),
        headers: idem(),
        body: { bankTransactionNumber: 'UTR123456', expectedVersion: (await cashRow(entry.id)).version },
      });
      assert.equal(banked.status, 200, JSON.stringify(banked.json));

      let o = await orderNow(order.id);
      const ready = await call('POST', `/admin/orders/${order.id}/ready-for-pickup`, {
        token: T(),
        headers: idem(),
        body: { expectedVersion: o.version },
      });
      assert.equal(ready.status, 200, JSON.stringify(ready.json));
      o = await orderNow(order.id);
      const collected = await call('POST', `/orders/${order.id}/collected`, {
        token: cust.token,
        headers: idem(),
        body: { expectedVersion: o.version },
      });
      assert.equal(collected.status, 200, JSON.stringify(collected.json));
      assert.equal((await orderNow(order.id)).status, 'COLLECTED');
    });

    test('a customer who says no, or an entry withdrawn, leaves the order waiting for payment with its stock', async () => {
      const { order, entry } = await recorded();
      const no = await confirm(entry, false);
      assert.equal(no.status, 200, JSON.stringify(no.json));
      assert.equal(no.json.data.status, 'DISPUTED');
      let o = await orderNow(order.id);
      assert.equal(o.status, 'PAYMENT_PENDING');
      assert.equal(o.paymentStatus, null);
      assert.equal(o.cashConfirmation, undefined);
      assert.equal(await eggStock(), 100);

      const second = await record(order);
      assert.equal(second.status, 201, JSON.stringify(second.json));
      assert.equal((await withdraw(second.json.data, as('GENERAL_MANAGER'))).status, 403);
      const gone = await withdraw(second.json.data);
      assert.equal(gone.status, 200, JSON.stringify(gone.json));
      assert.equal(gone.json.data.status, 'REJECTED');
      assert.equal(gone.json.data.rejectionReason, 'typed on the wrong order');
      assert.equal((await confirm(second.json.data)).json.code, 'CASH_NOT_AWAITING');
      o = await orderNow(order.id);
      assert.equal(o.paymentStatus, null);
      assert.equal(o.status, 'PAYMENT_PENDING');
      assert.equal(await eggStock(), 100);
    });

    test('stock that ran out: nothing is recorded, or a confirmed payment waits as a stock exception', async () => {
      await stockUp();
      const { order } = await payable();
      await setStock(eggs, null, 'PCSO', 3);
      const none = await record(order);
      assert.equal(none.json.code, 'INSUFFICIENT_STOCK', JSON.stringify(none.json));
      await stockUp();
      const entry = (await record(order)).json.data;
      await setStock(eggs, null, 'PCSO', 3);
      assert.equal((await confirm(entry)).status, 200);
      const o = await orderNow(order.id);
      assert.equal(o.status, 'STOCK_EXCEPTION');
      assert.equal(o.paymentStatus, 'CAPTURED');
      assert.equal(await eggStock(), 3, 'nothing deducted');
      assert.equal(await ctx.db.collection('stockExceptions').countDocuments({ orderId: new ObjectId(order.id), status: 'OPEN' }), 1);
    });

    test('money arriving online while cash waits: the order is paid once and the cash entry says to return the cash', async () => {
      await stockUp();
      const { order, payment } = await started();
      const entry = (await record(order)).json.data;
      const payId = `pay_${rand(7)}`;
      know(payId, payment.providerOrderId, order.totalPaise);
      assert.equal((await hook(evt('payment.captured', payId, payment.providerOrderId))).status, 202);
      assert.equal((await orderNow(order.id)).status, 'PROCESSING');
      assert.equal(await eggStock(), 90);
      const row = await cashRow(entry.id);
      assert.equal(row.status, 'DISPUTED');
      assert.match(row.rejectionReason, /Return the cash/);
      assert.equal((await confirm(entry)).json.code, 'CASH_NOT_AWAITING');
      assert.equal(await eggStock(), 90);
    });

    test('the list: newest first and filtered for staff, nothing for Marketing without its scope, refused to customers', async () => {
      const { entry } = await recorded();
      const all = await call('GET', '/admin/cash-collections?status=PENDING_CUSTOMER_CONFIRMATION', { token: T() });
      assert.equal(all.status, 200, JSON.stringify(all.json));
      assert.equal(all.json.items[0].id, entry.id);
      assert.ok(all.json.items.every((c) => c.status === 'PENDING_CUSTOMER_CONFIRMATION'));
      assert.equal((await call('GET', '/admin/cash-collections', { token: as('ASSISTANT_MANAGER') })).status, 200);
      const mine = await call('GET', '/admin/cash-collections', { token: as('MARKETING') });
      assert.equal(mine.status, 200, JSON.stringify(mine.json));
      assert.deepEqual(mine.json.items, []);
      assert.equal((await call('GET', '/admin/cash-collections', { token: cust.token })).status, 403);
      assert.ok([400, 422].includes((await call('GET', '/admin/cash-collections?status=nonsense', { token: T() })).status));
    });

    describe('statements (PRD 14; D-0285)', () => {
      const mine = async (who = cust) => {
        const list = await call('GET', '/customers/me/ledgers', { token: who.token });
        assert.equal(list.status, 200, JSON.stringify(list.json));
        return list.json.items.find((a) => a.addressId === who.addressId);
      };
      const statement = async (id, who = cust, query = '') => {
        const r = await call('GET', `/customers/me/ledgers/${id}/statement${query}`, { token: who.token });
        assert.equal(r.status, 200, JSON.stringify(r.json));
        return r.json.data;
      };
      const entriesFor = async (order) =>
        (await ctx.db.collection('ledgerEntries').find({ referenceId: order.id }).toArray()).map((e) => e.entryType).sort();

      test('a confirmed payment writes the money and the sale once, on the statement of that delivery address only', async () => {
        const before = await mine();
        const { order, entry } = await recorded();
        assert.deepEqual(await entriesFor(order), [], 'nothing until the customer confirms');
        const yes = idem();
        assert.equal((await confirm(entry, true, cust, yes)).status, 200);
        assert.equal((await confirm(entry, true, cust, yes)).status, 200);
        assert.deepEqual(await entriesFor(order), ['PAYMENT_CASH', 'SALE']);
        const after = await mine();
        assert.equal(after.balancePaise, before.balancePaise);
        assert.equal(after.customerName, undefined, 'the name is for staff screens');
        const st = await statement(after.id);
        const rows = st.entries.filter((e) => e.referenceId === order.id);
        assert.deepEqual(rows.map((e) => [e.entryType, e.side, e.amountPaise, e.description]).sort(), [
          ['PAYMENT_CASH', 'CREDIT', order.totalPaise, order.orderNumber],
          ['SALE', 'DEBIT', order.totalPaise, order.orderNumber],
        ]);
        assert.equal(st.closingBalancePaise, after.balancePaise);
        assert.equal(st.openingBalancePaise + st.debitTotalPaise - st.creditTotalPaise, st.closingBalancePaise);
        assert.equal((await call('GET', `/customers/me/ledgers/${after.id}/statement`, { token: other.token })).status, 404);
        assert.equal((await mine(other)).balancePaise, 0);
      });

      test('money for an order that stock cannot fill shows as an advance until the stock leaves', async () => {
        const start = (await mine()).balancePaise;
        const { order, entry } = await recorded();
        await setStock(eggs, null, 'PCSO', 3);
        assert.equal((await confirm(entry)).status, 200);
        assert.deepEqual(await entriesFor(order), ['PAYMENT_CASH']);
        assert.equal((await mine()).balancePaise, start - order.totalPaise);
        await stockUp();
        const o = await orderNow(order.id);
        const resumed = await call('POST', `/admin/orders/${order.id}/processing`, {
          token: T(),
          headers: idem(),
          body: { expectedVersion: o.version },
        });
        assert.equal(resumed.status, 200, JSON.stringify(resumed.json));
        assert.deepEqual(await entriesFor(order), ['PAYMENT_CASH', 'SALE']);
        assert.equal((await mine()).balancePaise, start);
      });

      test('only the Super Admin adds an opening balance, once, and corrections; staff read by their scope', async () => {
        const account = await mine(other);
        const open = (over = {}, token = T(), headers = idem()) =>
          call('POST', `/admin/ledgers/${account.id}/opening-balance`, {
            token,
            headers,
            body: {
              accountId: account.id,
              amountPaise: 150000,
              side: 'DEBIT',
              effectiveDate: day(-2).slice(0, 10),
              reason: 'from the old cash book',
              ...over,
            },
          });
        for (const role of ['GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING'])
          assert.equal((await open({}, as(role))).status, 403, role);
        assert.equal((await open({}, cust.token)).status, 403);
        assert.equal((await open({ accountId: String(new ObjectId()) })).status, 422);
        assert.equal((await open({ effectiveDate: day(3).slice(0, 10) })).status, 422);
        assert.equal((await open({ effectiveDate: '2026-02-30' })).status, 422);
        assert.equal((await open({ reason: 'x' })).status, 422);
        const key = idem();
        const done = await open({}, T(), key);
        assert.equal(done.status, 200, JSON.stringify(done.json));
        assert.equal(done.json.data.balancePaise, 150000);
        assert.equal((await open({}, T(), key)).status, 200, 'a repeat of the same request');
        assert.equal((await open()).json.code, 'OPENING_BALANCE_EXISTS');

        const adjust = (over = {}, token = T(), headers = idem()) =>
          call('POST', '/admin/ledger-adjustments', {
            token,
            headers,
            body: { accountId: account.id, amountPaise: 50000, side: 'CREDIT', reason: 'discount agreed at the counter', ...over },
          });
        assert.equal((await adjust({}, as('GENERAL_MANAGER'))).status, 403);
        assert.equal((await adjust({ amountPaise: 0 })).status, 422);
        const k = idem();
        const posted = await adjust({}, T(), k);
        assert.equal(posted.status, 200, JSON.stringify(posted.json));
        assert.equal(posted.json.data.status, 'POSTED');
        assert.equal((await adjust({}, T(), k)).json.data.id, posted.json.data.id);

        const admin = `/admin/ledgers/${account.id}/statement`;
        const seen = await call('GET', admin, { token: as('GENERAL_MANAGER') });
        assert.equal(seen.status, 200, JSON.stringify(seen.json));
        assert.equal(seen.json.data.closingBalancePaise, 100000);
        assert.deepEqual(
          seen.json.data.entries.map((e) => e.entryType),
          ['OPENING_BALANCE', 'ADJUSTMENT'],
        );
        assert.ok(seen.json.data.entries[1].createdBy.displayName);
        assert.equal((await statement(account.id, other)).entries[1].createdBy, undefined);
        // Older entries by cursor, with the balance carried forward.
        const latest = (await call('GET', `${admin}?limit=1`, { token: T() })).json.data;
        assert.deepEqual([latest.openingBalancePaise, latest.closingBalancePaise, latest.entries.length], [150000, 100000, 1]);
        const older = (await call('GET', `${admin}?limit=1&cursor=${latest.nextCursor}`, { token: T() })).json.data;
        assert.deepEqual([older.openingBalancePaise, older.closingBalancePaise], [0, 150000]);
        assert.equal(older.nextCursor, undefined);

        const byCustomer = await call('GET', `/admin/ledgers?customerId=${other.id}`, { token: as('ASSISTANT_MANAGER') });
        assert.equal(byCustomer.status, 200, JSON.stringify(byCustomer.json));
        assert.equal(byCustomer.json.items[0].balancePaise, 100000);
        assert.ok(byCustomer.json.items[0].customerName);
        const marketing = await call('GET', '/admin/ledgers', { token: as('MARKETING') });
        assert.deepEqual(marketing.json.items, []);
        assert.ok([403, 404].includes((await call('GET', admin, { token: as('MARKETING') })).status));
        assert.equal((await call('GET', admin, { token: cust.token })).status, 403);
        const actions = (await ctx.db.collection('auditEvents').find({ targetId: account.id }).toArray()).map((a) => a.action).sort();
        // the three statements the General Manager and Super Admin opened are on record; refused and customer reads are not (PRD 19.4)
        assert.deepEqual(actions, [
          'LEDGER_ADJUSTMENT_ADDED',
          'LEDGER_OPENING_BALANCE_ADDED',
          'LEDGER_VIEWED',
          'LEDGER_VIEWED',
          'LEDGER_VIEWED',
        ]);
      });

      test('all addresses together: only while the Super Admin has switched it on; nothing is merged (D-0293)', async () => {
        const mineAll = (token, query = '') => call('GET', `/customers/me/statement${query}`, { token });
        const staffAll = (token, id = other.id) => call('GET', `/admin/customers/${id}/statement`, { token });
        assert.equal((await mineAll(other.token)).status, 404, 'off until switched on');
        assert.equal((await staffAll(T())).status, 404);
        const set = (token, value, headers) => call('PATCH', '/admin/settings/CONSOLIDATED_STATEMENT', { token, headers, body: { value } });
        assert.equal((await set(as('GENERAL_MANAGER'), { enabled: true })).status, 404);
        assert.equal((await set(T(), { enabled: 'yes' })).status, 422);
        const on = await set(T(), { enabled: true });
        assert.equal(on.status, 200, JSON.stringify(on.json));

        const separate = (await call('GET', '/customers/me/ledgers', { token: other.token })).json.items;
        const all = await mineAll(other.token);
        assert.equal(all.status, 200, JSON.stringify(all.json));
        assert.deepEqual(all.json.data.accounts.map((a) => a.id).sort(), separate.map((a) => a.id).sort());
        assert.equal(
          all.json.data.closingBalancePaise,
          separate.reduce((n, a) => n + a.balancePaise, 0),
        );
        assert.equal(all.json.data.accounts[0].customerName, undefined);
        assert.ok(all.json.data.entries.every((e) => e.ledgerAccountId && e.createdBy === undefined));
        const latest = (await mineAll(other.token, '?limit=1')).json.data;
        assert.deepEqual([latest.entries.length, latest.closingBalancePaise], [1, all.json.data.closingBalancePaise]);
        assert.ok(latest.nextCursor);

        const staff = await staffAll(as('GENERAL_MANAGER'));
        assert.equal(staff.status, 200, JSON.stringify(staff.json));
        assert.ok(staff.json.data.accounts[0].customerName);
        const looked = await ctx.db.collection('auditEvents').find({ action: 'LEDGER_VIEWED', targetId: other.id }).toArray();
        assert.equal(looked.length, 1, 'all addresses together: recorded against the customer');
        assert.ok([403, 404].includes((await staffAll(as('MARKETING'))).status), "not this Marketing member's customer");
        assert.equal((await staffAll(T(), String(new ObjectId()))).status, 404);
        assert.equal((await staffAll(cust.token)).status, 403);
        assert.equal((await set(T(), { enabled: false }, hdr(on))).status, 200);
        assert.equal((await mineAll(other.token)).status, 404);
      });
    });
  });

  describe('cash collected by the Marketing team (PRD 13.3)', () => {
    const PROFILE = {
      enabled: true,
      legalName: 'Test Supplier (not real)',
      address: 'Test address',
      stateName: 'Madhya Pradesh',
      stateCode: '23',
      gstin: '23ABCDE1234F1Z5',
      numberPrefix: 'KPF',
      signatoryName: '',
      terms: '',
      paymentText: '',
      phone: '',
      email: '',
      hi: {},
    };
    const M = () => as('MARKETING');
    const userIdOf = async (role) => (await users().findOne({ managementRole: role }))._id;
    let mine;

    before(async () => {
      const now = await call('GET', '/admin/settings/INVOICE_PROFILE', { token: T() });
      const saved = await call('PATCH', '/admin/settings/INVOICE_PROFILE', {
        token: T(),
        body: { value: PROFILE },
        headers: now.status === 200 ? { 'If-Match': now.headers.get('etag') } : {},
      });
      assert.equal(saved.status, 200, JSON.stringify(saved.json));
      // a customer the Marketing person onboarded, in a PIN code assigned to them
      mine = await customer({ types: ['TRADER'] });
      const marketingId = await userIdOf('MARKETING');
      await ctx.db
        .collection('customerProfiles')
        .updateOne({ userId: new ObjectId(mine.id) }, { $set: { createdByMarketingUserId: marketingId } });
      const at = new Date();
      await ctx.db.collection('marketingPinAssignments').insertOne({
        marketingUserId: marketingId,
        pinCodeIds: [pinA],
        effectiveFrom: new Date(at.getTime() - 86_400_000),
        effectiveTo: null,
        assignedBy: await userIdOf('SUPER_ADMIN'),
        active: true,
        version: 1,
        createdAt: at,
        updatedAt: at,
      });
    });

    const invoiceFor = (order, token = M()) => call('POST', `/admin/orders/${order.id}/invoice`, { token });
    const record = (order, invoiceId, over = {}, token = M()) =>
      call('POST', '/admin/cash-collections', {
        token,
        headers: idem(),
        body: {
          invoiceId,
          amountPaise: order.totalPaise,
          currency: 'INR',
          receiptReference: `MK-${rand(3)}`,
          collectedAt: new Date().toISOString(),
          ...over,
        },
      });
    const confirm = (entry, confirmed = true) =>
      call('POST', `/cash-collections/${entry.id}/customer-confirmation`, {
        token: mine.token,
        headers: idem(),
        body: { confirmed, amountPaise: entry.amountPaise },
      });
    const act = (entry, what, token, body, headers = {}) =>
      call('POST', `/admin/cash-collections/${entry.id}/${what}`, { token, body, headers: { ...idem(), ...headers } });
    const approveCash = (entry, token, version = entry.version) =>
      act(entry, 'approve', token, { decision: 'APPROVE' }, { 'If-Match': `"${version}"` });
    const rowOf = (entry) => ctx.db.collection('cashCollectionRequests').findOne({ _id: new ObjectId(entry.id) });
    const entriesOf = async (orderId) =>
      (await ctx.db.collection('ledgerEntries').find({ referenceId: orderId }).sort({ createdAt: 1, _id: 1 }).toArray()).map(
        (e) => `${e.entryType}:${e.side}`,
      );
    const eggs100 = async () => Number((await balance(eggs)).onHandMicro) / 1_000_000;

    /** An order of the onboarded customer with its invoice and a recorded, customer-confirmed cash entry. */
    async function collected() {
      await stockUp();
      const { order } = await payable(mine);
      const inv = await invoiceFor(order);
      assert.equal(inv.status, 201, JSON.stringify(inv.json));
      const r = await record(order, inv.json.data.id);
      assert.equal(r.status, 201, JSON.stringify(r.json));
      const said = await confirm(r.json.data);
      assert.equal(said.status, 200, JSON.stringify(said.json));
      return { order, invoice: inv.json.data, entry: said.json.data };
    }

    test('only against an issued invoice, for their own customer; the invoiced order cannot be changed, only cancelled', async () => {
      await stockUp();
      const { order } = await payable(mine);
      const noInvoice = await record(order, undefined, { orderId: order.id });
      assert.equal(noInvoice.status, 422, JSON.stringify(noInvoice.json));
      const stranger = await payable(cust);
      assert.equal((await invoiceFor(stranger.order)).status, 403);
      assert.equal((await invoiceFor(order, as('GENERAL_MANAGER'))).status, 403);
      const first = await invoiceFor(order);
      assert.equal(first.status, 201, JSON.stringify(first.json));
      assert.equal((await invoiceFor(order)).json.data.invoiceNumber, first.json.data.invoiceNumber, 'asked twice, one invoice');
      const changed = await call('POST', `/admin/orders/${order.id}/reprice`, {
        token: T(),
        headers: idem(),
        body: { expectedVersion: order.version, reason: 'new rates' },
      });
      assert.equal(changed.json.code, 'ORDER_INVOICED', JSON.stringify(changed.json));
      const cancelled = await call('POST', `/orders/${order.id}/cancel`, {
        token: mine.token,
        headers: idem(),
        body: { reason: 'Changed my mind', expectedVersion: order.version },
      });
      assert.equal(cancelled.status, 200, JSON.stringify(cancelled.json));
      const stored = await ctx.db.collection('invoices').findOne({ orderId: new ObjectId(order.id) });
      assert.ok(stored.cancelledAt instanceof Date);
      assert.equal((await record(order, first.json.data.id)).status, 422, 'a cancelled invoice takes no cash');
    });

    test('confirmed by the customer, then approved by someone else: paid once, stock taken once', async () => {
      const before = (await stockUp(), await eggs100());
      const { order, entry } = await collected();
      assert.equal(entry.status, 'PENDING_APPROVAL');
      let held = await orderNow(order.id);
      assert.deepEqual([held.status, held.paymentStatus], ['PAYMENT_PENDING', 'CASH_PENDING_APPROVAL']);
      assert.deepEqual(await entriesOf(order.id), []);
      const online = await pay(mine, order.id, held.priceHash);
      assert.equal(online.json.code, 'ORDER_NOT_PAYABLE', JSON.stringify(online.json));
      const cancel = await call('POST', `/admin/orders/${order.id}/cancel`, {
        token: T(),
        headers: idem(),
        body: { reason: 'Mistake', expectedVersion: held.version },
      });
      assert.equal(cancel.json.code, 'CASH_ENTRY_OPEN', JSON.stringify(cancel.json));
      for (const role of ['MARKETING', 'ASSISTANT_MANAGER']) assert.equal((await approveCash(entry, as(role))).status, 403, role);
      assert.equal((await approveCash(entry, as('GENERAL_MANAGER'), 1)).status, 412);
      const ok = await approveCash(entry, as('GENERAL_MANAGER'));
      assert.equal(ok.status, 200, JSON.stringify(ok.json));
      assert.equal(ok.json.data.status, 'APPROVED');
      held = await orderNow(order.id);
      assert.deepEqual([held.status, held.paymentStatus], ['PROCESSING', 'CAPTURED']);
      assert.deepEqual(await entriesOf(order.id), ['PAYMENT_CASH:CREDIT', 'SALE:DEBIT']);
      assert.equal(await eggs100(), before - 10);
      assert.equal((await approveCash(ok.json.data, as('GENERAL_MANAGER'))).status, 409, 'not twice');
    });

    test('nobody approves their own entry', async () => {
      const { entry } = await collected();
      await ctx.db
        .collection('cashCollectionRequests')
        .updateOne({ _id: new ObjectId(entry.id) }, { $set: { 'collectedBy.id': String(await userIdOf('SUPER_ADMIN')) } });
      const own = await approveCash(entry, T());
      assert.equal(own.status, 403, JSON.stringify(own.json));
      assert.equal((await approveCash(entry, as('GENERAL_MANAGER'))).status, 200);
    });

    test('P1-781 receipts can be numbered automatically, and approval can be given to one role', async () => {
      const setPolicy = async (value, token = as('GENERAL_MANAGER')) => {
        const now = await call('GET', '/admin/settings/CASH_POLICY', { token: T() });
        return call('PATCH', '/admin/settings/CASH_POLICY', {
          token,
          body: { value },
          headers: now.status === 200 ? { 'If-Match': now.headers.get('etag') } : {},
        });
      };
      assert.equal((await setPolicy({ approvers: 'ANY', receiptNumbering: 'AUTO', prefix: '' })).status, 422);
      assert.equal((await setPolicy({ approvers: 'ANY', receiptNumbering: 'BOOK', prefix: '' }, M())).status, 403);
      const saved = await setPolicy({ approvers: 'SUPER_ADMIN', receiptNumbering: 'AUTO', prefix: 'rc' });
      assert.equal(saved.status, 200, JSON.stringify(saved.json));
      try {
        await stockUp();
        const { order } = await payable(mine);
        const inv = (await invoiceFor(order)).json.data;
        const typed = await record(order, inv.id);
        assert.equal(typed.json.code, 'RECEIPT_NUMBER_AUTOMATIC', JSON.stringify(typed.json));
        const made = await record(order, inv.id, { receiptReference: undefined });
        assert.equal(made.status, 201, JSON.stringify(made.json));
        assert.match(made.json.data.receiptReference, /^RC\/\d{2}-\d{2}\/000001$/);
        const said = (await confirm(made.json.data)).json.data;
        const no = await approveCash(said, as('GENERAL_MANAGER'));
        assert.equal(no.json.code, 'NOT_ASSIGNED_APPROVER', JSON.stringify(no.json));
        assert.equal((await approveCash(said, T())).status, 200);
      } finally {
        await setPolicy({ approvers: 'ANY', receiptNumbering: 'BOOK', prefix: '' });
      }
      await stockUp();
      const { order } = await payable(mine);
      const inv = (await invoiceFor(order)).json.data;
      const missing = await record(order, inv.id, { receiptReference: undefined });
      assert.equal(missing.status, 422, JSON.stringify(missing.json));
    });

    test('rejected with a reason: the order waits for payment again; a correction goes back to approval', async () => {
      const { order, entry } = await collected();
      assert.equal((await act(entry, 'reject', as('GENERAL_MANAGER'), { decision: 'REJECT' })).status, 422);
      const no = await act(entry, 'reject', as('GENERAL_MANAGER'), { decision: 'REJECT', reason: 'Cash not handed in' });
      assert.equal(no.status, 200, JSON.stringify(no.json));
      let o = await orderNow(order.id);
      assert.deepEqual([o.status, o.paymentStatus ?? null], ['PAYMENT_PENDING', null]);
      const fixed = await act(no.json.data, 'correct', T(), {
        reason: 'Handed in today',
        expectedVersion: no.json.data.version,
        receiptReference: 'MK-FIXED',
      });
      assert.equal(fixed.status, 200, JSON.stringify(fixed.json));
      assert.deepEqual([fixed.json.data.status, fixed.json.data.receiptReference], ['PENDING_APPROVAL', 'MK-FIXED']);
      assert.equal((await approveCash(fixed.json.data, T())).status, 403, 'the corrector cannot approve');
      assert.equal((await approveCash(fixed.json.data, as('GENERAL_MANAGER'))).status, 200);
      o = await orderNow(order.id);
      assert.deepEqual([o.status, o.paymentStatus], ['PROCESSING', 'CAPTURED']);
    });

    test('a customer who says no holds the order until staff decide; a correction asks them again', async () => {
      await stockUp();
      const { order } = await payable(mine);
      const inv = await invoiceFor(order);
      const entry = (await record(order, inv.json.data.id)).json.data;
      const no = await confirm(entry, false);
      assert.equal(no.json.data.status, 'DISPUTED', JSON.stringify(no.json));
      assert.equal((await orderNow(order.id)).paymentStatus, 'CASH_DISPUTED');
      const fixed = await act(no.json.data, 'correct', T(), {
        reason: 'Spoke with the customer',
        expectedVersion: no.json.data.version,
        note: 'agreed by phone',
      });
      assert.equal(fixed.json.data.status, 'PENDING_CUSTOMER_CONFIRMATION', JSON.stringify(fixed.json));
      assert.equal((await orderNow(order.id)).paymentStatus, 'CASH_AWAITING_CONFIRMATION');
      assert.equal((await confirm(fixed.json.data)).json.data.status, 'PENDING_APPROVAL');
    });

    test('a reversal keeps the old entries, holds the goods, and a new approval does not take stock again', async () => {
      const { order, entry } = await collected();
      const ok = (await approveCash(entry, as('GENERAL_MANAGER'))).json.data;
      const stock = await eggs100();
      assert.equal((await act(ok, 'reverse', as('GENERAL_MANAGER'), { reason: 'Note was fake', expectedVersion: 1 })).status, 412);
      const rev = await act(ok, 'reverse', as('GENERAL_MANAGER'), { reason: 'Note was fake', expectedVersion: ok.version });
      assert.equal(rev.status, 200, JSON.stringify(rev.json));
      let o = await orderNow(order.id);
      assert.deepEqual([o.status, o.paymentStatus], ['ON_HOLD', 'CASH_REVERSED']);
      const resume = await call('POST', `/admin/orders/${order.id}/processing`, {
        token: T(),
        headers: idem(),
        body: { expectedVersion: o.version },
      });
      assert.equal(resume.json.code, 'ORDER_REFUNDED', JSON.stringify(resume.json));
      const fixed = await act(rev.json.data, 'correct', T(), {
        reason: 'Good notes received',
        expectedVersion: rev.json.data.version,
        receiptReference: 'MK-AGAIN',
      });
      assert.equal(fixed.json.data.status, 'PENDING_APPROVAL', JSON.stringify(fixed.json));
      assert.equal((await approveCash(fixed.json.data, as('GENERAL_MANAGER'))).status, 200);
      o = await orderNow(order.id);
      assert.deepEqual([o.status, o.paymentStatus], ['PROCESSING', 'CAPTURED']);
      assert.equal(await eggs100(), stock, 'stock taken only the first time');
      assert.deepEqual(await entriesOf(order.id), ['PAYMENT_CASH:CREDIT', 'SALE:DEBIT', 'CASH_REVERSAL:DEBIT', 'PAYMENT_CASH:CREDIT']);
      assert.equal((await rowOf(entry)).round, 1);
    });
  });

  describe('when the webhook does not arrive, and money back', () => {
    const paid = async () => {
      await stockUp();
      const { order, payment } = await started();
      const payId = `pay_${rand(7)}`;
      know(payId, payment.providerOrderId, 68500);
      assert.equal((await hook(evt('payment.captured', payId, payment.providerOrderId))).status, 202);
      return { order, payment, payId };
    };
    const refund = (paymentId, amountPaise, headers = idem(), token = T(), reason = 'customer could not collect') =>
      call('POST', '/admin/refunds', { token, body: { paymentId, amountPaise, reason }, headers });
    const payRow = (id) => paymentsCol().findOne({ _id: new ObjectId(id) });
    const entries = (orderId) => ctx.db.collection('ledgerEntries').find({ referenceId: orderId }).sort({ _id: 1 }).toArray();

    test("reading an open payment asks the provider and settles it; the checkout key is the customer's and only while payable", async () => {
      await stockUp();
      const { order, payment } = await started();
      assert.equal(payment.checkoutKeyId, 'rzp_test_fake01');
      const still = await call('GET', `/payments/${payment.id}`, { token: cust.token });
      assert.equal(still.json.data.status, 'CREATED');
      const payId = `pay_${rand(7)}`;
      know(payId, payment.providerOrderId, 68500);
      await paymentsCol().updateOne({ _id: new ObjectId(payment.id) }, { $set: { lastCheckedAt: null } });
      const done = await call('GET', `/payments/${payment.id}`, { token: cust.token });
      assert.equal(done.json.data.status, 'CAPTURED', JSON.stringify(done.json));
      assert.equal(done.json.data.checkoutKeyId, undefined);
      assert.equal((await orderNow(order.id)).status, 'PROCESSING');
      assert.equal(Number((await balance(eggs)).onHandMicro), 90_000_000);
      // the webhook arriving afterwards changes nothing
      await hook(evt('payment.captured', payId, payment.providerOrderId));
      assert.equal(Number((await balance(eggs)).onHandMicro), 90_000_000);
    });

    test('a provider that is away leaves the stored state showing', async () => {
      const { payment } = await started();
      refundMode = 'down';
      const r = await call('GET', `/payments/${payment.id}`, { token: cust.token });
      refundMode = 'processed';
      assert.equal(r.status, 200);
      assert.equal(r.json.data.status, 'CREATED');
    });

    test('only the Super Admin refunds, never more than was received, and the statement shows it once confirmed', async () => {
      const { order, payment } = await paid();
      for (const role of ['GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING'])
        assert.equal((await refund(payment.id, 1000, idem(), as(role))).status, 403, role);
      assert.equal((await refund(payment.id, 1000, idem(), cust.token)).status, 403);
      assert.equal((await refund(payment.id, 99)).status, 422);
      assert.equal((await refund(payment.id, 68501)).json.code, 'REFUND_TOO_LARGE');
      const key = idem();
      const part = await refund(payment.id, 8500, key);
      assert.equal(part.status, 200, JSON.stringify(part.json));
      assert.equal(part.json.data.status, 'PROCESSED');
      const calls = refundCalls;
      assert.equal((await refund(payment.id, 8500, key)).json.data.id, part.json.data.id);
      assert.equal(refundCalls, calls, 'a repeat asks for nothing more');
      assert.equal((await payRow(payment.id)).status, 'PARTIALLY_REFUNDED');
      assert.equal((await orderNow(order.id)).paymentStatus, 'PARTIALLY_REFUNDED');
      assert.equal((await refund(payment.id, 60001)).json.code, 'REFUND_TOO_LARGE');
      assert.equal((await refund(payment.id, 60000)).status, 200);
      assert.equal((await payRow(payment.id)).status, 'REFUNDED');
      assert.equal((await refund(payment.id, 100)).json.code, 'PAYMENT_NOT_REFUNDABLE');
      const backs = (await entries(order.id)).filter((e) => e.entryType === 'REFUND');
      assert.deepEqual(
        backs.map((e) => [e.side, e.amountPaise]),
        [
          ['DEBIT', 8500],
          ['DEBIT', 60000],
        ],
      );
      // the list, for the Super Admin only
      const list = await call('GET', '/admin/refunds?status=PROCESSED&limit=1', { token: T() });
      assert.equal(list.status, 200, JSON.stringify(list.json));
      assert.equal(list.json.items.length, 1);
      assert.ok(list.json.nextCursor);
      assert.equal((await call('GET', '/admin/refunds', { token: as('GENERAL_MANAGER') })).status, 403);
      const audits = await ctx.db.collection('auditEvents').countDocuments({ targetId: payment.id, action: 'REFUND_REQUESTED' });
      assert.equal(audits, 2);
      // nothing left to prepare: it cannot be handed over, and can now be cancelled
      const o = await orderNow(order.id);
      const move = (path, body) =>
        call('POST', `/admin/orders/${order.id}/${path}`, { token: T(), body: { expectedVersion: o.version, ...body }, headers: idem() });
      assert.equal((await move('ready-for-pickup', {})).json.code, 'ORDER_REFUNDED');
      const cancel = await move('cancel', { reason: 'refunded in full' });
      assert.equal(cancel.status, 200, JSON.stringify(cancel.json));
      assert.equal(cancel.json.data.status, 'CANCELLED');
    });

    test('P1-788 the Razorpay statement adds online payments, takes off each fee and refund, and takes a payout by hand', async () => {
      const clearing = async () => {
        const list = await call('GET', '/admin/books', { token: T() });
        const account = list.json.items.find((a) => a.kind === 'GATEWAY');
        const st = await call('GET', `/admin/books/${account.id}/statement?limit=100`, { token: T() });
        assert.equal(st.status, 200, JSON.stringify(st.json));
        return { account, lines: st.json.data.entries };
      };
      const before = await clearing();
      const { payment, payId } = await paid();
      const afterPay = await clearing();
      assert.equal(afterPay.account.balancePaise - before.account.balancePaise, 68500 - 118);
      const fee = afterPay.lines.find((e) => e.entryType === 'GATEWAY_FEE' && e.description === payId);
      assert.deepEqual([fee.side, fee.amountPaise], ['CREDIT', 118]);
      assert.equal((await refund(payment.id, 8500)).status, 200);
      const out = await call('POST', `/admin/books/${before.account.id}/entries`, {
        token: T(),
        headers: idem(),
        body: {
          entryType: 'ENTRY',
          side: 'CREDIT',
          amountPaise: 50000,
          effectiveDate: new Date().toISOString().slice(0, 10),
          note: 'paid into the bank',
        },
      });
      assert.equal(out.status, 201, JSON.stringify(out.json));
      const after = await clearing();
      assert.equal(after.account.balancePaise - before.account.balancePaise, 68500 - 118 - 8500 - 50000);
      assert.equal(after.lines.filter((e) => e.entryType === 'ONLINE_REFUND' && e.amountPaise === 8500).length >= 1, true);
      assert.equal((await call('GET', '/admin/books', { token: as('GENERAL_MANAGER') })).status, 403);
    });

    test('P1-786 the customer is told of each refund the provider has made, with its own amount, and of none that failed', async () => {
      const at = new Date();
      await ctx.db.collection('notificationConfig').updateOne(
        { _id: 'ROUTING' },
        {
          $set: { routes: [{ event: 'PAYMENT_REFUNDED', channels: ['IN_APP'], enabled: true }], version: 2, updatedAt: at },
          $setOnInsert: { createdAt: at },
        },
        { upsert: true },
      );
      await ctx.db.collection('notificationTemplates').insertMany(
        ['en', 'hi'].map((language) => ({
          key: 'PAYMENT_REFUNDED',
          channel: 'IN_APP',
          language,
          body: '{{orderNumber}} {{amount}}',
          status: 'PUBLISHED',
          version: 1,
          publishedSnapshot: { subject: null, body: '{{orderNumber}} {{amount}}', version: 1, publishedAt: at },
          createdAt: at,
          updatedAt: at,
        })),
      );
      const { order, payment } = await paid();
      const told = () => ctx.db.collection('notifications').find({ event: 'PAYMENT_REFUNDED' }).sort({ _id: 1 }).toArray();
      refundMode = 'failed';
      assert.equal((await refund(payment.id, 500)).status, 200);
      refundMode = 'processed';
      assert.deepEqual(await told(), []);
      assert.equal((await refund(payment.id, 8500)).status, 200);
      assert.equal((await refund(payment.id, 1000)).status, 200);
      const number = (await orderNow(order.id)).orderNumber;
      assert.deepEqual(
        (await told()).map((n) => n.body.en),
        [`${number} ₹85.00`, `${number} ₹10.00`],
      );
      await ctx.db.collection('notificationConfig').deleteOne({ _id: 'ROUTING' });
      await ctx.db.collection('notificationTemplates').deleteMany({ key: 'PAYMENT_REFUNDED' });
    });

    test('P1-787 the dashboard shows money received, refunded, fees and what still waits for payment', async () => {
      await stockUp();
      const before = await moneyCards();
      const { order, payment } = await paid();
      await paymentsCol().updateOne({ _id: new ObjectId(payment.id) }, { $set: { providerFeePaise: 1618 } });
      assert.equal((await refund(payment.id, 8500)).status, 200);
      const waiting = await started();
      const after = await moneyCards();
      const rise = (id) => after[id] - before[id];
      assert.deepEqual(
        ['online_collected', 'collected_amount', 'online_paid_orders', 'refund_count', 'refund_amount', 'gateway_fees'].map(rise),
        [68500, 68500, 1, 1, 8500, 1618],
      );
      assert.equal(rise('unpaid_amount'), waiting.order.totalPaise);
      assert.equal(rise('cash_collected'), 0);
      const invoices = await ctx.db.collection('invoices').find({ cancelledAt: null }).toArray();
      assert.equal(
        after.invoiced_sales,
        invoices.reduce((n, i) => n + Number(i.totals.totalPaise), 0),
      );
      assert.equal((await orderNow(order.id)).paymentStatus, 'PARTIALLY_REFUNDED');
      // the month's sales report carries the same money, for the orders it counts
      const ist = new Date(Date.now() + 330 * 60_000);
      const report = await call('GET', `/admin/reports/sales/monthly?year=${ist.getUTCFullYear()}&month=${ist.getUTCMonth() + 1}`, {
        token: T(),
      });
      assert.equal(report.status, 200, JSON.stringify(report.json));
      const counted = await ordersCol()
        .find({ status: { $nin: ['CANCELLED', 'REJECTED'] } })
        .toArray();
      const ofCounted = async (entryType) =>
        (
          await ctx.db
            .collection('ledgerEntries')
            .find({ entryType, referenceId: { $in: counted.map((o) => String(o._id)) } })
            .toArray()
        ).reduce((n, e) => n + Number(e.amountPaise), 0);
      assert.equal(report.json.data.refundPaise, await ofCounted('REFUND'));
      assert.equal(
        report.json.data.collectedPaise,
        (await ofCounted('PAYMENT_ONLINE')) + (await ofCounted('PAYMENT_CASH')) - (await ofCounted('CASH_REVERSAL')),
      );
      assert.ok(report.json.data.refundPaise >= 8500 && report.json.data.collectedPaise >= 68500);
      const marketing = await call('GET', '/admin/dashboard', { token: as('MARKETING') });
      assert.ok(!marketing.json.data.widgets.some((w) => w.permissionKey === 'dashboard.payments'));
    });

    test('money sent back after collection does not stop the order being closed', async () => {
      const { order, payment } = await paid();
      const step = async (path, body = {}) => {
        const o = await orderNow(order.id);
        return call('POST', `/admin/orders/${order.id}/${path}`, {
          token: T(),
          body: { expectedVersion: o.version, ...body },
          headers: idem(),
        });
      };
      assert.equal((await step('ready-for-pickup')).status, 200);
      assert.equal((await step('collected')).status, 200);
      assert.equal((await refund(payment.id, 68500)).status, 200);
      const done = await step('complete');
      assert.equal(done.status, 200, JSON.stringify(done.json));
      assert.equal(done.json.data.status, 'COMPLETED');
    });

    test('a refund the provider has not finished, refused, or could not be reached about', async () => {
      const { order, payment, payId } = await paid();
      refundMode = 'refused';
      const no = await refund(payment.id, 1000);
      assert.equal(no.json.data.status, 'FAILED');
      assert.equal((await payRow(payment.id)).status, 'CAPTURED');
      refundMode = 'down';
      const unknown = await refund(payment.id, 68500);
      assert.equal(unknown.status, 200);
      assert.equal(unknown.json.data.status, 'PENDING');
      assert.equal((await payRow(payment.id)).status, 'REFUND_PENDING');
      assert.equal((await refund(payment.id, 100)).json.code, 'REFUND_TOO_LARGE', 'the amount is held while unknown');
      assert.equal((await entries(order.id)).filter((e) => e.entryType === 'REFUND').length, 0);
      // reconcile sends the same refund again, then the provider's message finishes it
      refundMode = 'pending';
      const p = await payRow(payment.id);
      const rec = await call('POST', `/admin/payments/${payment.id}/reconcile`, {
        token: T(),
        body: { expectedVersion: p.version },
        headers: { ...idem(), 'If-Match': `"${p.version}"` },
      });
      assert.equal(rec.status, 200, JSON.stringify(rec.json));
      assert.equal(rec.json.data.status, 'REFUND_PENDING');
      const made = providerRefunds.get(payId);
      assert.equal(made.length, 1);
      made[0].status = 'processed';
      const told = await hook({ event: 'refund.processed', payload: { refund: { entity: { id: made[0].id, payment_id: payId } } } });
      assert.equal(told.status, 202, JSON.stringify(told.json));
      refundMode = 'processed';
      assert.equal((await payRow(payment.id)).status, 'REFUNDED');
      assert.equal((await entries(order.id)).filter((e) => e.entryType === 'REFUND').length, 1);
    });

    test('the reconciliation list and the scheduled check', async () => {
      await stockUp();
      const { order, payment } = await started();
      const payments = createPaymentService({ client: ctx.client, db: ctx.db, gateway, webhookSecret: WEBHOOK_SECRET, inventory });
      know(`pay_${rand(7)}`, payment.providerOrderId, 68500, 'authorized');
      await payments.checkPending({ olderThanMs: -1000, everyMs: -1000, limit: 1000 });
      assert.equal((await payRow(payment.id)).status, 'AUTHORIZED');
      const list = await call('GET', '/admin/payments/reconciliation?status=AUTHORIZED', { token: as('GENERAL_MANAGER') });
      assert.equal(list.status, 200, JSON.stringify(list.json));
      assert.equal(list.json.items.find((x) => x.id === payment.id).orderNumber, (await orderNow(order.id)).orderNumber);
      assert.ok(list.json.items.every((x) => x.status === 'AUTHORIZED'));
      assert.equal((await call('GET', '/admin/payments/reconciliation', { token: as('MARKETING') })).status, 403);
      for (const [k, v] of provider) if (v.orderId === payment.providerOrderId) provider.set(k, { ...v, status: 'captured' });
      await payments.checkPending({ olderThanMs: -1000, everyMs: -1000, limit: 1000 });
      assert.equal((await payRow(payment.id)).status, 'CAPTURED');
      assert.equal((await orderNow(order.id)).status, 'PROCESSING');
    });

    test('a stock exception is closed only by fulfilling it once stock is back', async () => {
      await stockUp();
      const { order, payment } = await started();
      await setStock(eggs, null, 'PCSO', 1);
      const payId = `pay_${rand(7)}`;
      know(payId, payment.providerOrderId, 68500);
      await hook(evt('payment.captured', payId, payment.providerOrderId));
      assert.equal((await orderNow(order.id)).status, 'STOCK_EXCEPTION');
      const row = await ctx.db.collection('stockExceptions').findOne({ orderId: new ObjectId(order.id) });
      const resolve = (resolution, token = T()) =>
        call('POST', `/admin/inventory/exceptions/${row._id}/resolve`, {
          token,
          body: { resolution, expectedVersion: row.version },
          headers: idem(),
        });
      assert.equal((await resolve('CANCEL_LINE')).json.code, 'RESOLUTION_NOT_OFFERED');
      assert.equal((await resolve('ADJUST_AND_FULFIL', as('ASSISTANT_MANAGER'))).status, 403);
      const short = await resolve('ADJUST_AND_FULFIL');
      assert.equal(short.status, 409, JSON.stringify(short.json));
      await stockUp();
      const ok = await resolve('ADJUST_AND_FULFIL');
      assert.equal(ok.status, 200, JSON.stringify(ok.json));
      assert.equal(ok.json.data.status, 'RESOLVED');
      assert.equal((await orderNow(order.id)).status, 'PROCESSING');
      assert.equal(Number((await balance(eggs)).onHandMicro), 90_000_000);
    });

    describe('GST invoices (PRD 10.6, 10.7)', () => {
      const PROFILE = {
        enabled: true,
        legalName: 'Test Supplier (not real)',
        address: 'Test address\nDewas',
        stateName: 'Madhya Pradesh',
        stateCode: '23',
        gstin: '23ABCDE1234F1Z5',
        numberPrefix: 'KPF',
        signatoryName: '',
        terms: '',
        paymentText: '',
        phone: '',
        email: '',
        hi: { legalName: 'परीक्षण विक्रेता' },
      };
      const saveProfile = async (value) => {
        const now = await call('GET', '/admin/settings/INVOICE_PROFILE', { token: T() });
        return call('PATCH', '/admin/settings/INVOICE_PROFILE', {
          token: T(),
          body: { value },
          headers: now.status === 200 ? { 'If-Match': now.headers.get('etag') } : {},
        });
      };
      const invoiceOf = async (orderId) => ctx.db.collection('invoices').findOne({ orderId: new ObjectId(orderId) });
      const file = async (path, token) => {
        const res = await fetch(base + path, { headers: { Authorization: `Bearer ${token}`, 'X-Forwarded-For': newIp() } });
        return {
          status: res.status,
          type: res.headers.get('content-type'),
          name: res.headers.get('content-disposition'),
          body: Buffer.from(await res.arrayBuffer()),
        };
      };

      test('nothing is issued until the company details are complete and switched on', async () => {
        assert.equal((await saveProfile({ ...PROFILE, legalName: '' })).status, 422);
        assert.equal((await saveProfile({ ...PROFILE, gstin: '27ABCDE1234F1Z5' })).status, 422, 'the GSTIN belongs to another state');
        const off = await saveProfile({ ...PROFILE, enabled: false });
        assert.equal(off.status, 200, JSON.stringify(off.json));
        assert.equal(
          (await call('PATCH', '/admin/settings/INVOICE_PROFILE', { token: as('GENERAL_MANAGER'), body: { value: PROFILE } })).status,
          404,
        );
        const { order } = await paid();
        assert.equal(await invoiceOf(order.id), null);
        assert.equal((await file(`/admin/orders/${order.id}/invoice`, T())).status, 404);
      });

      test('a paid order gets one invoice with tax split out, numbered in order, downloadable by its customer only', async () => {
        assert.equal((await saveProfile(PROFILE)).status, 200);
        const first = await paid();
        const second = await paid();
        const a = await invoiceOf(first.order.id);
        const b = await invoiceOf(second.order.id);
        assert.match(a.invoiceNumber, /^KPF\/\d\d-\d\d\/\d{6}$/);
        assert.equal(Number(b.sequence), Number(a.sequence) + 1, 'consecutive');
        assert.equal(a.kind, 'TAX_INVOICE');
        assert.equal(a.lines[0].hsn, '0207');
        assert.equal(a.totals.totalPaise, 68500);
        assert.equal(a.totals.taxablePaise + a.totals.cgstPaise + a.totals.sgstPaise, 68500);
        const order = await call('GET', `/orders/${first.order.id}`, { token: cust.token });
        assert.equal(order.json.data.invoiceId, String(a._id));
        assert.equal(order.json.data.invoiceNumber, a.invoiceNumber);
        const meta = await call('GET', `/invoices/${a._id}`, { token: cust.token });
        assert.equal(meta.status, 200, JSON.stringify(meta.json));
        assert.equal(meta.json.data.invoiceNumber, a.invoiceNumber);
        for (const lang of ['en', 'hi']) {
          const pdf = await file(`/invoices/${a._id}/download?language=${lang}`, cust.token);
          assert.equal(pdf.status, 200);
          assert.equal(pdf.type, 'application/pdf');
          assert.equal(pdf.body.subarray(0, 5).toString(), '%PDF-');
          assert.match(pdf.name, lang === 'hi' ? /-hi\.pdf"$/ : /000\d+\.pdf"$/);
        }
        const stranger = await customer({ types: ['TRADER'] });
        assert.equal((await file(`/invoices/${a._id}/download`, stranger.token)).status, 404);
        assert.equal((await file(`/invoices/${new ObjectId()}/download`, cust.token)).status, 404);
        assert.equal((await file(`/admin/orders/${first.order.id}/invoice`, as('GENERAL_MANAGER'))).status, 200);
        assert.equal((await file(`/admin/orders/${first.order.id}/invoice`, as('MARKETING'))).status, 403, 'not their customer');
        // P1-790: what an Assistant Manager may not see is not on the PDF drawn for them either
        const pdfFor = async (role) => (await file(`/admin/orders/${first.order.id}/invoice`, as(role))).body;
        const settings = ctx.db.collection('settings');
        assert.deepEqual(await pdfFor('ASSISTANT_MANAGER'), await pdfFor('GENERAL_MANAGER'));
        const mask = await call('PATCH', '/admin/settings/AM_MASKING', { token: T(), body: { value: { fields: ['ADDRESS'] } } });
        assert.equal(mask.status, 200, JSON.stringify(mask.json));
        assert.notDeepEqual(await pdfFor('ASSISTANT_MANAGER'), await pdfFor('GENERAL_MANAGER'));
        await settings.deleteOne({ key: 'AM_MASKING' });
        // the details may change later; an issued invoice does not
        assert.equal((await saveProfile({ ...PROFILE, legalName: 'Renamed (not real)' })).status, 200);
        assert.equal((await invoiceOf(first.order.id)).supplier.legalName, 'Test Supplier (not real)');
      });

      test('orders paid while invoicing was off are caught up; a stock shortfall is not billed until fulfilled', async () => {
        assert.equal((await saveProfile({ ...PROFILE, enabled: false })).status, 200);
        const early = await paid();
        assert.equal((await saveProfile(PROFILE)).status, 200);
        const invoices = createInvoiceService({ client: ctx.client, db: ctx.db });
        await stockUp();
        const short = await started();
        await setStock(eggs, null, 'PCSO', 1);
        const payId = `pay_${rand(7)}`;
        know(payId, short.payment.providerOrderId, 68500);
        await hook(evt('payment.captured', payId, short.payment.providerOrderId));
        await invoices.issueMissing({ limit: 1000 });
        assert.ok(await invoiceOf(early.order.id));
        assert.equal(await invoiceOf(short.order.id), null);
        assert.equal((await invoices.issueMissing({ limit: 1000 })).issued, 0);
        await stockUp();
      });

      test('P1-800 the Super Admin issues one credit note for a completed refund, and the customer can download it', async () => {
        assert.equal((await saveProfile(PROFILE)).status, 200);
        const { order, payment } = await paid();
        const invoice = await invoiceOf(order.id);
        const issue = (refundId, token = T()) => call('POST', `/admin/refunds/${refundId}/credit-note`, { token });
        const listed = async (id) => (await call('GET', '/admin/refunds?limit=100', { token: T() })).json.items.find((r) => r.id === id);
        const part = (await refund(payment.id, 8500)).json.data;
        let row = await listed(part.id);
        assert.deepEqual([row.creditNoteDue, row.invoiceNumber, row.creditNoteNumber], [true, invoice.invoiceNumber, undefined]);
        for (const role of ['GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING'])
          assert.equal((await issue(part.id, as(role))).status, 403, role);
        assert.equal((await issue(part.id, cust.token)).status, 403);
        assert.equal((await issue(String(new ObjectId()))).status, 404);
        const made = await issue(part.id);
        assert.equal(made.status, 201, JSON.stringify(made.json));
        const note = made.json.data;
        assert.match(note.creditNoteNumber, /^KPF\/\d\d-\d\d\/C\d{5}$/);
        assert.ok(note.creditNoteNumber.length <= 16);
        assert.equal(note.totalPaise, 8500);
        assert.equal(note.taxablePaise + note.gstIncludedPaise, 8500);
        assert.equal((await issue(part.id)).json.data.id, note.id, 'asking again gives the same note');
        row = await listed(part.id);
        assert.deepEqual([row.creditNoteDue, row.creditNoteNumber], [false, note.creditNoteNumber]);
        // the rest of the money: the two notes add up to the invoice to the paisa, head by head
        const rest = (await refund(payment.id, 60000)).json.data;
        const second = await issue(rest.id);
        assert.equal(second.status, 201, JSON.stringify(second.json));
        const notes = await ctx.db.collection('creditNotes').find({ invoiceId: invoice._id }).sort({ sequence: 1 }).toArray();
        assert.equal(Number(notes[1].sequence), Number(notes[0].sequence) + 1);
        for (const key of ['totalPaise', 'cgstPaise', 'sgstPaise', 'taxablePaise'])
          assert.equal(notes[0].totals[key] + notes[1].totals[key], invoice.totals[key], key);
        // the customer sees both on the invoice and downloads them; nobody else does
        const meta = await call('GET', `/invoices/${invoice._id}`, { token: cust.token });
        assert.deepEqual(
          meta.json.data.creditNotes.map((n) => n.creditNoteNumber),
          notes.map((n) => n.creditNoteNumber),
        );
        for (const lang of ['en', 'hi']) {
          const pdf = await file(`/credit-notes/${note.id}/download?language=${lang}`, cust.token);
          assert.equal(pdf.status, 200);
          assert.equal(pdf.body.subarray(0, 5).toString(), '%PDF-');
          assert.match(pdf.name, lang === 'hi' ? /C\d{5}-hi\.pdf"$/ : /C\d{5}\.pdf"$/);
        }
        const stranger = await customer({ types: ['TRADER'] });
        assert.equal((await file(`/credit-notes/${note.id}/download`, stranger.token)).status, 404);
        assert.equal((await file(`/admin/credit-notes/${note.id}/download`, T())).status, 200);
        assert.equal((await file(`/admin/credit-notes/${note.id}/download`, as('GENERAL_MANAGER'))).status, 403);
        const audit = await ctx.db.collection('auditEvents').findOne({ targetId: note.id, action: 'CREDIT_NOTE_ISSUED' });
        assert.equal(audit.actorRole, 'SUPER_ADMIN');
      });

      test('P1-801 no credit note for a refund that is not complete, has no invoice, or returns an extra payment', async () => {
        assert.equal((await saveProfile({ ...PROFILE, enabled: false })).status, 200);
        const issue = (refundId) => call('POST', `/admin/refunds/${refundId}/credit-note`, { token: T() });
        const unbilled = await paid();
        const a = (await refund(unbilled.payment.id, 1000)).json.data;
        assert.equal((await issue(a.id)).json.code, 'NO_INVOICE_TO_CREDIT');
        assert.equal((await saveProfile(PROFILE)).status, 200);
        const billed = await paid();
        refundMode = 'pending';
        const waiting = (await refund(billed.payment.id, 1000)).json.data;
        refundMode = 'processed';
        assert.equal((await issue(waiting.id)).json.code, 'REFUND_NOT_PROCESSED');
        // money that was not the payment for the order: the invoice stands
        await paymentsCol().updateOne({ _id: new ObjectId(billed.payment.id) }, { $set: { settledOrder: false } });
        const extra = (await refund(billed.payment.id, 1000)).json.data;
        assert.equal((await issue(extra.id)).json.code, 'REFUND_OF_EXTRA_PAYMENT');
        const row = (await call('GET', '/admin/refunds?limit=100', { token: T() })).json.items.find((r) => r.id === extra.id);
        assert.equal(row.creditNoteDue, false);
      });
    });
  });
});
