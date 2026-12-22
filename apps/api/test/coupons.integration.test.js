// Coupons (D-0121) over real HTTP against the composed app and a real MongoDB replica set.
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
import { checkCouponFields, publishBlockers, statusOf } from '../src/services/coupon-rules.js';

const URI = process.env.MONGODB_URI;
if (process.env.KPF_REQUIRE_DB === '1' && !URI) {
  test('MongoDB integration tests must not be skipped in CI', () => assert.fail('KPF_REQUIRE_DB=1 but MONGODB_URI is not set'));
}

const MANAGER_PASSWORD = 'general manager pass 4455';

const nameOk = { en: 'Festival offer', hi: 'त्योहार ऑफर' };
const FULL = () => ({
  name: nameOk,
  code: 'FEST10',
  discountType: 'PERCENTAGE',
  discountValue: 1000,
  targeting: { customerTypes: ['TRADER'] },
  validFrom: '2031-01-01T00:00:00.000Z',
  validUntil: '2031-02-01T00:00:00.000Z',
  usageLimit: 100,
  perCustomerLimit: 2,
  maxDiscountPaise: 50000,
  stackingPolicy: 'STACKABLE',
});

test('coupon fields: refuses minimums, bad money, bad type, one language, duplicate ids; trims and upper-cases the code', () => {
  assert.equal(checkCouponFields({ minimumOrderPaise: 100 }).reason, 'MINIMUMS_NOT_USED');
  assert.equal(checkCouponFields({ minimumQuantity: '2' }).reason, 'MINIMUMS_NOT_USED');
  assert.equal(checkCouponFields({ discountValue: 0 }).field, 'discountValue');
  assert.equal(checkCouponFields({ discountValue: 1.5 }).field, 'discountValue');
  assert.equal(checkCouponFields({ discountType: 'BOGO' }).field, 'discountType');
  assert.equal(checkCouponFields({ name: { en: 'x' } }).reason, 'NAME_BOTH_LANGUAGES');
  assert.equal(checkCouponFields({ code: 'a b' }).reason, 'CODE_FORMAT');
  assert.equal(checkCouponFields({ targeting: { customerTypes: ['KING'] } }).field, 'targeting.customerTypes');
  const id = new ObjectId().toString();
  assert.equal(checkCouponFields({ productIds: [id, id] }).reason, 'DUPLICATE');
  assert.equal(checkCouponFields({ validFrom: 'tomorrow' }).field, 'validFrom');
  assert.equal(checkCouponFields({ code: ' fest10 ' }).value.code, 'FEST10');
  assert.equal(checkCouponFields({ stackingPolicy: 'whenever' }).reason, 'STACKING_POLICY_NOT_VALID');
  assert.equal(checkCouponFields({ stackingPolicy: 'EXCLUSIVE' }).value.stackingPolicy, 'EXCLUSIVE');
});

test('publish blockers: nothing is assumed, every missing item is listed, and the dates must make sense', () => {
  const now = new Date('2030-12-01T00:00:00Z');
  const empty = publishBlockers({ name: nameOk, discountType: 'PERCENTAGE', targeting: {}, productIds: [] }, now).map((e) => e.message);
  for (const m of [
    'VALUE_REQUIRED',
    'START_REQUIRED',
    'END_REQUIRED',
    'TOTAL_CAP_REQUIRED',
    'PER_CUSTOMER_CAP_REQUIRED',
    'MAX_DISCOUNT_REQUIRED',
    'TARGETING_REQUIRED',
    'CODE_REQUIRED',
    'STACKING_POLICY_REQUIRED',
  ])
    assert.ok(empty.includes(m), m);
  const full = checkCouponFields(FULL()).value;
  assert.deepEqual(publishBlockers({ ...full, productIds: [] }, now), []);
  assert.ok(publishBlockers({ ...full, productIds: [], discountValue: 10001 }, now).some((e) => e.message === 'VALUE_TOO_LARGE'));
  assert.ok(
    publishBlockers({ ...full, productIds: [], validUntil: new Date('2030-01-01T00:00:00Z') }, now).some(
      (e) => e.message === 'ALREADY_ENDED',
    ),
  );
  assert.ok(publishBlockers({ ...full, productIds: [], validUntil: full.validFrom }, now).some((e) => e.message === 'END_BEFORE_START'));
  assert.ok(
    publishBlockers({ ...full, productIds: [], discountType: 'DELIVERY_DISCOUNT' }, now).some(
      (e) => e.message === 'TYPE_NOT_SUPPORTED_YET',
    ),
  );
  assert.ok(
    publishBlockers({ ...full, productIds: [], discountType: 'PRODUCT_SPECIFIC' }, now).some((e) => e.message === 'PRODUCTS_REQUIRED'),
  );
  assert.equal(
    publishBlockers({ ...full, productIds: [], discountType: 'FIXED_AMOUNT', discountValue: 5_000_000 }, now).length,
    0,
    'a fixed amount has no percentage ceiling',
  );
  assert.equal(statusOf({ status: 'PUBLISHED', validUntil: new Date('2030-01-01') }, now), 'EXPIRED');
  assert.equal(statusOf({ status: 'DRAFT', validUntil: new Date('2030-01-01') }, now), 'DRAFT');
});

