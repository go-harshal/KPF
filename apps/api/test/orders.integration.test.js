// Catalogue units, pricing classes and categories (D-0111) over real HTTP against the composed app and a real MongoDB replica set.
// Locally these SKIP when MONGODB_URI is unset. In CI (KPF_REQUIRE_DB=1) a missing database fails instead of skipping.
import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId, Long } from 'mongodb';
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

describe('cart and orders on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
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
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-orders' });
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
  let noPrice;
  let eggsRule;
  let cust;
  let other;
  const rules = () => ctx.db.collection('priceRules');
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
    noPrice = await mk('ORD-NOPRICE', 'PCSO');
    const prod = await ctx.db.collection('products').findOne({ _id: new ObjectId(chicken) });
    chickenVariant = String(prod.variants[0]._id);
    eggsRule = await newRule({ productId: eggs, unitCode: 'PCSO', unitPricePaise: 600 });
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
  const newOrder = async (who = cust) => {
    const r = await place(who, await getQuote(who));
    assert.equal(r.status, 201, JSON.stringify(r.json));
    return r.json.data;
  };
  const approve = (token, o, body = {}, headers = idem()) =>
    call('POST', `/admin/orders/${o.id}/approve`, { token, body: { expectedVersion: o.version, ...body }, headers });

  describe('cart', () => {
    test('there is no cart until one is saved; saving prices every line fresh, with availability', async () => {
      assert.equal((await call('GET', '/cart', { token: cust.token })).status, 404);
      const r = await call('PUT', '/cart', { token: cust.token, body: basket() });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.data.lines.length, 2);
      assert.equal(r.json.data.lines[0].unitPricePaise, 600);
      assert.equal(r.json.data.lines[0].lineTotalPaise, 6000);
      assert.equal(r.json.data.lines[1].lineTotalPaise, 62500);
      assert.equal(r.json.data.totalPaise, 68500);
      assert.equal(r.json.data.gstIncludedPaise, 286 + 2976);
      assert.equal(r.json.data.lines[0].availability, 'UNAVAILABLE', 'no stock has been entered');
      assert.deepEqual(r.json.data.lines[1].variantName, bi('Whole'), 'a line with an option says which one');
      assert.equal('variantName' in r.json.data.lines[0], false, 'a line with no option has no option name');
      const got = await call('GET', '/cart', { token: cust.token });
      assert.equal(got.json.data.totalPaise, 68500);
      assert.equal(got.json.data.id, r.json.data.id);
    });

    test('the catalogue says Available or Unavailable per product, from stock on hand, and never a quantity', async () => {
      const labels = async () => {
        const r = await call('GET', '/catalogue/products', { token: cust.token });
        assert.equal(r.status, 200, JSON.stringify(r.json));
        return Object.fromEntries(r.json.items.map((p) => [p.id, p.availability]));
      };
      const balances = ctx.db.collection('inventoryBalances');
      const row = (productId, variantId, unitCode, micro) => ({
        locationCode: 'CENTRAL',
        productId: new ObjectId(productId),
        variantId: variantId ? new ObjectId(variantId) : null,
        unitCode,
        onHandMicro: Long.fromNumber(micro),
        version: 1,
        updatedAt: new Date(),
      });
      assert.deepEqual(await labels(), { [eggs]: 'UNAVAILABLE', [chicken]: 'UNAVAILABLE', [noPrice]: 'UNAVAILABLE' });
      // Stock of an option that is not the product's own, and a balance of exactly zero.
      await balances.insertMany([row(chicken, chickenVariant, 'KGO', 1), row(eggs, null, 'PCSO', 0)]);
      try {
        assert.deepEqual(await labels(), { [eggs]: 'UNAVAILABLE', [chicken]: 'AVAILABLE', [noPrice]: 'UNAVAILABLE' });
        const one = await call('GET', `/catalogue/products/${chicken}`, { token: cust.token });
        assert.equal(one.json.data.availability, 'AVAILABLE');
        assert.equal(JSON.stringify(one.json).includes('onHand'), false);
      } finally {
        await balances.deleteMany({ productId: { $in: [new ObjectId(chicken), new ObjectId(eggs)] } });
      }
    });

    test('refused: an item not served, the wrong unit, a missing variant, too many decimals, coupons, duplicates, another address', async () => {
      const put = (over) => call('PUT', '/cart', { token: cust.token, body: basket(cust, over) });
      const L = (l) => ({ lines: [l] });
      assert.equal((await put(L({ productId: new ObjectId().toString(), quantity: '1', unitCode: 'PCSO' }))).status, 422);
      assert.equal((await put(L({ productId: eggs, quantity: '1', unitCode: 'KGO' }))).status, 422);
      assert.equal((await put(L({ productId: chicken, quantity: '1', unitCode: 'KGO' }))).status, 422);
      assert.equal((await put(L({ productId: eggs, quantity: '1.5', unitCode: 'PCSO' }))).status, 422);
      assert.equal((await put(L({ productId: eggs, quantity: '0', unitCode: 'PCSO' }))).status, 422);
      assert.equal((await put({ couponCodes: ['SAVE10'] })).status, 422);
      const dup = { productId: eggs, quantity: '1', unitCode: 'PCSO' };
      assert.equal((await put({ lines: [dup, dup] })).status, 422);
      assert.equal((await put({ addressId: other.addressId })).status, 422, 'not their address');
      assert.equal((await put({ selectedCustomerType: 'RESTAURANT' })).status, 422, 'not an approved type');
      const noRule = await put(L({ productId: noPrice, quantity: '1', unitCode: 'PCSO' }));
      assert.equal(noRule.status, 200, 'a line without a price may be kept in the cart');
      assert.equal(noRule.json.data.lines[0].unitPricePaise, undefined);
      assert.equal(noRule.json.data.totalPaise, 0);
    });

    test('expectedVersion guards the cart; staff cannot use the customer cart; anonymous is refused; an empty cart is allowed', async () => {
      const now = await call('GET', '/cart', { token: cust.token });
      const v = now.json.data.priceVersion;
      assert.equal((await call('PUT', '/cart', { token: cust.token, body: basket(cust, { expectedVersion: v + 5 }) })).status, 412);
      assert.equal((await call('PUT', '/cart', { token: cust.token, body: basket(cust, { expectedVersion: v }) })).status, 200);
      assert.equal((await call('GET', '/cart', { token: as('SUPER_ADMIN') })).status, 403);
      assert.equal((await call('GET', '/cart')).status, 401);
      const empty = await call('PUT', '/cart', { token: cust.token, body: basket(cust, { lines: [] }) });
      assert.equal(empty.status, 200);
      assert.deepEqual(empty.json.data.lines, []);
      assert.equal(empty.json.data.totalPaise, 0);
    });
  });

  describe('quote', () => {
    test('a quote prices every line, adds up in paise and carries a hash and an expiry 15 minutes ahead', async () => {
      const qte = await getQuote();
      assert.equal(qte.totalPaise, 68500);
      assert.equal(qte.subtotalPaise, 68500);
      assert.equal(qte.discountPaise, 0);
      assert.equal(qte.gstIncludedPaise, 3262);
      assert.equal(qte.lines[1].quantity, '2.5');
      assert.deepEqual(qte.lines[1].variantName, bi('Whole'));
      assert.equal('variantName' in qte.lines[0], false);
      assert.equal(qte.lines[0].gstRateBps, 500);
      assert.match(qte.quoteHash, /^[0-9a-f]{64}$/);
      const mins = (new Date(qte.expiresAt) - Date.now()) / 60000;
      assert.ok(mins > 14 && mins <= 15.1, String(mins));
      assert.equal(qte.priceChanged, false);
    });

    test('refused: an item with no price (409), an item not served (422), coupons, a billing address, no lines, staff, anonymous', async () => {
      const post = (body, token = cust.token) => call('POST', '/orders/quote', { token, body });
      assert.equal((await post(basket(cust, { lines: [{ productId: noPrice, quantity: '1', unitCode: 'PCSO' }] }))).status, 409);
      assert.equal(
        (await post(basket(cust, { lines: [{ productId: new ObjectId().toString(), quantity: '1', unitCode: 'PCSO' }] }))).status,
        422,
      );
      assert.equal((await post(basket(cust, { couponCodes: ['X'] }))).status, 422);
      assert.equal((await post(basket(cust, { billingAddress: {} }))).status, 422);
      assert.equal((await post(basket(cust, { lines: [] }))).status, 422);
      assert.equal((await post(basket(cust), as('SUPER_ADMIN'))).status, 403);
      assert.equal((await call('POST', '/orders/quote', { body: basket(cust) })).status, 401);
    });
  });

  describe('placing an order', () => {
    test('a quote becomes an order waiting for approval; the cart is emptied; no stock is touched; a retry returns the same order', async () => {
      await call('PUT', '/cart', { token: cust.token, body: basket() });
      const qte = await getQuote(cust, { gstin: '27AAPFU0939F1ZV' });
      const h = idem();
      const r = await place(cust, qte, h);
      assert.equal(r.status, 201, JSON.stringify(r.json));
      const o = r.json.data;
      assert.equal(o.buyerGstin, '27AAPFU0939F1ZV', 'the GSTIN given with the quote is kept on the order');
      assert.equal(o.status, 'PENDING_APPROVAL');
      assert.match(o.orderNumber, /^KPF-ORD-\d{8}$/);
      assert.equal(o.totalPaise, 68500);
      assert.equal(o.pinCode, pinAcode);
      assert.equal(o.customerId, cust.id);
      assert.deepEqual(o.lines[1].variantName, bi('Whole'), 'the order keeps the option name with the line');
      assert.equal('variantName' in o.lines[0], false);
      assert.ok(etag(r));
      const again = await place(cust, qte, h);
      assert.equal(again.status, 201);
      assert.equal(again.json.data.id, o.id, 'same key, same order');
      assert.equal(await ordersCol().countDocuments({ customerUserId: new ObjectId(cust.id) }), 1);
      assert.deepEqual((await call('GET', '/cart', { token: cust.token })).json.data.lines, []);
      assert.equal(
        await ctx.db.collection('inventoryMovements').countDocuments({ movementType: 'SALE_ISSUE' }),
        0,
        'placing never moves stock',
      );
      assert.equal((await ctx.db.collection('auditEvents').find({ action: 'ORDER_PLACED', targetId: o.id }).toArray()).length, 1);
      const stored = await ordersCol().findOne({ _id: new ObjectId(o.id) });
      assert.deepEqual(
        stored.statusHistory.map((s) => s.status),
        ['PLACED', 'PENDING_APPROVAL'],
      );
    });

    test('the buyer GSTIN is optional: a quote without one has none, a wrong shape is refused (D-0192)', async () => {
      const none = await getQuote();
      const doc = await ctx.db.collection('orderQuotes').findOne({ hash: none.quoteHash, customerUserId: new ObjectId(cust.id) });
      assert.ok(doc, 'the quote is stored');
      assert.equal(doc.buyerGstin, null);
      for (const gstin of ['SHORT', '27AAPFU0939F1Z!', 12345678901234, ' ']) {
        const r = await call('POST', '/orders/quote', { token: cust.token, body: basket(cust, { gstin }) });
        assert.equal(r.status, 422, JSON.stringify(r.json));
      }
    });

    test('P1-791 a billing address is optional: it is tidied, kept on the order, and a wrong one is refused (D-0347)', async () => {
      const address = { addressLine1: '  5  Market Road ', city: 'Indore', state: 'Madhya Pradesh', pinCode: '452001' };
      await call('PUT', '/cart', { token: cust.token, body: basket() });
      const placed = await place(cust, await getQuote(cust, { billingAddress: address }));
      assert.equal(placed.status, 201, JSON.stringify(placed.json));
      const kept = { addressLine1: '5 Market Road', city: 'Indore', state: 'Madhya Pradesh', pinCode: '452001' };
      assert.deepEqual(placed.json.data.billingAddress, kept);
      for (const billingAddress of [
        {},
        { ...address, addressLine1: 'ab' },
        { ...address, city: '   ' },
        { ...address, pinCode: '052001' },
        { ...address, state: '<b>MP</b>' },
        { ...address, extra: 'x' },
      ]) {
        const r = await call('POST', '/orders/quote', { token: cust.token, body: basket(cust, { billingAddress }) });
        assert.equal(r.status, 422, JSON.stringify(billingAddress));
      }
    });

    test('a quote can be used once, only by its owner, with its own hash, before it expires, at the prices it showed', async () => {
      const qte = await getQuote();
      assert.equal((await place(other, qte)).status, 404, 'somebody else’s quote is not found');
      assert.equal((await place(cust, { ...qte, quoteHash: 'f'.repeat(64) })).status, 409);
      assert.equal((await place(cust, qte, idem(), { acceptedTermsVersion: '' })).status, 422);
      assert.equal((await place(cust, qte, {})).status, 400, 'the Idempotency-Key is required');
      assert.equal((await place(cust, qte)).status, 201);
      const second = await place(cust, qte);
      assert.equal(second.status, 409, 'a used quote cannot place a second order');
      const old = await getQuote();
      await ctx.db
        .collection('orderQuotes')
        .updateOne({ _id: new ObjectId(old.quoteId) }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
      assert.equal((await place(cust, old)).status, 409, 'expired');
      const moved = await getQuote();
      await rules().updateOne({ _id: new ObjectId(eggsRule) }, { $set: { unitPricePaise: 650 } });
      const stale = await place(cust, moved);
      assert.equal(stale.status, 409, JSON.stringify(stale.json));
      await rules().updateOne({ _id: new ObjectId(eggsRule) }, { $set: { unitPricePaise: 600 } });
      assert.equal((await place(cust, moved)).status, 201, 'at the shown prices it places');
    });
  });

  describe('reading orders', () => {
    test('a customer lists and reads only their own orders; staff read all; Marketing sees none outside its scope', async () => {
      const mine = await call('GET', '/orders', { token: cust.token });
      assert.equal(mine.status, 200);
      assert.ok(mine.json.items.length >= 3);
      assert.ok(mine.json.items.every((o) => o.customerId === cust.id));
      assert.deepEqual((await call('GET', '/orders', { token: other.token })).json.items, []);
      const id = mine.json.items[0].id;
      assert.equal((await call('GET', `/orders/${id}`, { token: cust.token })).status, 200);
      assert.ok(
        mine.json.items.every((o) => o.customerName === undefined),
        'the customer list does not carry the staff name fields',
      );
      const staffView = await call('GET', '/admin/orders', { token: as('GENERAL_MANAGER') });
      const staffRow = staffView.json.items.find((o) => o.customerId === cust.id);
      assert.deepEqual([staffRow.customerName, staffRow.customerBusinessName], ['Cust', 'Biz']);
      const staffOne = await call('GET', `/admin/orders/${id}`, { token: as('GENERAL_MANAGER') });
      assert.deepEqual([staffOne.json.data.customerName, staffOne.json.data.customerBusinessName], ['Cust', 'Biz']);
      assert.equal((await call('GET', `/orders/${id}`, { token: other.token })).status, 404);
      assert.equal((await call('GET', `/orders/${'f'.repeat(24)}`, { token: cust.token })).status, 404);
      assert.equal((await call('GET', '/orders?status=NOPE', { token: cust.token })).status, 422);
      for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER']) {
        const all = await call('GET', '/admin/orders', { token: as(role) });
        assert.equal(all.status, 200, role);
        assert.ok(all.json.items.length >= 3);
        assert.equal((await call('GET', `/admin/orders/${id}`, { token: as(role) })).status, 200, role);
      }
      const marketing = await call('GET', '/admin/orders', { token: as('MARKETING') });
      assert.equal(marketing.status, 200);
      assert.deepEqual(marketing.json.items, [], 'no assigned PIN and no onboarded customer');
      // The engine answers 403 for a record outside the Marketing scope, and a missing order is judged as one nobody is in scope for.
      assert.equal((await call('GET', `/admin/orders/${id}`, { token: as('MARKETING') })).status, 403);
      assert.equal((await call('GET', `/admin/orders/${'f'.repeat(24)}`, { token: as('MARKETING') })).status, 403);
      assert.equal((await call('GET', `/admin/orders/${'f'.repeat(24)}`, { token: as('SUPER_ADMIN') })).status, 404);
      assert.equal((await call('GET', '/admin/orders', { token: cust.token })).status, 403);
      assert.equal((await call('GET', '/admin/orders')).status, 401);
    });

    test('staff filters and pages work and bad parameters are refused', async () => {
      const t = as('ASSISTANT_MANAGER');
      const byCustomer = await call('GET', `/admin/orders?customerId=${cust.id}&status=PENDING_APPROVAL&limit=1`, { token: t });
      assert.equal(byCustomer.json.items.length, 1);
      assert.ok(byCustomer.json.nextCursor);
      const next = await call('GET', `/admin/orders?customerId=${cust.id}&limit=50&cursor=${byCustomer.json.nextCursor}`, { token: t });
      const number = byCustomer.json.items[0].orderNumber;
      for (const q of [number, number.slice(-5).toLowerCase()]) {
        const found = await call('GET', `/admin/orders?q=${encodeURIComponent(q)}&limit=100`, { token: t });
        assert.ok(
          found.json.items.some((o) => o.orderNumber === number),
          q,
        );
      }
      assert.equal((await call('GET', '/admin/orders?q=.*', { token: t })).json.items.length, 0, 'a pattern is only text');
      assert.equal((await call('GET', '/admin/orders?q=a', { token: t })).status, 422);
      assert.ok(!next.json.items.some((o) => o.id === byCustomer.json.items[0].id), 'no order on two pages');
      assert.equal((await call('GET', `/admin/orders?pinCodeId=${pinA}`, { token: t })).json.items.length >= 3, true);
      assert.equal((await call('GET', `/admin/orders?pinCodeId=${new ObjectId()}`, { token: t })).json.items.length, 0);
      const future = new Date(Date.now() + 86400000).toISOString();
      assert.equal((await call('GET', `/admin/orders?from=${encodeURIComponent(future)}`, { token: t })).json.items.length, 0);
      for (const bad of ['status=NOPE', 'customerId=x', 'pinCodeId=x', 'from=yesterday', 'limit=0'])
        assert.ok([400, 422].includes((await call('GET', `/admin/orders?${bad}`, { token: t })).status), bad);
    });
  });

  describe('management decisions', () => {
    test('approval at unchanged prices makes the order wait for payment; only Super Admin and General Manager approve', async () => {
      const o = await newOrder();
      for (const role of ['ASSISTANT_MANAGER', 'MARKETING']) assert.equal((await approve(as(role), o)).status, 403, role);
      assert.equal((await approve(cust.token, o)).status, 403, 'a customer cannot approve');
      assert.equal((await approve(as('SUPER_ADMIN'), { ...o, version: 9 })).status, 412);
      const h = idem();
      const ok = await approve(as('SUPER_ADMIN'), o, { notes: 'Looks fine' }, h);
      assert.equal(ok.status, 200, JSON.stringify(ok.json));
      assert.equal(ok.json.data.status, 'PAYMENT_PENDING');
      assert.equal(ok.json.data.approvedBy.id, staff.SUPER_ADMIN.id);
      assert.equal(ok.json.data.pendingPrice, undefined);
      const replay = await approve(as('SUPER_ADMIN'), o, { notes: 'Looks fine' }, h);
      assert.equal(replay.status, 200);
      assert.equal(replay.json.data.version, ok.json.data.version);
      assert.equal((await approve(as('GENERAL_MANAGER'), { ...o, version: ok.json.data.version })).status, 409, 'already decided');
      const stored = await ordersCol().findOne({ _id: new ObjectId(o.id) });
      assert.deepEqual(
        stored.statusHistory.map((s) => s.status),
        ['PLACED', 'PENDING_APPROVAL', 'CONFIRMED', 'PAYMENT_PENDING'],
      );
      assert.equal(
        await ctx.db.collection('inventoryMovements').countDocuments({ movementType: 'SALE_ISSUE' }),
        0,
        'approval never moves stock',
      );
      assert.equal((await ctx.db.collection('auditEvents').find({ action: 'ORDER_APPROVED', targetId: o.id }).toArray()).length, 1);
      const gm = await newOrder();
      assert.equal((await approve(as('GENERAL_MANAGER'), gm)).status, 200);
    });

    test('a changed price at approval leaves the order CONFIRMED until the customer accepts the new total', async () => {
      const o = await newOrder();
      await rules().updateOne({ _id: new ObjectId(eggsRule) }, { $set: { unitPricePaise: 700 } });
      try {
        const r = await approve(as('GENERAL_MANAGER'), o);
        assert.equal(r.status, 200, JSON.stringify(r.json));
        assert.equal(r.json.data.status, 'CONFIRMED');
        const pp = r.json.data.pendingPrice;
        assert.equal(pp.previousTotalPaise, 68500);
        assert.equal(pp.totalPaise, 69500);
        assert.equal(r.json.data.totalPaise, 68500, 'the order keeps its old lines until acceptance');
        const mine = await call('GET', `/orders/${o.id}`, { token: cust.token });
        assert.equal(mine.json.data.pendingPrice.quoteId, pp.quoteId);
        const accept = (body, token = cust.token) => call('POST', `/orders/${o.id}/price-acceptance`, { token, body, headers: idem() });
        assert.equal((await accept({ quoteId: pp.quoteId, quoteHash: 'f'.repeat(64), accepted: true })).status, 409);
        assert.equal((await accept({ quoteId: pp.quoteId, quoteHash: pp.quoteHash, accepted: true }, other.token)).status, 404);
        assert.equal((await accept({ quoteId: pp.quoteId, quoteHash: pp.quoteHash, accepted: false })).status, 422);
        const ok = await accept({ quoteId: pp.quoteId, quoteHash: pp.quoteHash, accepted: true });
        assert.equal(ok.status, 200, JSON.stringify(ok.json));
        assert.equal(ok.json.data.status, 'PAYMENT_PENDING');
        assert.equal(ok.json.data.totalPaise, 69500);
        assert.equal(ok.json.data.lines[0].unitPricePaise, 700);
        assert.equal(ok.json.data.pendingPrice, undefined);
        assert.equal(
          (await accept({ quoteId: pp.quoteId, quoteHash: pp.quoteHash, accepted: true })).status,
          409,
          'nothing left to accept',
        );
      } finally {
        await rules().updateOne({ _id: new ObjectId(eggsRule) }, { $set: { unitPricePaise: 600 } });
      }
    });

    test('an order whose item lost its price cannot be approved; it can be rejected with a reason the customer sees', async () => {
      const o = await newOrder();
      await rules().updateOne({ _id: new ObjectId(eggsRule) }, { $set: { state: 'CANCELLED' } });
      try {
        assert.equal((await approve(as('SUPER_ADMIN'), o)).status, 409);
      } finally {
        await rules().updateOne({ _id: new ObjectId(eggsRule) }, { $set: { state: 'PUBLISHED' } });
      }
      const rej = (token, body, headers = idem()) => call('POST', `/admin/orders/${o.id}/reject`, { token, body, headers });
      assert.equal((await rej(as('SUPER_ADMIN'), { reason: 'no', expectedVersion: o.version })).status, 422);
      assert.equal((await rej(as('ASSISTANT_MANAGER'), { reason: 'Not possible', expectedVersion: o.version })).status, 403);
      assert.equal((await rej(as('SUPER_ADMIN'), { reason: 'Item not available', expectedVersion: 9 })).status, 412);
      const ok = await rej(as('GENERAL_MANAGER'), { reason: 'Item not available', expectedVersion: o.version });
      assert.equal(ok.status, 200, JSON.stringify(ok.json));
      assert.equal(ok.json.data.status, 'REJECTED');
      assert.equal(ok.json.data.statusReason, 'Item not available');
      assert.equal((await call('GET', `/orders/${o.id}`, { token: cust.token })).json.data.statusReason, 'Item not available');
      assert.equal((await rej(as('SUPER_ADMIN'), { reason: 'Again please', expectedVersion: ok.json.data.version })).status, 409);
      assert.equal((await approve(as('SUPER_ADMIN'), ok.json.data)).status, 409);
    });
  });

  describe('the collection date the farm sets (PRD 3.2, D-0323)', () => {
    const day = (offset) => new Date(Date.now() + 330 * 60_000 + offset * 86_400_000).toISOString().slice(0, 10);
    const setDate = (token, o, date, headers = idem()) =>
      call('PUT', `/admin/orders/${o.id}/collection-date`, { token, body: { expectedVersion: o.version, date }, headers });

    test('set and removed by Super Admin or General Manager on an approved order; bad and closed days are refused', async () => {
      const who = await customer({ types: ['TRADER'] });
      const placed = await newOrder(who);
      const early = await setDate(as('SUPER_ADMIN'), placed, day(2));
      assert.equal(early.status, 409);
      assert.equal(early.json.code, 'ORDER_NOT_SCHEDULABLE');
      const o = (await approve(as('SUPER_ADMIN'), placed)).json.data;
      for (const role of ['ASSISTANT_MANAGER', 'MARKETING']) assert.equal((await setDate(as(role), o, day(2))).status, 403, role);
      assert.equal((await setDate(who.token, o, day(2))).status, 403, 'a customer cannot set it');
      await ctx.db
        .collection('settings')
        .insertOne({ key: 'FARM_CLOSURES', value: { dates: [day(3)] }, version: 1, createdAt: new Date(), updatedAt: new Date() });
      for (const [bad, reason] of [
        [day(-1), 'DATE_IN_PAST'],
        [day(400), 'DATE_TOO_FAR'],
        [day(3), 'DATE_CLOSED'],
      ]) {
        const r = await setDate(as('SUPER_ADMIN'), o, bad);
        assert.equal(r.status, 422, `${bad} ${JSON.stringify(r.json)}`);
        assert.equal(r.json.meta.errors[0].message, reason, bad);
      }
      await ctx.db.collection('settings').deleteOne({ key: 'FARM_CLOSURES' });
      assert.equal((await setDate(as('SUPER_ADMIN'), o, '2027-02-30')).status, 422, 'not a real day');
      assert.equal((await setDate(as('SUPER_ADMIN'), { ...o, version: 9 }, day(2))).status, 412);
      const h = idem();
      const set = await setDate(as('GENERAL_MANAGER'), o, day(2), h);
      assert.equal(set.status, 200, JSON.stringify(set.json));
      assert.equal(set.json.data.collectionDate, day(2));
      assert.equal(set.json.data.status, 'PAYMENT_PENDING', 'the status does not change');
      assert.equal((await setDate(as('GENERAL_MANAGER'), o, day(2), h)).json.data.version, set.json.data.version, 'a retry');
      assert.equal((await setDate(as('SUPER_ADMIN'), set.json.data, day(2))).json.code, 'NOTHING_TO_CHANGE');
      assert.equal((await call('GET', `/orders/${o.id}`, { token: who.token })).json.data.collectionDate, day(2));
      const gone = await setDate(as('SUPER_ADMIN'), set.json.data, null);
      assert.equal(gone.status, 200, JSON.stringify(gone.json));
      assert.equal(gone.json.data.collectionDate, undefined);
      assert.equal(await ctx.db.collection('auditEvents').countDocuments({ action: 'ORDER_COLLECTION_DATE_SET', targetId: o.id }), 2);
      const again = await setDate(as('SUPER_ADMIN'), gone.json.data, day(5));
      const edited = await call('PATCH', `/orders/${o.id}`, {
        token: who.token,
        body: basket(who, { expectedVersion: again.json.data.version, lines: [{ productId: eggs, quantity: '20', unitCode: 'PCSO' }] }),
        headers: idem(),
      });
      assert.equal(edited.status, 200, JSON.stringify(edited.json));
      assert.equal(edited.json.data.collectionDate, undefined, 'a changed order goes back to review without the date');
    });
  });

  describe('the date a customer asks for in advance (PRD 3.2, 12.5; D-0326)', () => {
    const day = (offset) => new Date(Date.now() + 330 * 60_000 + offset * 86_400_000).toISOString().slice(0, 10);
    const settings = () => ctx.db.collection('settings');
    const put = (key, value) =>
      settings().updateOne({ key }, { $set: { key, value, version: 1, createdAt: new Date(), updatedAt: new Date() } }, { upsert: true });
    const reason = (r) => r.json.meta?.errors?.[0]?.message;

    test('P1-751 refused while switched off; kept on the order when allowed; an edit keeps, changes or removes it', async () => {
      const who = await customer({ types: ['TRADER'] });
      await settings().deleteMany({ key: { $in: ['ADVANCE_ORDERS', 'FARM_CLOSURES'] } });
      const off = await place(who, await getQuote(who), idem(), { requestedDate: day(2) });
      assert.equal(off.status, 422, JSON.stringify(off.json));
      assert.equal(reason(off), 'ADVANCE_ORDERS_OFF');
      await put('ADVANCE_ORDERS', { enabled: true, maxDaysAhead: 5 });
      await put('FARM_CLOSURES', { dates: [day(3)] });
      try {
        for (const [bad, why] of [
          [day(-1), 'DATE_IN_PAST'],
          [day(3), 'DATE_CLOSED'],
          [day(6), 'DATE_TOO_FAR'],
        ]) {
          const r = await place(who, await getQuote(who), idem(), { requestedDate: bad });
          assert.equal(r.status, 422, `${bad} ${JSON.stringify(r.json)}`);
          assert.equal(r.json.meta.errors[0].path, 'requestedDate');
          assert.equal(reason(r), why);
        }
        const placed = await place(who, await getQuote(who), idem(), { requestedDate: day(2) });
        assert.equal(placed.status, 201, JSON.stringify(placed.json));
        let o = placed.json.data;
        assert.equal(o.requestedDate, day(2));
        assert.equal(o.collectionDate, undefined, 'the farm sets that');
        const edit = (over, quantity) =>
          call('PATCH', `/orders/${o.id}`, {
            token: who.token,
            body: basket(who, { expectedVersion: o.version, lines: [{ productId: eggs, quantity, unitCode: 'PCSO' }], ...over }),
            headers: idem(),
          });
        const kept = await edit({}, '20');
        assert.equal(kept.status, 200, JSON.stringify(kept.json));
        o = kept.json.data;
        assert.equal(o.requestedDate, day(2), 'left out: kept');
        const moved = await edit({ requestedDate: day(4) }, '20');
        assert.equal(moved.status, 200, `only the date changed: ${JSON.stringify(moved.json)}`);
        o = moved.json.data;
        assert.equal(o.requestedDate, day(4));
        assert.equal(reason(await edit({ requestedDate: day(3) }, '20')), 'DATE_CLOSED');
        const removed = await edit({ requestedDate: null }, '20');
        assert.equal(removed.status, 200, JSON.stringify(removed.json));
        assert.equal(removed.json.data.requestedDate, undefined);
      } finally {
        await settings().deleteMany({ key: { $in: ['ADVANCE_ORDERS', 'FARM_CLOSURES'] } });
      }
    });
  });

  describe('a product that is shown but cannot be ordered (PRD 8.2, D-0297)', () => {
    const setOrderable = async (orderable) => {
      const now = (await call('GET', `/admin/catalogue/products/${eggs}`, { token: T() })).json.data;
      const keep = ['sku', 'name', 'categoryId', 'unitId', 'visibility', 'serviceability', 'imageAssetIds', 'taxCode', 'gstRateBps'];
      const changed = await call('PATCH', `/admin/catalogue/products/${eggs}`, {
        headers: { 'If-Match': `"${now.version}"` },
        token: T(),
        body: { ...Object.fromEntries(keep.map((k) => [k, now[k]])), orderable, expectedVersion: now.version },
      });
      assert.equal(changed.status, 200, JSON.stringify(changed.json));
      await publish(changed);
    };
    test('it stays visible, takes no new cart, quote or order, and an order already placed can still be approved', async () => {
      const placed = await newOrder();
      const quoted = await getQuote();
      const saved = await call('GET', '/cart', { token: cust.token });
      const version = saved.status === 200 ? saved.json.data.priceVersion : undefined;
      const kept = await call('PUT', '/cart', {
        token: cust.token,
        body: basket(cust, version === undefined ? {} : { expectedVersion: version }),
      });
      assert.equal(kept.status, 200, JSON.stringify(kept.json));
      await setOrderable(false);
      try {
        const shown = await call('GET', `/catalogue/products/${eggs}?addressId=${cust.addressId}&customerType=TRADER`, {
          token: cust.token,
        });
        assert.equal(shown.status, 200, JSON.stringify(shown.json));
        assert.equal(shown.json.data.orderable, false);
        const cart = (await call('GET', '/cart', { token: cust.token })).json.data;
        const line = cart.lines.find((l) => l.productId === eggs);
        assert.equal(line.orderable, false);
        assert.ok(line.productName, 'the line is still named');
        assert.equal(line.unitPricePaise, undefined);
        for (const [method, path] of [
          ['POST', '/orders/quote'],
          ['PUT', '/cart'],
        ]) {
          const r = await call(method, path, { token: cust.token, body: basket() });
          assert.equal(r.status, 422, path);
          assert.ok(JSON.stringify(r.json).includes('NOT_ORDERABLE'), path);
        }
        assert.notEqual((await place(cust, quoted)).status, 201, 'a quote made before the switch is not placed');
        const ok = await approve(as('SUPER_ADMIN'), placed);
        assert.equal(ok.status, 200, JSON.stringify(ok.json));
      } finally {
        await setOrderable(true);
      }
      assert.equal((await getQuote()).lines.length, 2);
    });
  });

  describe('customer cancel', () => {
    const cancel = (who, o, body, headers = idem()) => call('POST', `/orders/${o.id}/cancel`, { token: who.token, body, headers });

    test('a customer cancels before payment, with a reason; not somebody else’s order; not twice', async () => {
      const o = await newOrder();
      assert.equal((await cancel(other, o, { reason: 'Changed my mind', expectedVersion: o.version })).status, 404);
      assert.equal((await cancel(cust, o, { reason: 'x', expectedVersion: o.version })).status, 422);
      assert.equal((await cancel(cust, o, { reason: 'Changed my mind', expectedVersion: 9 })).status, 412);
      const ok = await cancel(cust, o, { reason: 'Changed my mind', expectedVersion: o.version });
      assert.equal(ok.status, 200, JSON.stringify(ok.json));
      assert.equal(ok.json.data.status, 'CANCELLED');
      assert.equal(ok.json.data.statusReason, 'Changed my mind');
      assert.equal((await cancel(cust, o, { reason: 'Changed my mind', expectedVersion: ok.json.data.version })).status, 409);
    });

    test('an order waiting for payment can be cancelled; a paid one cannot', async () => {
      const waiting = await newOrder();
      const approved = await approve(as('SUPER_ADMIN'), waiting);
      assert.equal(approved.json.data.status, 'PAYMENT_PENDING');
      const ok = await cancel(cust, waiting, { reason: 'Not needed now', expectedVersion: approved.json.data.version });
      assert.equal(ok.status, 200, JSON.stringify(ok.json));
      const paid = await newOrder();
      const a = await approve(as('SUPER_ADMIN'), paid);
      await ordersCol().updateOne({ _id: new ObjectId(paid.id) }, { $set: { paymentStatus: 'CAPTURED' } });
      assert.equal((await cancel(cust, paid, { reason: 'Too late', expectedVersion: a.json.data.version })).status, 409);
    });
  });
  describe('customer marks an order collected', () => {
    const collect = (who, o, body, headers = idem()) => call('POST', `/orders/${o.id}/collected`, { token: who.token, body, headers });
    const ready = async () => {
      const o = await newOrder();
      await ordersCol().updateOne({ _id: new ObjectId(o.id) }, { $set: { status: 'READY_FOR_PICKUP' }, $inc: { version: 1 } });
      return { ...o, version: o.version + 1 };
    };

    test('only the owner, only from READY_FOR_PICKUP, with the current version and a key; a repeat with the same key gives the same answer', async () => {
      const early = await newOrder();
      assert.equal((await collect(cust, early, { expectedVersion: early.version })).json.code, 'ORDER_STATUS_NOT_ALLOWED');
      const o = await ready();
      assert.equal((await collect(other, o, { expectedVersion: o.version })).status, 404);
      assert.equal(
        (await call('POST', `/orders/${o.id}/collected`, { token: cust.token, body: { expectedVersion: o.version } })).status,
        400,
      );
      assert.equal((await collect(cust, o, {})).status, 422);
      assert.equal((await collect(cust, o, { expectedVersion: o.version, extra: 1 })).status, 422);
      assert.equal((await collect(cust, o, { expectedVersion: 99 })).status, 412);
      assert.equal(
        (await call('POST', `/orders/${o.id}/collected`, { body: { expectedVersion: o.version }, headers: idem() })).status,
        401,
      );
      const key = idem();
      const ok = await collect(cust, o, { expectedVersion: o.version }, key);
      assert.equal(ok.status, 200, JSON.stringify(ok.json));
      assert.equal(ok.json.data.status, 'COLLECTED');
      const again = await collect(cust, o, { expectedVersion: o.version }, key);
      assert.equal(again.status, 200);
      assert.equal(again.json.data.version, ok.json.data.version, 'the stored answer, no second change');
      assert.equal((await collect(cust, o, { expectedVersion: ok.json.data.version })).json.code, 'ORDER_STATUS_NOT_ALLOWED');
      const events = await ctx.db.collection('auditEvents').find({ targetId: o.id, action: 'ORDER_COLLECTED_BY_CUSTOMER' }).toArray();
      assert.equal(events.length, 1);
      const hist = (await ordersCol().findOne({ _id: new ObjectId(o.id) })).statusHistory.map((h) => h.status);
      assert.equal(hist.filter((x) => x === 'COLLECTED').length, 1);
    });

    test('management cannot use the customer operation, and staff can still record collection', async () => {
      const o = await ready();
      assert.equal(
        (
          await call('POST', `/orders/${o.id}/collected`, {
            token: as('SUPER_ADMIN'),
            body: { expectedVersion: o.version },
            headers: idem(),
          })
        ).status,
        403,
      );
      const staff = await call('POST', `/admin/orders/${o.id}/collected`, {
        token: as('SUPER_ADMIN'),
        body: { expectedVersion: o.version },
        headers: idem(),
      });
      assert.equal(staff.status, 200, JSON.stringify(staff.json));
      assert.equal(staff.json.data.status, 'COLLECTED');
    });
  });
  describe('editing an order that is not paid', () => {
    const edit = (who, o, over = {}, headers = idem()) =>
      call('PATCH', `/orders/${o.id}`, {
        token: who.token,
        body: {
          ...basket(who, { lines: [{ productId: eggs, quantity: '20', unitCode: 'PCSO' }, basket(who).lines[1]] }),
          expectedVersion: o.version,
          ...over,
        },
        headers,
      });
    const staffEdit = (role, o, body, headers = idem()) =>
      call('PATCH', `/admin/orders/${o.id}`, {
        token: as(role),
        body: { expectedVersion: o.version, reason: 'Customer asked by phone', ...body },
        headers,
      });

    test('the customer changes an order: it is priced again, goes back to review, and a retry gives the same answer', async () => {
      const who = await customer({ types: ['TRADER'] });
      const o = await newOrder(who);
      const headers = idem();
      const r = await edit(who, o, {}, headers);
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.data.totalPaise, 74500, '20 eggs at 600 plus 2.5 kg at 25000');
      assert.equal(r.json.data.status, 'PENDING_APPROVAL');
      assert.equal(r.json.data.version, o.version + 1);
      assert.equal((await edit(who, o, {}, headers)).json.data.version, o.version + 1, 'same key, same answer');
      assert.equal((await edit(who, o)).status, 412, 'the old version');
      assert.equal((await edit(who, o, {}, {})).status, 400, 'key required');
      const fresh = await call('GET', `/orders/${o.id}`, { token: who.token });
      assert.equal((await edit(who, fresh.json.data)).json.code, 'NOTHING_TO_CHANGE');
      const history = (await ordersCol().findOne({ _id: new ObjectId(o.id) })).statusHistory.map((h) => h.status);
      assert.deepEqual(history, ['PLACED', 'PENDING_APPROVAL', 'PENDING_APPROVAL']);
      const audit = await ctx.db.collection('auditEvents').find({ targetId: o.id, action: 'ORDER_EDITED_BY_CUSTOMER' }).toArray();
      assert.equal(audit.length, 1);
    });

    test('refused: another customer, staff, signed-out, an item with no price, bad input, a wrong address', async () => {
      const who = await customer({ types: ['TRADER'] });
      const o = await newOrder(who);
      assert.equal((await edit(other, o)).status, 404);
      assert.equal((await call('PATCH', `/orders/${o.id}`, { token: as('SUPER_ADMIN'), body: {}, headers: idem() })).status, 403);
      assert.equal((await call('PATCH', `/orders/${o.id}`, { body: {}, headers: idem() })).status, 401);
      const noPriceLine = [{ productId: noPrice, quantity: '1', unitCode: 'PCSO' }];
      assert.equal((await edit(who, o, { lines: noPriceLine })).status, 409);
      assert.equal((await edit(who, o, { lines: [] })).status, 422);
      assert.equal((await edit(who, o, { expectedVersion: 0 })).status, 422);
      assert.equal((await edit(who, o, { reason: 'x'.repeat(501) })).status, 422);
      assert.equal((await edit(who, o, { addressId: other.addressId })).status, 422);
      assert.equal((await edit(who, { id: String(new ObjectId()), version: 1 })).status, 404);
    });

    test('an approved order that is edited loses its approval and open payment; a paid order cannot be edited', async () => {
      const who = await customer({ types: ['TRADER'] });
      const o = await newOrder(who);
      const a = await approve(as('SUPER_ADMIN'), o);
      assert.equal(a.json.data.status, 'PAYMENT_PENDING');
      await ctx.db.collection('payments').insertOne({
        orderId: new ObjectId(o.id),
        customerUserId: new ObjectId(who.id),
        provider: 'RAZORPAY',
        providerOrderId: `order_${rand(12)}`,
        status: 'CREATED',
        amountPaise: 68500,
        currency: 'INR',
        priceHash: 'x'.repeat(64),
        version: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const r = await edit(who, a.json.data);
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.data.status, 'PENDING_APPROVAL');
      const row = await ordersCol().findOne({ _id: new ObjectId(o.id) });
      assert.equal(row.approvedBy, null);
      assert.equal((await ctx.db.collection('payments').findOne({ orderId: new ObjectId(o.id) })).status, 'CANCELLED');
      const again = await approve(as('SUPER_ADMIN'), r.json.data);
      assert.equal(again.json.data.status, 'PAYMENT_PENDING', 'it is reviewed again');
      await ordersCol().updateOne({ _id: new ObjectId(o.id) }, { $set: { paymentStatus: 'CAPTURED' } });
      const fresh = await call('GET', `/orders/${o.id}`, { token: who.token });
      const paid = await edit(who, fresh.json.data, { lines: [{ productId: eggs, quantity: '30', unitCode: 'PCSO' }] });
      assert.equal(paid.status, 409);
      assert.equal(paid.json.code, 'ORDER_NOT_EDITABLE');
    });

    test('management changes quantities of an approved unpaid order; the customer must accept the new price', async () => {
      const who = await customer({ types: ['TRADER'] });
      const o = await newOrder(who);
      assert.equal(
        (await staffEdit('GENERAL_MANAGER', o, { lines: [{ orderLineId: eggs, quantity: '20' }] })).status,
        409,
        'approve first',
      );
      const a = await approve(as('SUPER_ADMIN'), o);
      const ok = a.json.data;
      for (const role of ['ASSISTANT_MANAGER', 'MARKETING'])
        assert.equal((await staffEdit(role, ok, { lines: [{ orderLineId: eggs, quantity: '20' }] })).status, 403, role);
      assert.equal((await call('PATCH', `/admin/orders/${o.id}`, { token: who.token, body: {}, headers: idem() })).status, 403);
      const bad = [
        { lines: [{ orderLineId: 'nope', quantity: '5' }] },
        {
          lines: [
            { orderLineId: eggs, quantity: '5' },
            { orderLineId: eggs, quantity: '6' },
          ],
        },
        { lines: [{ orderLineId: eggs, quantity: '-5' }] },
        { lines: [{ orderLineId: eggs, quantity: '0' }] },
        { lines: [] },
        { reason: 'x' },
      ];
      for (const b of bad) assert.equal((await staffEdit('GENERAL_MANAGER', ok, b)).status, 422, JSON.stringify(b));
      assert.equal(
        (await staffEdit('GENERAL_MANAGER', ok, { lines: [{ orderLineId: eggs, quantity: '10' }] })).json.code,
        'NOTHING_TO_CHANGE',
      );
      const headers = idem();
      const r = await staffEdit('GENERAL_MANAGER', ok, { lines: [{ orderLineId: eggs, quantity: '20' }] }, headers);
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.data.status, 'CONFIRMED');
      assert.equal(r.json.data.pendingPrice.totalPaise, 74500);
      assert.equal(r.json.data.totalPaise, 68500, 'the order keeps its lines until the customer accepts');
      assert.equal(
        (await staffEdit('GENERAL_MANAGER', ok, { lines: [{ orderLineId: eggs, quantity: '20' }] }, headers)).json.data.version,
        r.json.data.version,
      );
      assert.equal(
        (await staffEdit('GENERAL_MANAGER', ok, { lines: [{ orderLineId: eggs, quantity: '25' }] })).status,
        412,
        'stale version',
      );
      const pp = r.json.data.pendingPrice;
      const acc = await call('POST', `/orders/${o.id}/price-acceptance`, {
        token: who.token,
        body: { quoteId: pp.quoteId, quoteHash: pp.quoteHash, accepted: true },
        headers: idem(),
      });
      assert.equal(acc.json.data.status, 'PAYMENT_PENDING');
      assert.equal(acc.json.data.totalPaise, 74500);
      await ordersCol().updateOne({ _id: new ObjectId(o.id) }, { $set: { paymentStatus: 'CAPTURED' } });
      const fresh = await call('GET', `/admin/orders/${o.id}`, { token: as('SUPER_ADMIN') });
      assert.equal(
        (await staffEdit('SUPER_ADMIN', fresh.json.data, { lines: [{ orderLineId: eggs, quantity: '30' }] })).status,
        409,
        'paid',
      );
    });
  });
});
