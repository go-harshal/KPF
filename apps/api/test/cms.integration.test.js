// CMS content (D-0133) over real HTTP against a real MongoDB replica set.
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

describe('CMS content on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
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
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-cms' });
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

  const hours = (n) => new Date(Date.now() + n * 3600e3).toISOString();
  const k = () => `page-${rand(4)}`;
  const text = (en = 'Terms of sale', hi = 'बिक्री की शर्तें') => ({ content: { en, hi } });
  const save = (key, b, role = 'GENERAL_MANAGER') => call('POST', `/admin/cms/${key}/draft`, { token: as(role), body: b });
  const pub = (key, version, b = {}, role = 'GENERAL_MANAGER') =>
    call('POST', `/admin/cms/${key}/publish`, {
      token: as(role),
      body: b,
      headers: version === undefined ? {} : { 'If-Match': `"${version}"` },
    });
  const get = (key) => call('GET', `/cms/${key}`);
  const versions = (key, q = '', role = 'ASSISTANT_MANAGER') => call('GET', `/admin/cms/${key}/versions${q}`, { token: as(role) });
  const restore = (key, b, role = 'GENERAL_MANAGER') => call('POST', `/admin/cms/${key}/restore`, { token: as(role), body: b });
  // A key with one published version; returns the key and the document version after publishing.
  const live = async (en = 'First text', hi = 'पहला पाठ') => {
    const key = k();
    assert.equal((await save(key, text(en, hi))).status, 200);
    const p = await pub(key, 1);
    assert.equal(p.status, 200, JSON.stringify(p.json));
    return { key, version: p.json.data.version, first: p.json.data };
  };

  test('a draft is saved by Super Admin and General Manager only; a new key needs no version, an existing one needs the current version; a draft is never public', async () => {
    const key = k();
    for (const role of ['ASSISTANT_MANAGER', 'MARKETING']) assert.equal((await save(key, text(), role)).status, 403, role);
    assert.equal(
      (await call('POST', `/admin/cms/${key}/draft`, { token: (await customer({ types: ['TRADER'] })).token, body: text() })).status,
      403,
    );
    assert.equal((await call('POST', `/admin/cms/${key}/draft`, { body: text() })).status, 401);
    const first = await save(key, text(), 'SUPER_ADMIN');
    assert.equal(first.status, 200, JSON.stringify(first.json));
    assert.equal(first.json.data.status, 'DRAFT');
    assert.equal(first.json.data.version, 1);
    assert.equal(first.headers.get('etag'), '"1"');
    assert.equal((await save(key, text('Changed'))).status, 422, 'expectedVersion is needed for an existing key');
    assert.equal((await save(key, { ...text('Changed'), expectedVersion: 5 })).status, 412);
    const next = await save(key, { ...text('Changed'), expectedVersion: 1 });
    assert.equal(next.json.data.version, 2);
    assert.equal(next.json.data.content.en, 'Changed');
    assert.equal((await save(k(), { ...text(), expectedVersion: 1 })).status, 412, 'a new key has no version yet');
    assert.equal((await get(key)).status, 404, 'a draft is not public');
    const noHindi = await save(k(), text('English only', ''));
    assert.equal(noHindi.json.data.missingTranslation, true);
    const bad = [
      { content: { en: '', hi: 'x' } },
      { content: { en: '   ', hi: 'x' } },
      { content: { en: 'x' } },
      { content: { en: 'x', hi: 'y', fr: 'z' } },
      { content: { en: 5, hi: 'y' } },
      { content: { en: 'a'.repeat(50001), hi: 'y' } },
      { content: { en: 'bad\u0000text', hi: 'y' } },
      { content: 'text' },
      { ...text(), colour: 'red' },
    ];
    for (const b of bad) assert.equal((await save(k(), b)).status, 422, JSON.stringify(b).slice(0, 60));
    assert.equal((await save('Bad Key!', text())).status, 404);
    assert.equal((await save('a'.repeat(65), text())).status, 404);
  });

  test('publishing makes the text public with a cache header; Hindi falls back to English; the draft is cleared; roles and versions are checked', async () => {
    const key = k();
    await save(key, text('English text', ''));
    assert.equal((await pub(key, 1, {}, 'ASSISTANT_MANAGER')).status, 403);
    assert.equal((await pub(key, 1, {}, 'MARKETING')).status, 403);
    assert.equal((await pub(key, undefined)).status, 428);
    assert.equal((await pub(key, 7)).status, 412);
    assert.equal((await pub(key, 1, { expectedVersion: 2 })).status, 422);
    const ok = await pub(key, 1, { publishNow: true, reason: 'First release' }, 'SUPER_ADMIN');
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal(ok.json.data.status, 'PUBLISHED');
    assert.equal(ok.json.data.version, 2);
    assert.ok(ok.json.data.versionId);
    const read = await get(key);
    assert.equal(read.status, 200);
    assert.equal(read.json.data.content.hi, 'English text', 'the English text stands in for the missing Hindi');
    assert.equal(read.json.data.missingTranslation, undefined, 'the public does not see the flag');
    assert.match(read.headers.get('cache-control'), /public/);
    assert.ok(read.headers.get('etag'));
    assert.equal((await pub(key, 2)).json.code, 'CMS_NO_DRAFT');
    assert.equal((await pub(k(), 1)).status, 404);
    assert.equal((await get('no-such-key')).status, 404);
    assert.equal((await get('Bad Key')).status, 404);
  });

  test('a scheduled publication goes live at its time and not before; a past time, a time beyond a year and publishNow with a time are refused', async () => {
    const { key, version } = await live('Old text');
    await save(key, { ...text('New text'), expectedVersion: version });
    assert.equal((await pub(key, version + 1, { publishAt: hours(-1) })).status, 422);
    assert.equal((await pub(key, version + 1, { publishAt: hours(24 * 400) })).status, 422);
    assert.equal((await pub(key, version + 1, { publishAt: 'soon' })).status, 422);
    assert.equal((await pub(key, version + 1, { publishAt: hours(2), publishNow: true })).status, 422);
    const sch = await pub(key, version + 1, { publishAt: hours(2) });
    assert.equal(sch.status, 200, JSON.stringify(sch.json));
    assert.equal((await get(key)).json.data.content.en, 'Old text', 'not live yet');
    await ctx.db.collection('cmsVersions').updateOne({ key, number: 2 }, { $set: { effectiveAt: new Date() } });
    assert.equal((await get(key)).json.data.content.en, 'New text');
    assert.equal((await get(key)).json.data.version, 2);
  });

  test('the version list carries the key version in its ETag even when there is no draft, so the key can be edited again', async () => {
    const { key, version } = await live('One');
    const list = await versions(key);
    assert.deepEqual(
      list.json.items.map((x) => x.status),
      ['PUBLISHED'],
    );
    assert.equal(list.headers.get('etag'), `"${version}"`);
    const next = await save(key, { ...text('Two draft'), expectedVersion: Number(etag(list).replaceAll('"', '')) });
    assert.equal(next.status, 200, JSON.stringify(next.json));
    assert.equal((await versions(key)).headers.get('etag'), etag(next));
    assert.equal((await versions(key, '', 'MARKETING')).status, 403);
  });

  test('the version list shows the draft first, then published versions newest first, with paging; Assistant Manager reads, Marketing does not', async () => {
    const { key, version } = await live('One');
    await save(key, { ...text('Two'), expectedVersion: version });
    const p2 = await pub(key, version + 1);
    const three = await save(key, { ...text('Three draft'), expectedVersion: p2.json.data.version });
    for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER'])
      assert.equal((await versions(key, '', role)).status, 200, role);
    assert.equal((await versions(key, '', 'MARKETING')).status, 403);
    assert.equal((await call('GET', `/admin/cms/${key}/versions`, { token: (await customer({ types: ['TRADER'] })).token })).status, 403);
    const all = await versions(key);
    assert.equal(all.headers.get('etag'), etag(three), 'the list carries the key version, the same one the draft save answered with');
    assert.deepEqual(
      all.json.items.map((x) => [x.status, x.content.en]),
      [
        ['DRAFT', 'Three draft'],
        ['PUBLISHED', 'Two'],
        ['PUBLISHED', 'One'],
      ],
    );
    assert.ok(all.json.items[1].versionId);
    assert.equal(all.json.items[1].version, 2, 'the number of that published version');
    const a = await versions(key, '?limit=1');
    assert.deepEqual(
      a.json.items.map((x) => x.status),
      ['DRAFT', 'PUBLISHED'],
      'the draft is extra on the first page: the limit counts published versions',
    );
    assert.ok(a.json.nextCursor);
    const b = await versions(key, `?limit=1&cursor=${a.json.nextCursor}`);
    assert.deepEqual(
      b.json.items.map((x) => x.content.en),
      ['One'],
    );
    assert.equal(b.json.nextCursor, null);
    assert.equal((await versions(k())).status, 404);
  });

  test('restore copies an old version into a new live one; another key, an unknown id, the live version and a stale version are refused; the draft is kept', async () => {
    const { key, version, first } = await live('Original');
    await save(key, { ...text('Replacement'), expectedVersion: version });
    const p = await pub(key, version + 1);
    await save(key, { ...text('Work in progress'), expectedVersion: p.json.data.version });
    const doc = p.json.data.version + 1;
    for (const role of ['ASSISTANT_MANAGER', 'MARKETING'])
      assert.equal((await restore(key, { versionId: first.versionId, expectedVersion: doc }, role)).status, 403, role);
    assert.equal((await restore(key, { versionId: 'nope', expectedVersion: doc })).status, 422);
    assert.equal((await restore(key, { versionId: String(new ObjectId()), expectedVersion: doc })).status, 422);
    assert.equal((await restore(key, { versionId: first.versionId, expectedVersion: doc + 3 })).status, 412);
    assert.equal((await restore(key, { versionId: first.versionId, expectedVersion: doc, reason: 'x' })).status, 422);
    const other = await live('Other key text');
    assert.equal((await restore(key, { versionId: other.first.versionId, expectedVersion: doc })).status, 422, 'a version of another key');
    assert.equal(
      (await restore(other.key, { versionId: other.first.versionId, expectedVersion: other.version })).json.code,
      'NOTHING_TO_CHANGE',
    );
    const ok = await restore(key, { versionId: first.versionId, expectedVersion: doc, reason: 'The new text was wrong' }, 'SUPER_ADMIN');
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal(ok.json.data.content.en, 'Original');
    assert.equal((await get(key)).json.data.content.en, 'Original');
    assert.equal((await get(key)).json.data.version, 3, 'a new version, history is kept');
    const list = await versions(key);
    assert.deepEqual(
      list.json.items.map((x) => x.content.en),
      ['Work in progress', 'Original', 'Replacement', 'Original'],
    );
    const events = await ctx.db.collection('auditEvents').find({ targetId: key }).toArray();
    assert.deepEqual(events.map((e) => e.action).sort(), [
      'CMS_DRAFT_SAVED',
      'CMS_DRAFT_SAVED',
      'CMS_DRAFT_SAVED',
      'CMS_PUBLISHED',
      'CMS_PUBLISHED',
      'CMS_RESTORED',
    ]);
    assert.ok(!JSON.stringify(events).includes('Work in progress'), 'the audit trail holds sizes, not the text');
  });

  test('at most 200 content keys can exist', async () => {
    await ctx.db.collection('cmsDocuments').deleteMany({});
    const now = new Date();
    await ctx.db.collection('cmsDocuments').insertMany(
      Array.from({ length: 200 }, (_, i) => ({
        key: `fill-${i}`,
        draft: null,
        publishedCount: 0,
        version: 1,
        createdAt: now,
        updatedAt: now,
      })),
    );
    const r = await save(k(), text());
    assert.equal(r.status, 409);
    assert.equal(r.json.code, 'CMS_KEY_LIMIT_REACHED');
    assert.equal((await save('fill-3', { ...text(), expectedVersion: 1 })).status, 200, 'existing keys still work');
    await ctx.db.collection('cmsDocuments').deleteMany({});
  });
});