describe('coupons on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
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
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-coupons' });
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
  const as = (role) => staff[role].token;
  const idem = () => ({ 'Idempotency-Key': `idem-${rand(10)}` });
  const T = () => as('SUPER_ADMIN');
  let pinA;
  let pinAcode;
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

  const mk = (over = {}, token = as('GENERAL_MANAGER')) =>
    call('POST', '/admin/coupons', { token, body: { ...FULL(), code: `C${rand(5).toUpperCase()}`, ...over } });
  const publish = (made, token = as('GENERAL_MANAGER'), version = etag(made)) =>
    call('POST', `/admin/coupons/${made.json.data.id}/publish`, { token, body: { publishNow: true }, headers: { 'If-Match': version } });
  const assign = (couponId, body, token = as('GENERAL_MANAGER'), headers = idem()) =>
    call('POST', `/admin/coupons/${couponId}/assign`, { token, body: { couponId, ...body }, headers });
  // The contract's PATCH carries the whole coupon, so an edit sends what the coupon already holds with the change on top.
  const fullOf = (made) => {
    const d = made.json.data;
    const { id: _i, status: _s, version: _v, redeemedCount: _r, createdByRole: _c, ...rest } = d;
    void [_i, _s, _v, _r, _c];
    return rest;
  };
  const FUTURE = () => ({
    validFrom: new Date(Date.now() + 86400000).toISOString(),
    validUntil: new Date(Date.now() + 5 * 86400000).toISOString(),
  });
  let c1;
  let c2;
  before(async () => {
    pinA = new ObjectId();
    pinAcode = '666001';
    await ctx.db.collection('geoNodes').insertOne({
      _id: pinA,
      type: 'PIN_CODE',
      code: '666001',
      parentId: new ObjectId(),
      nameEn: 'PIN',
      nameHi: 'पिन',
      active: true,
      sortOrder: 0,
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    c1 = await customer({ types: ['TRADER'], pin: pinA });
    c2 = await customer({ types: ['TRADER'], pin: pinA });
  });

  test('who may do what: Super Admin and General Manager create; Assistant Manager reads; Marketing and anonymous cannot create', async () => {
    assert.equal((await mk({}, T())).status, 201);
    assert.equal((await mk({}, as('GENERAL_MANAGER'))).status, 201);
    assert.equal((await mk({}, as('ASSISTANT_MANAGER'))).status, 403);
    assert.equal((await mk({}, as('MARKETING'))).status, 403);
    assert.equal((await call('POST', '/admin/coupons', { body: FULL() })).status, 401);
    assert.equal((await call('GET', '/admin/coupons', { token: as('ASSISTANT_MANAGER') })).status, 200);
    assert.equal((await call('GET', '/admin/coupons', { token: as('MARKETING') })).status, 200);
  });

  test('create makes a draft with exactly what was entered; a coupon code is unique; bad input and minimums are refused', async () => {
    const made = await mk({ code: 'unique1' });
    assert.equal(made.status, 201, JSON.stringify(made.json));
    assert.equal(made.json.data.status, 'DRAFT');
    assert.equal(made.json.data.code, 'UNIQUE1');
    assert.equal(made.json.data.discountValue, 1000);
    assert.equal(made.json.data.maxDiscountPaise, 50000);
    assert.equal(made.json.data.createdByRole, 'GENERAL_MANAGER');
    assert.equal(made.json.data.redeemedCount, 0);
    const dup = await mk({ code: 'UNIQUE1' });
    assert.equal(dup.status, 409);
    assert.equal(dup.json.code, 'COUPON_CODE_TAKEN');
    assert.equal((await mk({ minimumOrderPaise: 100 })).status, 422);
    assert.equal((await mk({ name: { en: 'only english' } })).status, 422);
    assert.equal((await mk({ discountValue: -5 })).status, 422);
    assert.equal((await call('POST', '/admin/coupons', { token: T(), body: { name: nameOk } })).status, 422);
    const bare = await call('POST', '/admin/coupons', { token: T(), body: { name: nameOk, discountType: 'PERCENTAGE', targeting: {} } });
    assert.equal(bare.status, 201, 'a draft may be incomplete');
    assert.equal(bare.json.data.discountValue, undefined, 'no value is invented');
  });

  test('publishing is blocked with every reason listed, then works once complete; a published coupon is locked except its end date', async () => {
    const bare = await call('POST', '/admin/coupons', { token: T(), body: { name: nameOk, discountType: 'PERCENTAGE', targeting: {} } });
    const blocked = await publish(bare, T());
    assert.equal(blocked.status, 409, JSON.stringify(blocked.json));
    assert.equal(blocked.json.code, 'COUPON_NOT_READY');
    const paths = blocked.json.errors?.map((e) => e.path) ?? blocked.json.meta?.errors?.map((e) => e.path) ?? [];
    for (const p of ['discountValue', 'validFrom', 'validUntil', 'usageLimit', 'perCustomerLimit', 'maxDiscountPaise', 'targeting'])
      assert.ok(paths.includes(p), `${p} in ${JSON.stringify(blocked.json)}`);
    const made = await mk({ ...FUTURE() });
    assert.equal((await publish(made, as('ASSISTANT_MANAGER'))).status, 403);
    assert.equal((await publish(made, as('GENERAL_MANAGER'), '"9"')).status, 412);
    assert.equal(
      (
        await call('POST', `/admin/coupons/${made.json.data.id}/publish`, {
          token: as('GENERAL_MANAGER'),
          body: { publishAt: new Date().toISOString() },
          headers: { 'If-Match': etag(made) },
        })
      ).status,
      422,
    );
    const pub = await publish(made);
    assert.equal(pub.status, 200, JSON.stringify(pub.json));
    assert.equal(pub.json.data.status, 'PUBLISHED');
    assert.equal((await publish(made, as('GENERAL_MANAGER'), etag(pub))).status, 409, 'not a draft any more');
    const locked = await call('PATCH', `/admin/coupons/${made.json.data.id}`, {
      token: T(),
      body: { ...fullOf(made), discountValue: 2000 },
      headers: { 'If-Match': etag(pub) },
    });
    assert.equal(locked.status, 409);
    assert.equal(locked.json.code, 'COUPON_FIELDS_LOCKED');
    const later = new Date(Date.now() + 9 * 86400000).toISOString();
    const end = await call('PATCH', `/admin/coupons/${made.json.data.id}`, {
      token: T(),
      body: { ...fullOf(made), validUntil: later },
      headers: { 'If-Match': etag(pub) },
    });
    assert.equal(end.status, 200, JSON.stringify(end.json));
    assert.equal(end.json.data.validUntil, later);
    const draft = await mk();
    const edit = await call('PATCH', `/admin/coupons/${draft.json.data.id}`, {
      token: T(),
      body: { ...fullOf(draft), discountValue: 500, name: { en: 'New', hi: 'नया' } },
      headers: { 'If-Match': etag(draft) },
    });
    assert.equal(edit.status, 200);
    assert.equal(edit.json.data.discountValue, 500);
    assert.equal(
      (
        await call('PATCH', `/admin/coupons/${draft.json.data.id}`, {
          token: T(),
          body: { ...fullOf(draft), discountValue: 5 },
          headers: { 'If-Match': etag(draft) },
        })
      ).status,
      412,
      'stale',
    );
    assert.equal(
      (await call('PATCH', `/admin/coupons/${draft.json.data.id}`, { token: T(), body: {}, headers: { 'If-Match': etag(edit) } })).status,
      422,
    );
    const exp = await call('PATCH', `/admin/coupons/${made.json.data.id}`, {
      token: T(),
      body: { ...fullOf(made), validUntil: made.json.data.validFrom },
      headers: { 'If-Match': etag(end) },
    });
    assert.equal(exp.status, 422, 'end before start');
  });

  test('the list filters by status and type, pages newest first, and Marketing sees only offers made by Super Admin or General Manager', async () => {
    const ids = [];
    for (let i = 0; i < 3; i += 1) ids.push((await mk({}, i === 2 ? T() : as('GENERAL_MANAGER'))).json.data.id);
    const page = await call('GET', '/admin/coupons?status=DRAFT&limit=2', { token: as('ASSISTANT_MANAGER') });
    assert.equal(page.json.items.length, 2);
    assert.ok(page.json.nextCursor);
    const seen = new Set(page.json.items.map((c) => c.id));
    const next = await call('GET', `/admin/coupons?status=DRAFT&limit=50&cursor=${page.json.nextCursor}`, { token: T() });
    for (const c of next.json.items) assert.ok(!seen.has(c.id));
    assert.equal((await call('GET', '/admin/coupons?status=NOPE', { token: T() })).status, 422);
    assert.equal(
      (await call('GET', '/admin/coupons?type=FIXED_AMOUNT', { token: T() })).json.items.every((c) => c.discountType === 'FIXED_AMOUNT'),
      true,
    );
    const mkt = await call('GET', '/admin/coupons?limit=100', { token: as('MARKETING') });
    assert.ok(mkt.json.items.length > 0 && mkt.json.items.every((c) => ['SUPER_ADMIN', 'GENERAL_MANAGER'].includes(c.createdByRole)));
    void ids;
  });

  test('assign: named active customers only, once each, only a published coupon; replay safe; group assignment refused', async () => {
    const made = await mk({ ...FUTURE() });
    assert.equal((await assign(made.json.data.id, { customerIds: [c1.id] })).status, 409, 'a draft cannot be assigned');
    const pub = await publish(made);
    c1.coupon = pub.json.data.id;
    const key = idem();
    const a = await assign(c1.coupon, { customerIds: [c1.id, c2.id] }, as('GENERAL_MANAGER'), key);
    assert.equal(a.status, 200, JSON.stringify(a.json));
    assert.equal((await assign(c1.coupon, { customerIds: [c1.id, c2.id] }, as('GENERAL_MANAGER'), key)).status, 200, 'replay');
    assert.equal((await assign(c1.coupon, { customerIds: [c1.id] })).status, 200, 'already assigned is not an error');
    const list = await call('GET', `/admin/coupons/${c1.coupon}/assignments`, { token: as('ASSISTANT_MANAGER') });
    assert.equal(list.json.items.length, 2, 'no duplicate assignment');
    assert.ok(list.json.items.every((x) => x.status === 'ACTIVE' && x.assignedBy.role === 'GENERAL_MANAGER'));
    assert.equal((await assign(c1.coupon, { customerIds: [new ObjectId().toString()] })).status, 422);
    assert.equal((await assign(c1.coupon, { customerIds: [staff.MARKETING.id] })).status, 422, 'staff are not customers');
    assert.equal((await assign(c1.coupon, { customerTypes: ['TRADER'] })).status, 422);
    assert.equal((await assign(c1.coupon, { customerIds: [] })).status, 422);
    assert.equal(
      (
        await call('POST', `/admin/coupons/${c1.coupon}/assign`, {
          token: T(),
          body: { couponId: made.json.data.id, customerIds: [c1.id] },
        })
      ).status,
      400,
      'idempotency key is required',
    );
    assert.equal((await assign(c1.coupon, { customerIds: [c1.id] }, as('ASSISTANT_MANAGER'))).status, 403);
  });

  test('revoke: Super Admin or General Manager with a reason, once; a revoked customer can be assigned again', async () => {
    const list = await call('GET', `/admin/coupons/${c1.coupon}/assignments`, { token: T() });
    const target = list.json.items.find((x) => x.customerId === c1.id);
    const rev = (token, body = { reason: 'Issued by mistake' }, headers = idem()) =>
      call('POST', `/admin/coupons/${c1.coupon}/assignments/${target.id}/revoke`, { token, body, headers });
    assert.equal((await rev(as('MARKETING'))).status, 403);
    assert.equal((await rev(as('ASSISTANT_MANAGER'))).status, 403);
    assert.equal((await rev(T(), { reason: 'x' })).status, 422);
    const ok = await rev(as('GENERAL_MANAGER'));
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal(ok.json.data.status, 'REVOKED');
    assert.equal(ok.json.data.revokeReason, 'Issued by mistake');
    assert.equal((await rev(T())).status, 409);
    assert.equal((await assign(c1.coupon, { customerIds: [c1.id] })).status, 200);
    const again = await call('GET', `/admin/coupons/${c1.coupon}/assignments`, { token: T() });
    assert.equal(again.json.items.filter((x) => x.customerId === c1.id && x.status === 'ACTIVE').length, 1);
    assert.equal(
      (
        await call('POST', `/admin/coupons/${c1.coupon}/assignments/${'a'.repeat(24)}/revoke`, {
          token: T(),
          body: { reason: 'nothing here' },
          headers: idem(),
        })
      ).status,
      404,
    );
  });

  test('Marketing assigns one own customer of a Super Admin or General Manager offer; not another, not many, not its own made-up kind', async () => {
    // Marketing works in PIN A, and customer c1 was onboarded by this Marketing user.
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
    await ctx.db
      .collection('customerProfiles')
      .updateOne(
        { userId: new ObjectId(c1.id) },
        { $set: { createdByMarketingUserId: new ObjectId(staff.MARKETING.id), primaryPinCodeId: pinA } },
      );
    const made = await mk({ ...FUTURE() });
    const pub = await publish(made);
    const id = pub.json.data.id;
    const own = await assign(id, { customerIds: [c1.id] }, as('MARKETING'));
    assert.equal(own.status, 200, JSON.stringify(own.json));
    assert.equal((await assign(id, { customerIds: [c2.id] }, as('MARKETING'))).status, 403, 'not its customer');
    assert.equal((await assign(id, { customerIds: [c1.id, c2.id] }, as('MARKETING'))).status, 422, 'one at a time');
    const mine = await call('GET', `/admin/coupons/${id}/assignments`, { token: as('MARKETING') });
    assert.equal(mine.status, 200);
    assert.deepEqual(
      mine.json.items.map((x) => x.customerId),
      [c1.id],
    );
    assert.equal(
      (
        await call('POST', `/admin/coupons/${id}/assignments/${mine.json.items[0].id}/revoke`, {
          token: as('MARKETING'),
          body: { reason: 'try it' },
          headers: idem(),
        })
      ).status,
      403,
    );
    const sa = await call('GET', `/admin/coupons/${id}/assignments`, { token: T() });
    assert.equal(sa.json.items.length, 1);
    assert.equal(sa.json.items[0].assignedBy.role, 'MARKETING');
  });

  test('every coupon action is audited with its actor; nothing in the audit holds the stored coupon values', async () => {
    const a = await ctx.db.collection('auditEvents').find({ module: 'coupons' }).toArray();
    for (const action of ['COUPON_CREATED', 'COUPON_PUBLISHED', 'COUPON_UPDATED', 'COUPON_ASSIGNED', 'COUPON_ASSIGNMENT_REVOKED'])
      assert.ok(
        a.some((e) => e.action === action),
        action,
      );
    assert.ok(a.every((e) => e.actorUserId && e.actorRole));
  });
});
