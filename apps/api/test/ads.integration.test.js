// Advertisements (D-0132) over real HTTP against a real MongoDB replica set.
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

describe('advertisements on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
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
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-ads' });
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
  const publishAd = async (made) => {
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
      publishAd(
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

  const hours = (n) => new Date(Date.now() + n * 3600e3).toISOString();
  const ads = () => ctx.db.collection('advertisements');
  const banner = async (status = 'AVAILABLE', purpose = 'AD_BANNER') => {
    const _id = new ObjectId();
    await ctx.db.collection('fileAssets').insertOne({
      _id,
      ownerId: new ObjectId(staff.SUPER_ADMIN.id),
      ownerType: 'MANAGEMENT',
      purpose,
      displayName: 'banner.png',
      declaredType: 'image/png',
      declaredSize: 1000,
      maxBytes: 100000,
      status,
      tokenHash: 'a'.repeat(64),
      expiresAt: new Date(Date.now() + 86400e3),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    return String(_id);
  };
  const body = async (over = {}) => ({
    title: { en: 'Fresh eggs this week', hi: 'इस हफ़्ते ताज़े अंडे' },
    description: { en: 'Order before Friday', hi: 'शुक्रवार से पहले ऑर्डर करें' },
    imageAssetId: await banner(),
    targeting: {},
    cta: { label: { en: 'See offer', hi: 'ऑफ़र देखें' }, destinationType: 'INTERNAL_PAGE', destinationId: 'offers' },
    ...over,
  });
  const mk = (role, over = {}) => body(over).then((b) => call('POST', '/admin/ads', { token: as(role), body: b }));
  const draft = async (over = {}) => {
    const r = await mk('SUPER_ADMIN', over);
    assert.equal(r.status, 201, JSON.stringify(r.json));
    return r.json.data;
  };
  const ifm = (a) => ({ 'If-Match': `"${a.version}"` });
  const pubAd = (a, role = 'SUPER_ADMIN', b = {}) =>
    call('POST', `/admin/ads/${a.id}/publish`, { token: as(role), body: b, headers: ifm(a) });
  const live = (over = {}) => draft({ startsAt: hours(-1), endsAt: hours(5), ...over });
  const run = async (over = {}) => {
    const a = await live(over);
    const r = await pubAd(a);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return r.json.data;
  };
  const active = (who) => call('GET', '/ads/active', { token: who.token });

  test('a draft is created by Super Admin and General Manager only, needs both languages and a usable image, and is never shown', async () => {
    for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER']) {
      const r = await mk(role);
      assert.equal(r.status, 201, `${role} ${JSON.stringify(r.json)}`);
      assert.equal(r.json.data.status, 'DRAFT');
      assert.equal(r.json.data.version, 1);
      assert.equal(r.headers.get('etag'), '"1"');
    }
    for (const role of ['ASSISTANT_MANAGER', 'MARKETING']) assert.equal((await mk(role)).status, 403, role);
    const who = await customer({ types: ['TRADER'] });
    assert.equal((await call('POST', '/admin/ads', { token: who.token, body: await body() })).status, 403);
    assert.equal((await call('POST', '/admin/ads', { body: await body() })).status, 401);
    const bad = [
      { title: { en: 'Only English' } },
      { title: { en: 'x', hi: 'y', fr: 'z' } },
      { imageAssetId: 'nope' },
      { imageAssetId: String(new ObjectId()) },
      { imageAssetId: await banner('UPLOADED') },
      { imageAssetId: await banner('AVAILABLE', 'PRODUCT_IMAGE') },
      { targeting: { customerTypes: ['TRADER', 'TRADER'] } },
      { targeting: { customerTypes: ['KING'] } },
      { targeting: { customerIds: ['nope'] } },
      { targeting: { everyone: true } },
      { cta: { label: { en: 'a', hi: 'b' }, destinationType: 'EMAIL' } },
      { cta: { label: { en: 'a', hi: 'b' }, destinationType: 'PRODUCT', destinationId: 'not-an-id' } },
      { startsAt: 'tomorrow' },
      { startsAt: hours(5), endsAt: hours(1) },
      { colour: 'red' },
    ];
    for (const over of bad) assert.equal((await mk('SUPER_ADMIN', over)).status, 422, JSON.stringify(over));
    const d = await draft();
    assert.equal(d.targeting.customerTypes.length, 0);
    assert.equal((await active(who)).status, 404, 'a draft is not shown');
  });

  test('a draft is replaced with If-Match; a stale version, a missing header and an archived banner are refused', async () => {
    const a = await draft();
    const next = await body({ title: { en: 'New title', hi: 'नया शीर्षक' } });
    const patch = (b, headers, role = 'GENERAL_MANAGER', id = a.id) =>
      call('PATCH', `/admin/ads/${id}`, { token: as(role), body: b, headers });
    assert.equal((await patch(next, {})).status, 428);
    assert.equal((await patch(next, { 'If-Match': '"9"' })).status, 412);
    assert.equal((await patch(next, ifm(a), 'ASSISTANT_MANAGER')).status, 403);
    assert.equal((await patch(next, ifm(a), 'GENERAL_MANAGER', String(new ObjectId()))).status, 404);
    const ok = await patch(next, ifm(a));
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal(ok.json.data.title.en, 'New title');
    assert.equal(ok.json.data.version, 2);
    assert.equal((await patch(next, ifm(a))).status, 412, 'the old version');
    const gone = await call('POST', `/admin/ads/${a.id}/archive`, { token: as('SUPER_ADMIN'), body: { expectedVersion: 2 } });
    assert.equal(gone.status, 200);
    assert.equal((await patch(next, { 'If-Match': '"3"' })).json.code, 'AD_NOT_EDITABLE');
  });

  test('publishing lists every reason it cannot go live; then it is scheduled or active by its dates; a retry is refused', async () => {
    const bare = await draft();
    const none = await pubAd(bare);
    assert.equal(none.status, 409);
    assert.equal(none.json.code, 'AD_NOT_READY');
    const reasons = (r) => r.json.meta.errors.map((e) => `${e.path}:${e.message}`).sort();
    assert.deepEqual(reasons(none), ['endsAt:END_REQUIRED', 'startsAt:START_REQUIRED']);
    const past = await draft({ startsAt: hours(-5), endsAt: hours(-1) });
    assert.deepEqual(reasons(await pubAd(past)), ['endsAt:END_IN_PAST']);
    const rejected = await draft({ startsAt: hours(-1), endsAt: hours(5) });
    await ctx.db.collection('fileAssets').updateOne({ _id: new ObjectId(rejected.imageAssetId) }, { $set: { status: 'REJECTED' } });
    assert.deepEqual(reasons(await pubAd(rejected)), ['imageAssetId:IMAGE_NOT_AVAILABLE']);
    const dest = await draft({
      startsAt: hours(-1),
      endsAt: hours(5),
      cta: { label: { en: 'a', hi: 'b' }, destinationType: 'OFFER', destinationId: String(new ObjectId()) },
      targeting: { customerIds: [String(new ObjectId())], pinCodeIds: [String(new ObjectId())] },
    });
    assert.deepEqual(reasons(await pubAd(dest)), [
      'cta.destinationId:OFFER_NOT_PUBLISHED',
      'targeting.customerIds:CUSTOMER_NOT_APPROVED',
      'targeting.pinCodeIds:PIN_CODE_NOT_FOUND',
    ]);
    const offer = new ObjectId();
    await ctx.db.collection('coupons').insertOne({ _id: offer, status: 'PUBLISHED' }, { bypassDocumentValidation: true });
    const good = await draft({
      startsAt: hours(-1),
      endsAt: hours(5),
      cta: { label: { en: 'a', hi: 'b' }, destinationType: 'OFFER', destinationId: String(offer) },
    });
    assert.equal((await pubAd(good, 'SUPER_ADMIN', { publishAt: hours(2) })).status, 422);
    assert.equal((await pubAd(good, 'ASSISTANT_MANAGER')).status, 403);
    assert.equal((await call('POST', `/admin/ads/${good.id}/publish`, { token: as('SUPER_ADMIN'), body: {} })).status, 428);
    assert.equal(
      (await call('POST', `/admin/ads/${good.id}/publish`, { token: as('SUPER_ADMIN'), body: {}, headers: { 'If-Match': '"4"' } })).status,
      412,
    );
    const ok = await pubAd(good, 'GENERAL_MANAGER', { publishNow: true });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal(ok.json.data.status, 'ACTIVE');
    assert.equal((await pubAd({ ...good, version: ok.json.data.version })).json.code, 'AD_NOT_PUBLISHABLE');
    const later = await draft({ startsAt: hours(2), endsAt: hours(5) });
    assert.equal((await pubAd(later)).json.data.status, 'SCHEDULED');
  });

  test('a published banner can change only its end date, and a past end date is refused', async () => {
    const a = await run();
    const patch = (b, version = a.version) =>
      call('PATCH', `/admin/ads/${a.id}`, { token: as('GENERAL_MANAGER'), body: b, headers: { 'If-Match': `"${version}"` } });
    const same = {
      title: a.title,
      description: a.description,
      imageAssetId: a.imageAssetId,
      targeting: a.targeting,
      cta: a.cta,
      startsAt: a.startsAt,
    };
    assert.equal((await patch({ ...same, endsAt: a.endsAt, title: { en: 'Other', hi: 'अन्य' } })).json.code, 'AD_FIELDS_LOCKED');
    assert.equal((await patch({ ...same, endsAt: a.endsAt, startsAt: hours(-3) })).json.code, 'AD_FIELDS_LOCKED');
    assert.equal((await patch(same)).status, 422, 'the end date is needed');
    assert.equal((await patch({ ...same, endsAt: hours(-2) })).status, 422);
    const ok = await patch({ ...same, endsAt: hours(9) });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal(ok.json.data.endsAt, new Date(ok.json.data.endsAt).toISOString());
    assert.equal(ok.json.data.status, 'ACTIVE');
  });

  test('pause is Super Admin and General Manager; archive is Super Admin only; a paused banner can be published again; an archived one is final', async () => {
    const a = await run();
    const move = (op, role, b, id = a.id) => call('POST', `/admin/ads/${id}/${op}`, { token: as(role), body: b });
    assert.equal((await move('pause', 'ASSISTANT_MANAGER', { expectedVersion: a.version })).status, 403);
    assert.equal((await move('pause', 'GENERAL_MANAGER', {})).status, 422, 'expectedVersion is required');
    assert.equal((await move('pause', 'GENERAL_MANAGER', { expectedVersion: a.version + 5 })).status, 412);
    assert.equal((await move('pause', 'GENERAL_MANAGER', { expectedVersion: a.version, reason: 'x' })).status, 422);
    const p = await move('pause', 'GENERAL_MANAGER', { expectedVersion: a.version, reason: 'Stock is short' });
    assert.equal(p.status, 200, JSON.stringify(p.json));
    assert.equal(p.json.data.status, 'PAUSED');
    assert.equal((await move('pause', 'GENERAL_MANAGER', { expectedVersion: p.json.data.version })).json.code, 'AD_NOT_RUNNING');
    const again = await pubAd(p.json.data, 'GENERAL_MANAGER');
    assert.equal(again.json.data.status, 'ACTIVE');
    assert.equal((await move('archive', 'GENERAL_MANAGER', { expectedVersion: again.json.data.version })).status, 403);
    const gone = await move('archive', 'SUPER_ADMIN', { expectedVersion: again.json.data.version, reason: 'Campaign ended' });
    assert.equal(gone.status, 200);
    assert.equal(gone.json.data.status, 'ARCHIVED');
    assert.equal((await move('archive', 'SUPER_ADMIN', { expectedVersion: gone.json.data.version })).json.code, 'AD_ALREADY_ARCHIVED');
    assert.equal((await pubAd(gone.json.data)).json.code, 'AD_NOT_PUBLISHABLE');
    const expired = await run();
    await ads().updateOne({ _id: new ObjectId(expired.id) }, { $set: { endsAt: new Date(Date.now() - 1000) } });
    assert.equal((await move('pause', 'SUPER_ADMIN', { expectedVersion: expired.version }, expired.id)).json.code, 'AD_NOT_RUNNING');
    const events = await ctx.db.collection('auditEvents').find({ targetId: a.id }).toArray();
    assert.deepEqual(events.map((e) => e.action).sort(), ['AD_ARCHIVED', 'AD_CREATED', 'AD_PAUSED', 'AD_PUBLISHED', 'AD_PUBLISHED']);
  });

  test('management reads the list with status filters and paging; Marketing and customers cannot', async () => {
    const d = await draft();
    const a = await run();
    const s = await draft({ startsAt: hours(3), endsAt: hours(6) });
    const sch = (await pubAd(s)).json.data;
    const ids = async (q, role = 'ASSISTANT_MANAGER') =>
      (await call('GET', `/admin/ads?limit=100${q}`, { token: as(role) })).json.items.map((x) => x.id);
    assert.ok((await ids('&status=DRAFT')).includes(d.id));
    assert.ok(!(await ids('&status=DRAFT')).includes(a.id));
    assert.ok((await ids('&status=ACTIVE')).includes(a.id));
    assert.ok((await ids('&status=SCHEDULED')).includes(sch.id));
    assert.ok(!(await ids('&status=ACTIVE')).includes(sch.id));
    const all = await ids('', 'GENERAL_MANAGER');
    for (const id of [d.id, a.id, sch.id]) assert.ok(all.includes(id));
    assert.equal((await call('GET', '/admin/ads?status=LIVE', { token: as('SUPER_ADMIN') })).status, 422);
    assert.equal((await call('GET', '/admin/ads', { token: as('MARKETING') })).status, 403);
    assert.equal((await call('GET', '/admin/ads', { token: (await customer({ types: ['TRADER'] })).token })).status, 403);
    const p1 = await call('GET', '/admin/ads?limit=1', { token: as('SUPER_ADMIN') });
    assert.ok(p1.json.nextCursor);
    const p2 = await call('GET', `/admin/ads?limit=1&cursor=${p1.json.nextCursor}`, { token: as('SUPER_ADMIN') });
    assert.notEqual(p2.json.items[0].id, p1.json.items[0].id);
    const ex = await run();
    await ads().updateOne({ _id: new ObjectId(ex.id) }, { $set: { endsAt: new Date(Date.now() - 1000) } });
    assert.ok((await ids('&status=EXPIRED')).includes(ex.id));
  });

  test('a customer is shown one banner: the most specific match, then the latest start; targeting is hidden; paused, expired and scheduled are not shown', async () => {
    await ads().deleteMany({});
    const trader = await customer({ types: ['TRADER'] });
    const shop = await customer({ types: ['SHOP_OWNER'] });
    assert.equal((await active(trader)).status, 404, 'nothing live');
    const everyone = await run({ title: { en: 'For everyone', hi: 'सबके लिए' } });
    assert.equal((await active(trader)).json.data.title.en, 'For everyone');
    assert.deepEqual((await active(trader)).json.data.targeting, {});
    assert.equal((await active(trader)).json.data.version, undefined);
    assert.equal((await active(trader)).json.data.description.en, 'Order before Friday');
    const type = await run({ title: { en: 'For traders', hi: 'व्यापारियों के लिए' }, targeting: { customerTypes: ['TRADER'] } });
    assert.equal((await active(trader)).json.data.title.en, 'For traders');
    assert.equal((await active(shop)).json.data.title.en, 'For everyone', 'a shop owner does not match the trader banner');
    const pin = await run({
      title: { en: 'For this area', hi: 'इस क्षेत्र के लिए' },
      targeting: { customerTypes: ['TRADER'], pinCodeIds: [String(pinA)] },
    });
    assert.equal((await active(trader)).json.data.title.en, 'For this area');
    const own = await run({ title: { en: 'Just for you', hi: 'सिर्फ़ आपके लिए' }, targeting: { customerIds: [trader.id] } });
    assert.equal((await active(trader)).json.data.title.en, 'Just for you');
    assert.equal((await active(shop)).status, 200);
    assert.notEqual((await active(shop)).json.data.title.en, 'Just for you');
    await call('POST', `/admin/ads/${own.id}/pause`, { token: as('SUPER_ADMIN'), body: { expectedVersion: own.version } });
    assert.equal((await active(trader)).json.data.title.en, 'For this area');
    await ads().updateOne({ _id: new ObjectId(pin.id) }, { $set: { endsAt: new Date(Date.now() - 1000) } });
    assert.equal((await active(trader)).json.data.title.en, 'For traders');
    await ads().updateOne({ _id: new ObjectId(type.id) }, { $set: { startsAt: new Date(Date.now() + 3600e3) } });
    assert.equal((await active(trader)).json.data.title.en, 'For everyone');
    const newer = await run({ title: { en: 'Newer for everyone', hi: 'नया' } });
    await ads().updateOne({ _id: new ObjectId(newer.id) }, { $set: { startsAt: new Date(Date.now() - 60e3) } });
    assert.equal((await active(trader)).json.data.title.en, 'Newer for everyone', 'the one that started last');
    void everyone;
    assert.equal((await call('GET', '/ads/active', { token: as('SUPER_ADMIN') })).status, 403);
    assert.equal((await call('GET', '/ads/active')).status, 401);
    await ctx.db.collection('users').updateOne({ _id: new ObjectId(trader.id) }, { $set: { accountStatus: 'SUSPENDED' } });
    assert.equal((await active(trader)).status, 403);
  });
});
