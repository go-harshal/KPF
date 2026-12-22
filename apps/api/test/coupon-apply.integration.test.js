// Coupons on the cart, quote and order, code validation and the offer lists (D-0122) over real HTTP against a real MongoDB replica set.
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

describe('coupons applied on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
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
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-coupon-apply' });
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
  let eggsRule;
  let cust;
  const rules = () => ctx.db.collection('priceRules');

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
    eggsRule = await newRule({ productId: eggs, unitCode: 'PCSO', unitPricePaise: 600 });
    await newRule({ productId: chicken, variantId: chickenVariant, unitCode: 'KGO', unitPricePaise: 25000 });
    cust = await customer({ types: ['TRADER'] });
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
  const place = (who, quote, headers = idem(), extra = {}) =>
    call('POST', '/orders', {
      token: who.token,
      body: { quoteId: quote.quoteId, quoteHash: quote.quoteHash, acceptedTermsVersion: 'terms-test-1', ...extra },
      headers,
    });
  const approve = (token, o, body = {}, headers = idem()) =>
    call('POST', `/admin/orders/${o.id}/approve`, { token, body: { expectedVersion: o.version, ...body }, headers });

  // ---------------------------------------------------------------- coupon helpers
  const nameOk = { en: 'Offer', hi: 'ऑफर' };
  const live = () => ({
    validFrom: new Date(Date.now() - 86400000).toISOString(),
    validUntil: new Date(Date.now() + 30 * 86400000).toISOString(),
  });
  const makeCoupon = async (over = {}, token = as('GENERAL_MANAGER')) => {
    const code = `T${rand(5).toUpperCase()}`;
    const made = await call('POST', '/admin/coupons', {
      token,
      body: {
        name: nameOk,
        code,
        discountType: 'PERCENTAGE',
        discountValue: 1000,
        targeting: { customerTypes: ['TRADER'] },
        ...live(),
        usageLimit: 10,
        perCustomerLimit: 5,
        maxDiscountPaise: 5000,
        stackingPolicy: 'STACKABLE',
        ...over,
      },
    });
    assert.equal(made.status, 201, JSON.stringify(made.json));
    const pub = await call('POST', `/admin/coupons/${made.json.data.id}/publish`, {
      token,
      body: { publishNow: true },
      headers: hdr(made),
    });
    assert.equal(pub.status, 200, JSON.stringify(pub.json));
    return { id: made.json.data.id, code };
  };
  const quoteWith = (who, codes) => call('POST', '/orders/quote', { token: who.token, body: basket(who, { couponCodes: codes }) });
  const couponRow = (id) => ctx.db.collection('coupons').findOne({ _id: new ObjectId(id) });
  const reasons = (r) => r.json.meta.errors.map((e) => `${e.path}:${e.message}`);
  const sumDiscount = (lines) => lines.reduce((s, l) => s + l.discountPaise, 0);

  describe('amounts, caps and scope', () => {
    test('a percentage coupon is capped, shared over the lines, carried to the order and counted once', async () => {
      const who = await customer({ types: ['TRADER'] });
      const c = await makeCoupon({ discountValue: 1000, maxDiscountPaise: 5000 });
      const q = await quoteWith(who, [c.code.toLowerCase()]);
      assert.equal(q.status, 200, JSON.stringify(q.json));
      assert.equal(q.json.data.subtotalPaise, 68500);
      assert.equal(q.json.data.discountPaise, 5000, '10% would be 6850; the cap is 5000');
      assert.equal(q.json.data.totalPaise, 63500);
      assert.equal(sumDiscount(q.json.data.lines), 5000);
      const placed = await place(who, q.json.data);
      assert.equal(placed.status, 201, JSON.stringify(placed.json));
      assert.equal(placed.json.data.totalPaise, 63500);
      assert.equal(placed.json.data.discountPaise, 5000);
      assert.deepEqual(placed.json.data.couponCodes, [c.code]);
      assert.equal(sumDiscount(placed.json.data.lines), 5000);
      assert.equal((await couponRow(c.id)).redeemedCount, 1);
      const rows = await ctx.db
        .collection('couponRedemptions')
        .find({ orderId: new ObjectId(placed.json.data.id) })
        .toArray();
      assert.equal(rows.length, 1);
      assert.equal(rows[0].status, 'HELD');
      assert.equal(rows[0].discountPaise, 5000);
      const again = await place(who, q.json.data);
      assert.equal(again.status, 409, 'the quote is used once');
      assert.equal((await couponRow(c.id)).redeemedCount, 1);
    });

    test('a fixed amount never takes more than the basket; a product-specific coupon touches only its products', async () => {
      const who = await customer({ types: ['TRADER'] });
      const fixed = await makeCoupon({ discountType: 'FIXED_AMOUNT', discountValue: 9_000_000, maxDiscountPaise: 9_000_000 });
      const q1 = await quoteWith(who, [fixed.code]);
      assert.equal(q1.json.data.discountPaise, 68500);
      assert.equal(q1.json.data.totalPaise, 0);
      const scoped = await makeCoupon({
        discountType: 'PRODUCT_SPECIFIC',
        discountValue: 1000,
        productIds: [chicken],
        maxDiscountPaise: 100000,
      });
      const q2 = await quoteWith(who, [scoped.code]);
      assert.equal(q2.status, 200, JSON.stringify(q2.json));
      assert.equal(q2.json.data.discountPaise, 6250);
      const byProduct = Object.fromEntries(q2.json.data.lines.map((l) => [l.productId, l.discountPaise]));
      assert.equal(byProduct[eggs], 0);
      assert.equal(byProduct[chicken], 6250);
      // None of the listed products in the basket: refused, with the reason.
      const onlyEggs = await call('POST', '/orders/quote', {
        token: who.token,
        body: { ...basket(who), lines: [{ productId: eggs, quantity: '10', unitCode: 'PCSO' }], couponCodes: [scoped.code] },
      });
      assert.equal(onlyEggs.status, 422);
      assert.deepEqual(reasons(onlyEggs), ['couponCodes[0]:NO_ELIGIBLE_LINES']);
    });

    test('unknown, draft, expired and not-yet-started codes are refused with a reason', async () => {
      const who = await customer({ types: ['TRADER'] });
      const draft = await call('POST', '/admin/coupons', {
        token: as('GENERAL_MANAGER'),
        body: {
          name: nameOk,
          code: `D${rand(5).toUpperCase()}`,
          discountType: 'PERCENTAGE',
          discountValue: 1000,
          targeting: { customerTypes: ['TRADER'] },
        },
      });
      const code = draft.json.data.code;
      assert.deepEqual(reasons(await quoteWith(who, ['NOSUCHCODE'])), ['couponCodes[0]:COUPON_NOT_FOUND']);
      assert.deepEqual(reasons(await quoteWith(who, [code])), ['couponCodes[0]:COUPON_NOT_FOUND'], 'a draft is not revealed');
      const ended = await makeCoupon();
      await ctx.db.collection('coupons').updateOne({ _id: new ObjectId(ended.id) }, { $set: { validUntil: new Date(Date.now() - 1000) } });
      assert.deepEqual(reasons(await quoteWith(who, [ended.code])), ['couponCodes[0]:EXPIRED']);
      const later = await makeCoupon();
      await ctx.db
        .collection('coupons')
        .updateOne({ _id: new ObjectId(later.id) }, { $set: { validFrom: new Date(Date.now() + 86400000) } });
      assert.deepEqual(reasons(await quoteWith(who, [later.code])), ['couponCodes[0]:NOT_STARTED']);
    });

    test('the per-customer cap and the total cap stop a code; a rejected or cancelled unpaid order gives its use back', async () => {
      const a = await customer({ types: ['TRADER'] });
      const b = await customer({ types: ['TRADER'] });
      const c = await makeCoupon({ usageLimit: 2, perCustomerLimit: 1 });
      const o1 = await place(a, (await quoteWith(a, [c.code])).json.data);
      assert.equal(o1.status, 201, JSON.stringify(o1.json));
      assert.deepEqual(reasons(await quoteWith(a, [c.code])), ['couponCodes[0]:PER_CUSTOMER_CAP_REACHED']);
      const o2 = await place(b, (await quoteWith(b, [c.code])).json.data);
      assert.equal(o2.status, 201);
      const third = await customer({ types: ['TRADER'] });
      assert.deepEqual(reasons(await quoteWith(third, [c.code])), ['couponCodes[0]:TOTAL_CAP_REACHED']);
      assert.equal((await couponRow(c.id)).redeemedCount, 2);
      // Customer cancels before payment: the use is given back to the coupon and to the customer.
      const cancel = await call('POST', `/orders/${o1.json.data.id}/cancel`, {
        token: a.token,
        body: { reason: 'changed my mind', expectedVersion: o1.json.data.version },
        headers: idem(),
      });
      assert.equal(cancel.status, 200, JSON.stringify(cancel.json));
      assert.equal((await couponRow(c.id)).redeemedCount, 1);
      const again = await quoteWith(a, [c.code]);
      assert.equal(again.status, 200, 'a released use can be used again');
      assert.equal((await ctx.db.collection('couponRedemptions').findOne({ orderId: new ObjectId(o1.json.data.id) })).status, 'RELEASED');
      // Management rejects an order waiting for approval: same.
      const rej = await call('POST', `/admin/orders/${o2.json.data.id}/reject`, {
        token: as('GENERAL_MANAGER'),
        body: { reason: 'cannot supply this', expectedVersion: o2.json.data.version },
        headers: idem(),
      });
      assert.equal(rej.status, 200, JSON.stringify(rej.json));
      assert.equal((await couponRow(c.id)).redeemedCount, 0);
      assert.equal(
        (await ctx.db.collection('couponUsage').findOne({ couponId: new ObjectId(c.id), customerUserId: new ObjectId(b.id) })).count,
        0,
      );
    });

    test('two orders racing for the last use: one is placed, the other is refused; the count never passes the cap', async () => {
      const a = await customer({ types: ['TRADER'] });
      const b = await customer({ types: ['TRADER'] });
      const c = await makeCoupon({ usageLimit: 1, perCustomerLimit: 1 });
      const qa = (await quoteWith(a, [c.code])).json.data;
      const qb = (await quoteWith(b, [c.code])).json.data;
      const [ra, rb] = await Promise.all([place(a, qa), place(b, qb)]);
      assert.deepEqual([ra.status, rb.status].sort(), [201, 409], JSON.stringify([ra.json, rb.json]));
      assert.equal((await couponRow(c.id)).redeemedCount, 1);
    });
  });

  describe('who may use a code, and stacking', () => {
    test('targeting is judged on the customer; a personal assignment makes a customer eligible', async () => {
      const a = await customer({ types: ['TRADER'] });
      const b = await customer({ types: ['TRADER'] });
      const c = await makeCoupon({ targeting: { customerIds: [a.id] } });
      assert.equal((await quoteWith(a, [c.code])).status, 200);
      assert.deepEqual(reasons(await quoteWith(b, [c.code])), ['couponCodes[0]:CUSTOMER_NOT_TARGETED']);
      const as1 = await call('POST', `/admin/coupons/${c.id}/assign`, {
        token: as('GENERAL_MANAGER'),
        body: { couponId: c.id, customerIds: [b.id] },
        headers: idem(),
      });
      assert.equal(as1.status, 200, JSON.stringify(as1.json));
      assert.equal((await quoteWith(b, [c.code])).status, 200);
      // A PIN the coupon is not aimed at.
      const pinOther = await geoPin('888009');
      const d = await makeCoupon({ targeting: { pinCodeIds: [String(pinOther)] } });
      assert.deepEqual(reasons(await quoteWith(a, [d.code])), ['couponCodes[0]:PIN_NOT_TARGETED']);
      // Customer type: this customer is a Trader, the coupon is for Restaurants.
      const e = await makeCoupon({ targeting: { customerTypes: ['RESTAURANT'] } });
      assert.deepEqual(reasons(await quoteWith(a, [e.code])), ['couponCodes[0]:CUSTOMER_TYPE_NOT_TARGETED']);
    });

    test('new-customers-only needs a customer with no live order', async () => {
      const fresh = await customer({ types: ['TRADER'] });
      const c = await makeCoupon({ targeting: { newUsersOnly: true } });
      const q = await quoteWith(fresh, [c.code]);
      assert.equal(q.status, 200, JSON.stringify(q.json));
      assert.equal((await place(fresh, q.json.data)).status, 201);
      assert.deepEqual(reasons(await quoteWith(fresh, [c.code])), ['couponCodes[0]:NEW_CUSTOMERS_ONLY']);
    });

    test('stackable coupons stack in the order sent; an exclusive coupon cannot be combined', async () => {
      const who = await customer({ types: ['TRADER'] });
      const fixed = await makeCoupon({ discountType: 'FIXED_AMOUNT', discountValue: 8000, maxDiscountPaise: 8000 });
      const pct = await makeCoupon({ discountValue: 1000, maxDiscountPaise: 100000 });
      const fp = await quoteWith(who, [fixed.code, pct.code]);
      assert.equal(fp.status, 200, JSON.stringify(fp.json));
      assert.equal(fp.json.data.discountPaise, 8000 + 6050, 'the percentage works on what the fixed amount left');
      const pf = await quoteWith(who, [pct.code, fixed.code]);
      assert.equal(pf.json.data.discountPaise, 6850 + 8000);
      const excl = await makeCoupon({ stackingPolicy: 'EXCLUSIVE' });
      assert.equal((await quoteWith(who, [excl.code])).status, 200, 'alone it is fine');
      const both = await quoteWith(who, [excl.code, pct.code]);
      assert.equal(both.status, 422);
      assert.deepEqual(reasons(both), ['couponCodes[0]:STACKING_CONFLICT']);
      const placed = await place(who, fp.json.data);
      assert.equal(placed.status, 201, JSON.stringify(placed.json));
      assert.equal(placed.json.data.discountPaise, 14050);
      assert.deepEqual(placed.json.data.couponCodes, [fixed.code, pct.code]);
    });

    test('a coupon that ends or runs out after the quote makes placing the order stale, and nothing is counted', async () => {
      const who = await customer({ types: ['TRADER'] });
      const c = await makeCoupon();
      const q = (await quoteWith(who, [c.code])).json.data;
      await ctx.db.collection('coupons').updateOne({ _id: new ObjectId(c.id) }, { $set: { validUntil: new Date(Date.now() - 1000) } });
      const r = await place(who, q);
      assert.equal(r.status, 409, JSON.stringify(r.json));
      assert.equal(r.json.code, 'QUOTE_STALE');
      assert.equal((await couponRow(c.id)).redeemedCount, 0);
    });
  });

  describe('bundle and free-item offers (D-0295)', () => {
    test('a bundle discounts an order only while every listed product is in it; it is described by the product names', async () => {
      const who = await customer({ types: ['TRADER'] });
      const c = await makeCoupon({ discountType: 'BUNDLE', productIds: [eggs, chicken], maxDiscountPaise: 100000 });
      const q = await quoteWith(who, [c.code]);
      assert.equal(q.status, 200, JSON.stringify(q.json));
      assert.equal(q.json.data.discountPaise, 6850);
      const only = await call('POST', '/orders/quote', {
        token: who.token,
        body: basket(who, { couponCodes: [c.code], lines: [{ productId: eggs, quantity: '10', unitCode: 'PCSO' }] }),
      });
      assert.equal(only.status, 422, JSON.stringify(only.json));
      assert.deepEqual(reasons(only), ['couponCodes[0]:ITEMS_MISSING']);
      const list = await call('GET', '/offers?limit=100', { token: who.token });
      assert.equal(
        list.json.items.find((o) => o.couponId === c.id).discountSummary,
        '10% off when you buy ORD-EGGS + ORD-CHICKEN together',
      );
      const placed = await place(who, q.json.data);
      assert.equal(placed.status, 201, JSON.stringify(placed.json));
      assert.equal(placed.json.data.discountPaise, 6850);
    });

    test('a free item is the price of those units, carried to the order and kept when the order is approved', async () => {
      const who = await customer({ types: ['TRADER'] });
      const c = await makeCoupon({
        discountType: 'FREE_ITEM',
        discountValue: undefined,
        productIds: [eggs],
        requiredProductIds: [chicken],
        freeQuantity: 4,
        maxDiscountPaise: 100000,
      });
      const q = await quoteWith(who, [c.code]);
      assert.equal(q.status, 200, JSON.stringify(q.json));
      assert.equal(q.json.data.discountPaise, 2400, 'four eggs at 600 paise');
      const placed = await place(who, q.json.data);
      assert.equal(placed.status, 201, JSON.stringify(placed.json));
      assert.equal(placed.json.data.discountPaise, 2400);
      const done = await approve(as('GENERAL_MANAGER'), placed.json.data);
      assert.equal(done.status, 200, JSON.stringify(done.json));
      assert.equal(done.json.data.discountPaise, 2400);
      const list = await call('GET', '/offers?limit=100', { token: who.token });
      assert.equal(list.json.items.find((o) => o.couponId === c.id).discountSummary, 'Buy ORD-CHICKEN, get 4 ORD-EGGS free');
    });

    test('publishing lists what a bundle or a free item still lacks', async () => {
      const token = as('GENERAL_MANAGER');
      const blocked = async (over) => {
        const made = await call('POST', '/admin/coupons', {
          token,
          body: {
            name: nameOk,
            code: `T${rand(5).toUpperCase()}`,
            targeting: { customerTypes: ['TRADER'] },
            ...live(),
            usageLimit: 1,
            perCustomerLimit: 1,
            maxDiscountPaise: 100,
            stackingPolicy: 'STACKABLE',
            ...over,
          },
        });
        assert.equal(made.status, 201, JSON.stringify(made.json));
        const pub = await call('POST', `/admin/coupons/${made.json.data.id}/publish`, {
          token,
          body: { publishNow: true },
          headers: hdr(made),
        });
        assert.equal(pub.status, 409, JSON.stringify(pub.json));
        return reasons(pub).sort();
      };
      assert.deepEqual(await blocked({ discountType: 'BUNDLE', discountValue: 1000, productIds: [eggs] }), [
        'productIds:BUNDLE_NEEDS_TWO_PRODUCTS',
      ]);
      assert.deepEqual(await blocked({ discountType: 'FREE_ITEM', productIds: [eggs], requiredProductIds: [eggs] }), [
        'freeQuantity:FREE_QUANTITY_REQUIRED',
        'requiredProductIds:SAME_AS_FREE_PRODUCT',
      ]);
    });
  });

  describe('cart, validation and the offer lists', () => {
    test('the cart shows the discount for codes that apply; an unusable code is refused when saved; codes that stop applying drop out', async () => {
      const who = await customer({ types: ['TRADER'] });
      const c = await makeCoupon();
      const put = await call('PUT', '/cart', { token: who.token, body: basket(who, { couponCodes: [c.code] }) });
      assert.equal(put.status, 200, JSON.stringify(put.json));
      assert.deepEqual(put.json.data.couponCodes, [c.code]);
      assert.equal(put.json.data.discountPaise, 5000);
      assert.equal(put.json.data.totalPaise, 63500);
      const bad = await call('PUT', '/cart', { token: who.token, body: basket(who, { couponCodes: ['NOSUCHCODE'] }) });
      assert.equal(bad.status, 422);
      assert.deepEqual(reasons(bad), ['couponCodes[0]:COUPON_NOT_FOUND']);
      await ctx.db.collection('coupons').updateOne({ _id: new ObjectId(c.id) }, { $set: { validUntil: new Date(Date.now() - 1000) } });
      const get = await call('GET', '/cart', { token: who.token });
      assert.equal(get.status, 200);
      assert.deepEqual(get.json.data.couponCodes, []);
      assert.equal(get.json.data.discountPaise, 0);
      assert.equal(get.json.data.totalPaise, 68500);
    });

    test('code validation answers the cart with exactly those codes, changes nothing, and names every refused code', async () => {
      const who = await customer({ types: ['TRADER'] });
      const v = (token, body) => call('POST', '/cart/coupons/validate', { token, body });
      const c = await makeCoupon();
      const body = (codes) => ({ codes, addressId: who.addressId, customerType: 'TRADER' });
      assert.equal((await v(who.token, body([c.code]))).status, 404, 'no cart yet');
      assert.equal((await call('PUT', '/cart', { token: who.token, body: basket(who) })).status, 200);
      const ok = await v(who.token, body([c.code]));
      assert.equal(ok.status, 200, JSON.stringify(ok.json));
      assert.equal(ok.json.data.discountPaise, 5000);
      assert.deepEqual(ok.json.data.couponCodes, [c.code]);
      const saved = await call('GET', '/cart', { token: who.token });
      assert.deepEqual(saved.json.data.couponCodes, [], 'validation does not save the codes');
      const refused = await v(who.token, body([c.code, 'NOSUCHCODE']));
      assert.equal(refused.status, 422);
      assert.deepEqual(reasons(refused), ['codes[1]:COUPON_NOT_FOUND']);
      assert.equal((await v(who.token, body([]))).status, 422);
      assert.equal((await v(who.token, { ...body([c.code]), extra: 1 })).status, 422);
      assert.equal((await v(as('SUPER_ADMIN'), body([c.code]))).status, 403);
      assert.equal((await call('POST', '/cart/coupons/validate', { body: body([c.code]) })).status, 401);
    });

    test('offer lists: general and personal offers with the code and eligibility; nobody else’s personal offer is shown', async () => {
      const a = await customer({ types: ['TRADER'] });
      const b = await customer({ types: ['TRADER'] });
      const general = await makeCoupon({ targeting: { customerTypes: ['TRADER'] } });
      const personal = await makeCoupon({ targeting: { customerIds: [a.id] } });
      const forRestaurants = await makeCoupon({ targeting: { customerTypes: ['RESTAURANT'] } });
      const ids = async (who, path = '/offers') => {
        const r = await call('GET', `${path}?limit=100`, { token: who.token });
        assert.equal(r.status, 200, JSON.stringify(r.json));
        return r.json.items;
      };
      const listA = await ids(a);
      const find = (list, c) => list.find((o) => o.couponId === c.id);
      assert.equal(find(listA, general).code, general.code);
      assert.equal(find(listA, general).eligibility.eligible, true);
      assert.equal(find(listA, general).discountSummary, '10% off');
      assert.equal(find(listA, personal).eligibility.eligible, true);
      assert.equal(find(listA, forRestaurants), undefined, 'aimed at another type: not shown');
      const listB = await ids(b);
      assert.ok(find(listB, general));
      assert.equal(find(listB, personal), undefined, 'a personal offer is not shown to anyone else');
      // Assigned offers.
      assert.equal(find(await ids(a, '/customers/me/offers'), general), undefined);
      const asg = await call('POST', `/admin/coupons/${general.id}/assign`, {
        token: as('GENERAL_MANAGER'),
        body: { couponId: general.id, customerIds: [a.id] },
        headers: idem(),
      });
      assert.equal(asg.status, 200, JSON.stringify(asg.json));
      const mineA = await ids(a, '/customers/me/offers');
      assert.equal(find(mineA, general).assignedToMe, true);
      assert.equal(find(await ids(b, '/customers/me/offers'), general), undefined);
      // Hindi on request.
      const hi = await call('GET', '/offers?limit=100', { token: a.token, headers: { 'Accept-Language': 'hi' } });
      assert.equal(hi.json.items.find((o) => o.couponId === general.id).title, nameOk.hi);
      // A used-up coupon is still listed, with the reason.
      await ctx.db.collection('coupons').updateOne({ _id: new ObjectId(general.id) }, { $set: { redeemedCount: 10 } });
      assert.deepEqual(find(await ids(a), general).eligibility, { eligible: false, reasons: ['TOTAL_CAP_REACHED'] });
      // Paging.
      const page1 = await call('GET', '/offers?limit=1', { token: a.token });
      assert.equal(page1.json.items.length, 1);
      assert.ok(page1.json.nextCursor, JSON.stringify(page1.json));
      assert.equal((await call('GET', '/offers', { token: as('SUPER_ADMIN') })).status, 403);
      assert.equal((await call('GET', '/offers')).status, 401);
    });
  });

  describe('a price change on an order that holds a coupon', () => {
    test('approval at a changed price re-applies the coupon to the new prices; accepting settles the recorded amount', async () => {
      const who = await customer({ types: ['TRADER'] });
      const c = await makeCoupon({ discountValue: 1000, maxDiscountPaise: 100000 });
      const placed = await place(who, (await quoteWith(who, [c.code])).json.data);
      assert.equal(placed.status, 201, JSON.stringify(placed.json));
      assert.equal(placed.json.data.discountPaise, 6850);
      await rules().updateOne({ _id: new ObjectId(eggsRule) }, { $set: { unitPricePaise: 700 } });
      try {
        const ap = await approve(as('GENERAL_MANAGER'), placed.json.data);
        assert.equal(ap.status, 200, JSON.stringify(ap.json));
        assert.equal(ap.json.data.status, 'CONFIRMED');
        const pp = ap.json.data.pendingPrice;
        assert.equal(pp.previousTotalPaise, 68500 - 6850);
        assert.equal(pp.totalPaise, 69500 - 6950, '10% of the new 69500');
        assert.equal(sumDiscount(pp.lines), 6950);
        const ok = await call('POST', `/orders/${placed.json.data.id}/price-acceptance`, {
          token: who.token,
          body: { quoteId: pp.quoteId, quoteHash: pp.quoteHash, accepted: true },
          headers: idem(),
        });
        assert.equal(ok.status, 200, JSON.stringify(ok.json));
        assert.equal(ok.json.data.totalPaise, 62550);
        assert.equal(ok.json.data.discountPaise, 6950);
        const row = await ctx.db.collection('couponRedemptions').findOne({ orderId: new ObjectId(placed.json.data.id) });
        assert.equal(row.discountPaise, 6950);
        assert.equal((await couponRow(c.id)).redeemedCount, 1, 'still one use');
      } finally {
        await rules().updateOne({ _id: new ObjectId(eggsRule) }, { $set: { unitPricePaise: 600 } });
      }
    });
  });
  describe('editing an unpaid order with a coupon', () => {
    test('the use is given back and taken again, even when the per-customer limit is one; a coupon that no longer applies refuses the edit', async () => {
      const who = await customer({ types: ['TRADER'] });
      const c = await makeCoupon({ discountValue: 1000, maxDiscountPaise: 5000, perCustomerLimit: 1, usageLimit: 3 });
      const q = await quoteWith(who, [c.code]);
      const placed = await place(who, q.json.data);
      assert.equal(placed.status, 201, JSON.stringify(placed.json));
      const o = placed.json.data;
      const bigger = {
        ...basket(who, { couponCodes: [c.code] }),
        lines: [{ productId: eggs, quantity: '20', unitCode: 'PCSO' }],
        expectedVersion: o.version,
      };
      const r = await call('PATCH', `/orders/${o.id}`, { token: who.token, body: bigger, headers: idem() });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.data.discountPaise, 1200, '10% of 12000');
      assert.equal((await couponRow(c.id)).redeemedCount, 1, 'one use held, not two');
      const rows = await ctx.db
        .collection('couponRedemptions')
        .find({ orderId: new ObjectId(o.id) })
        .toArray();
      assert.deepEqual(
        rows.map((x) => [x.status, x.discountPaise]),
        [['HELD', 1200]],
      );
      const without = { ...basket(who), lines: bigger.lines, expectedVersion: r.json.data.version };
      const dropped = await call('PATCH', `/orders/${o.id}`, { token: who.token, body: without, headers: idem() });
      assert.equal(dropped.status, 200, JSON.stringify(dropped.json));
      assert.equal((await couponRow(c.id)).redeemedCount, 0, 'the use was given back');
      const back = await call('PATCH', `/orders/${o.id}`, {
        token: who.token,
        body: { ...bigger, expectedVersion: dropped.json.data.version },
        headers: idem(),
      });
      assert.equal(back.status, 200, JSON.stringify(back.json));
      assert.equal((await couponRow(c.id)).redeemedCount, 1);
      const bad = await call('PATCH', `/orders/${o.id}`, {
        token: who.token,
        body: { ...bigger, couponCodes: ['NOSUCHCODE'], expectedVersion: back.json.data.version },
        headers: idem(),
      });
      assert.equal(bad.status, 422);
      assert.equal((await couponRow(c.id)).redeemedCount, 1, 'a refused edit changes nothing');
    });
  });
});
