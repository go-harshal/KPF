// Catalogue units, pricing classes and categories (D-0111) over real HTTP against the composed app and a real MongoDB replica set.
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

describe('catalogue masters on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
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
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-catalogue' });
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
  const audit = (action, targetId) => ctx.db.collection('auditEvents').find({ action, targetId }).toArray();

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

  describe('units', () => {
    test('create a base unit and a derived one; the list shows both; the conversion is exact text', async () => {
      const kg = await call('POST', '/admin/catalogue/units', {
        token: as('SUPER_ADMIN'),
        body: { code: 'KG', name: bi('Kilogram'), precision: 3 },
      });
      assert.equal(kg.status, 200, JSON.stringify(kg.json));
      assert.equal(kg.json.data.isActive, true);
      assert.equal(kg.json.data.baseUnitCode, undefined);
      const g = await call('POST', '/admin/catalogue/units', {
        token: as('GENERAL_MANAGER'),
        body: { code: 'G', name: bi('Gram'), precision: 0, baseUnitCode: 'KG', conversionFactor: '0.001' },
      });
      assert.equal(g.status, 200, JSON.stringify(g.json));
      assert.equal(g.json.data.conversionFactor, '0.001');
      const list = await call('GET', '/admin/catalogue/units', { token: as('ASSISTANT_MANAGER') });
      assert.deepEqual(
        list.json.items.map((u) => u.code),
        ['KG', 'G'],
      );
      assert.equal((await audit('catalogue.unit.create', kg.json.data.id)).length, 1);
    });

    test('refused: duplicate code, bad code, one half of a conversion, a missing or derived base, zero factor, wrong role', async () => {
      const t = as('SUPER_ADMIN');
      const post = (body, token = t) => call('POST', '/admin/catalogue/units', { token, body });
      assert.equal((await post({ code: 'KG', name: bi('Again'), precision: 1 })).status, 409);
      for (const bad of [
        { code: 'kg', name: bi('x'), precision: 1 },
        { code: 'ABC', name: bi('x'), precision: 7 },
        { code: 'ABC', name: { en: 'only english', hi: ' ' }, precision: 1 },
        { code: 'ABC', name: bi('x'), precision: 1, baseUnitCode: 'KG' },
        { code: 'ABC', name: bi('x'), precision: 1, baseUnitCode: 'NOPE', conversionFactor: '2' },
        { code: 'ABC', name: bi('x'), precision: 1, baseUnitCode: 'G', conversionFactor: '2' },
        { code: 'ABC', name: bi('x'), precision: 1, baseUnitCode: 'KG', conversionFactor: '0' },
        { code: 'ABC', name: bi('x'), precision: 1, baseUnitCode: 'ABC', conversionFactor: '2' },
      ])
        assert.equal((await post(bad)).status, 422, JSON.stringify(bad));
      assert.equal((await post({ code: 'XYZ', name: bi('x'), precision: 1 }, as('ASSISTANT_MANAGER'))).status, 403);
      assert.equal((await post({ code: 'XYZ', name: bi('x'), precision: 1 }, as('MARKETING'))).status, 403);
      assert.equal((await call('POST', '/admin/catalogue/units', { body: { code: 'XYZ', name: bi('x'), precision: 1 } })).status, 401);
    });

    test('edit: name, precision and activity change; the code and the conversion never do; If-Match is required and checked', async () => {
      const list = await call('GET', '/admin/catalogue/units', { token: as('SUPER_ADMIN') });
      const g = list.json.items.find((u) => u.code === 'G');
      const url = `/admin/catalogue/units/${g.id}`;
      assert.equal(g.version, 1, 'the unit read carries the version an edit needs as If-Match');
      const body = { code: 'G', name: bi('Gram (g)'), precision: 1, baseUnitCode: 'KG', conversionFactor: '0.001', isActive: true };
      const probe = await call('PATCH', url, { token: as('SUPER_ADMIN'), body, headers: { 'If-Match': '"1"' } });
      assert.equal(probe.status, 200, JSON.stringify(probe.json));
      assert.equal(probe.json.data.precision, 1);
      assert.equal((await call('PATCH', url, { token: as('SUPER_ADMIN'), body })).status, 428);
      assert.equal(
        (await call('PATCH', url, { token: as('SUPER_ADMIN'), body, headers: { 'If-Match': '"1"' } })).status,
        412,
        'version 1 is stale now',
      );
      for (const bad of [
        { ...body, code: 'GM' },
        { ...body, conversionFactor: '0.002' },
        { ...body, baseUnitCode: undefined, conversionFactor: undefined },
      ])
        assert.equal((await call('PATCH', url, { token: as('SUPER_ADMIN'), body: bad, headers: hdr(probe) })).status, 422);
      assert.equal((await call('PATCH', url, { token: as('ASSISTANT_MANAGER'), body, headers: hdr(probe) })).status, 403);
      assert.equal(
        (
          await call('PATCH', `/admin/catalogue/units/${'f'.repeat(24)}`, {
            token: as('SUPER_ADMIN'),
            body,
            headers: { 'If-Match': '"1"' },
          })
        ).status,
        404,
      );
      const off = await call('PATCH', url, { token: as('GENERAL_MANAGER'), body: { ...body, isActive: false }, headers: hdr(probe) });
      assert.equal(off.json.data.isActive, false);
      const inactive = await call('GET', '/admin/catalogue/units?status=INACTIVE', { token: as('SUPER_ADMIN') });
      assert.deepEqual(
        inactive.json.items.map((u) => u.code),
        ['G'],
      );
      assert.equal((await call('GET', '/admin/catalogue/units?status=WHAT', { token: as('SUPER_ADMIN') })).status, 422);
    });
  });

  describe('pricing classes', () => {
    test('create, list, edit with a version; the code is fixed; duplicates and bad codes are refused', async () => {
      const t = as('GENERAL_MANAGER');
      const made = await call('POST', '/admin/pricing/classes', {
        token: t,
        body: { code: 'WHOLESALE', name: bi('Wholesale'), status: 'ACTIVE' },
      });
      assert.equal(made.status, 200, JSON.stringify(made.json));
      assert.equal(made.json.data.version, 1);
      assert.equal(
        (await call('POST', '/admin/pricing/classes', { token: t, body: { code: 'WHOLESALE', name: bi('Again'), status: 'ACTIVE' } }))
          .status,
        409,
      );
      assert.equal(
        (await call('POST', '/admin/pricing/classes', { token: t, body: { code: 'w', name: bi('x'), status: 'ACTIVE' } })).status,
        422,
      );
      const url = `/admin/pricing/classes/${made.json.data.id}`;
      const edited = await call('PATCH', url, {
        token: t,
        body: { code: 'WHOLESALE', name: bi('Wholesale rate'), status: 'INACTIVE', description: bi('Large buyers') },
        headers: hdr(made),
      });
      assert.equal(edited.status, 200, JSON.stringify(edited.json));
      assert.equal(edited.json.data.status, 'INACTIVE');
      assert.equal(edited.json.data.version, 2);
      assert.equal(
        (await call('PATCH', url, { token: t, body: { code: 'OTHER', name: bi('x'), status: 'ACTIVE' }, headers: hdr(edited) })).status,
        422,
      );
      assert.equal(
        (
          await call('PATCH', url, {
            token: t,
            body: { code: 'WHOLESALE', name: bi('x'), status: 'ACTIVE', expectedVersion: 9 },
            headers: hdr(edited),
          })
        ).status,
        422,
      );
      assert.equal(
        (await call('PATCH', url, { token: t, body: { code: 'WHOLESALE', name: bi('x'), status: 'ACTIVE' }, headers: hdr(made) })).status,
        412,
      );
      const seen = await call('GET', '/admin/pricing/classes', { token: as('ASSISTANT_MANAGER') });
      assert.equal(seen.json.items.length, 1);
      assert.equal((await call('GET', '/admin/pricing/classes', { token: as('MARKETING') })).status, 403);
    });
  });

  describe('categories', () => {
    let root;
    let child;
    test('create a draft root and a sub-category; a sub-category of a sub-category and a missing parent are refused', async () => {
      const t = as('SUPER_ADMIN');
      root = await call('POST', '/admin/catalogue/categories', {
        token: t,
        body: { code: 'LIVE-BIRDS', name: bi('Live birds'), sortOrder: 10 },
      });
      assert.equal(root.status, 201, JSON.stringify(root.json));
      assert.equal(root.json.data.status, 'DRAFT');
      child = await call('POST', '/admin/catalogue/categories', {
        token: t,
        body: { code: 'BROILER', name: bi('Broiler'), parentId: root.json.data.id },
      });
      assert.equal(child.status, 201, JSON.stringify(child.json));
      assert.equal(child.json.data.parentId, root.json.data.id);
      const deeper = await call('POST', '/admin/catalogue/categories', {
        token: t,
        body: { code: 'DEEP', name: bi('Deep'), parentId: child.json.data.id },
      });
      assert.equal(deeper.status, 422);
      assert.equal(
        (
          await call('POST', '/admin/catalogue/categories', {
            token: t,
            body: { code: 'LOST', name: bi('Lost'), parentId: 'f'.repeat(24) },
          })
        ).status,
        422,
      );
      assert.equal(
        (await call('POST', '/admin/catalogue/categories', { token: t, body: { code: 'LIVE-BIRDS', name: bi('Dup') } })).status,
        409,
      );
      assert.equal(
        (await call('POST', '/admin/catalogue/categories', { token: t, body: { code: 'OFF', name: bi('Off'), isActive: false } })).status,
        422,
      );
      assert.equal(
        (await call('POST', '/admin/catalogue/categories', { token: as('ASSISTANT_MANAGER'), body: { code: 'NOPE', name: bi('No') } }))
          .status,
        403,
      );
    });

    test('publish needs a published parent and "publish now" or a time within a year; a second publish is 409', async () => {
      const t = as('SUPER_ADMIN');
      const childUrl = `/admin/catalogue/categories/${child.json.data.id}/publish`;
      assert.equal(
        (await call('POST', childUrl, { token: t, body: { publishNow: true }, headers: hdr(child) })).status,
        409,
        'parent is not published',
      );
      const rootUrl = `/admin/catalogue/categories/${root.json.data.id}/publish`;
      assert.equal((await call('POST', rootUrl, { token: t, body: {}, headers: hdr(root) })).status, 422);
      assert.equal(
        (await call('POST', rootUrl, { token: t, body: { publishAt: '2030-01-01T00:00:00Z' }, headers: hdr(root) })).status,
        422,
      );
      assert.equal((await call('POST', rootUrl, { token: t, body: { publishNow: true } })).status, 428);
      const pub = await call('POST', rootUrl, { token: t, body: { publishNow: true, reason: 'ready' }, headers: hdr(root) });
      assert.equal(pub.status, 200, JSON.stringify(pub.json));
      assert.equal(pub.json.data.status, 'PUBLISHED');
      assert.ok(pub.json.data.publishedAt);
      assert.equal((await call('POST', rootUrl, { token: t, body: { publishNow: true }, headers: hdr(pub) })).status, 409);
      const kid = await call('POST', childUrl, { token: t, body: { publishNow: true }, headers: hdr(child) });
      assert.equal(kid.status, 200, JSON.stringify(kid.json));
      root.json.data = pub.json.data;
      root.headers = pub.headers;
      child.headers = kid.headers;
    });

    test('edit: the code is fixed, status moves only by publish and archive, a stale version is 412', async () => {
      const t = as('GENERAL_MANAGER');
      const url = `/admin/catalogue/categories/${root.json.data.id}`;
      const body = { code: 'LIVE-BIRDS', name: bi('Live birds (all)'), sortOrder: 5 };
      assert.equal((await call('PATCH', url, { token: t, body: { ...body, code: 'X-BIRDS' }, headers: hdr(root) })).status, 422);
      assert.equal((await call('PATCH', url, { token: t, body: { ...body, isActive: false }, headers: hdr(root) })).status, 422);
      assert.equal(
        (await call('PATCH', url, { token: t, body: { ...body, parentId: child.json.data.id }, headers: hdr(root) })).status,
        422,
        'a category with sub-categories cannot move under another',
      );
      const ok = await call('PATCH', url, { token: t, body: { ...body, isActive: true }, headers: hdr(root) });
      assert.equal(ok.status, 200, JSON.stringify(ok.json));
      // a published category keeps its live values until the change is published (D-0275)
      assert.notEqual(ok.json.data.sortOrder, 5);
      assert.equal(ok.json.data.pendingChanges.content.sortOrder, 5);
      assert.equal(ok.json.data.status, 'PUBLISHED');
      assert.equal((await call('PATCH', url, { token: t, body, headers: hdr(root) })).status, 412);
      const live = await call('POST', `${url}/publish`, { token: t, body: { publishNow: true }, headers: hdr(ok) });
      assert.equal(live.status, 200, JSON.stringify(live.json));
      assert.equal(live.json.data.sortOrder, 5);
      const read = await call('GET', url, { token: as('ASSISTANT_MANAGER') });
      assert.equal(read.json.data.name.en, 'Live birds (all)');
      assert.equal(etag(read), `"${read.json.data.version}"`);
      root.headers = read.headers;
      root.json.data = read.json.data;
    });

    test('archive: a category with active sub-categories stays; archiving the sub-category first lets the parent go; the list filters by status', async () => {
      const t = as('SUPER_ADMIN');
      const rootUrl = `/admin/catalogue/categories/${root.json.data.id}/archive`;
      const childUrl = `/admin/catalogue/categories/${child.json.data.id}/archive`;
      assert.equal((await call('POST', rootUrl, { token: t, body: { expectedVersion: root.json.data.version } })).status, 409);
      assert.equal((await call('POST', childUrl, { token: t, body: { expectedVersion: 99 } })).status, 412);
      assert.equal((await call('POST', childUrl, { token: as('MARKETING'), body: { expectedVersion: 2 } })).status, 403);
      const kid = await call('GET', `/admin/catalogue/categories/${child.json.data.id}`, { token: t });
      const off = await call('POST', childUrl, { token: t, body: { expectedVersion: kid.json.data.version, reason: 'discontinued' } });
      assert.equal(off.status, 200, JSON.stringify(off.json));
      assert.equal(off.json.data.status, 'INACTIVE');
      assert.equal(
        (await call('POST', childUrl, { token: t, body: { expectedVersion: off.json.data.version } })).status,
        409,
        'already inactive',
      );
      const rootNow = await call('GET', `/admin/catalogue/categories/${root.json.data.id}`, { token: t });
      const gone = await call('POST', rootUrl, { token: t, body: { expectedVersion: rootNow.json.data.version } });
      assert.equal(gone.status, 200, JSON.stringify(gone.json));
      const inactive = await call('GET', '/admin/catalogue/categories?status=INACTIVE', { token: t });
      assert.equal(inactive.json.items.length, 2);
      assert.equal((await call('GET', '/admin/catalogue/categories?status=NOPE', { token: t })).status, 422);
      assert.equal((await audit('catalogue.category.archive', child.json.data.id)).length, 1);
    });
  });

  describe('products and variants (D-0112)', () => {
    let unit;
    let cat;
    let draftCat;
    let pin;
    let image;
    let product;
    const T = () => as('SUPER_ADMIN');
    const base = (over = {}) => ({
      sku: 'BROILER-LIVE',
      name: bi('Live broiler'),
      categoryId: cat,
      unitId: unit,
      visibility: 'VISIBLE',
      serviceability: { pinCodeIds: [], customerTypes: [] },
      ...over,
    });
    before(async () => {
      const u = await call('POST', '/admin/catalogue/units', { token: T(), body: { code: 'BIRD', name: bi('Bird'), precision: 0 } });
      unit = u.json.data.id;
      const c = await call('POST', '/admin/catalogue/categories', { token: T(), body: { code: 'POULTRY', name: bi('Poultry') } });
      cat = c.json.data.id;
      const d = await call('POST', '/admin/catalogue/categories', { token: T(), body: { code: 'DRAFT-CAT', name: bi('Not published') } });
      draftCat = d.json.data.id;
      await call('POST', `/admin/catalogue/categories/${cat}/publish`, { token: T(), body: { publishNow: true }, headers: hdr(c) });
      pin = new ObjectId();
      const now = new Date();
      await ctx.db.collection('geoNodes').insertOne({
        _id: pin,
        type: 'PIN_CODE',
        code: '777777',
        parentId: new ObjectId(),
        nameEn: 'Test PIN',
        nameHi: 'पिन',
        active: true,
        sortOrder: 0,
        version: 1,
        createdAt: now,
        updatedAt: now,
      });
      image = new ObjectId();
      await ctx.db.collection('fileAssets').insertOne({
        _id: image,
        ownerId: new ObjectId(staff.SUPER_ADMIN.id),
        ownerType: 'MANAGEMENT',
        purpose: 'PRODUCT_IMAGE',
        displayName: 'bird.jpg',
        declaredType: 'image/jpeg',
        declaredSize: 1000,
        maxBytes: 5000000,
        status: 'AVAILABLE',
        tokenHash: 'a'.repeat(64),
        expiresAt: now,
        createdAt: now,
        updatedAt: now,
      });
    });

    test('create a draft with variants but without any tax value; the SKU is unique; links must exist; roles', async () => {
      const made = await call('POST', '/admin/catalogue/products', {
        token: as('GENERAL_MANAGER'),
        body: base({
          variantDefinitions: [
            { code: 'SMALL', name: bi('Small') },
            { code: 'LARGE', name: bi('Large') },
          ],
        }),
      });
      assert.equal(made.status, 201, JSON.stringify(made.json));
      product = made;
      assert.equal(made.json.data.status, 'DRAFT');
      assert.equal(made.json.data.unitCode, 'BIRD');
      assert.equal(made.json.data.taxCode, undefined, 'no tax code is assumed');
      assert.equal(made.json.data.variants.length, 2);
      // PRD 10.6: tax code and rate are the Super Admin's, on a new product and on an existing one
      for (const tax of [{ taxCode: '0105' }, { gstRateBps: 500 }]) {
        const create = { token: as('GENERAL_MANAGER'), body: base({ sku: 'GM-TAX', ...tax }) };
        const refused = await call('POST', '/admin/catalogue/products', create);
        assert.deepEqual([refused.status, refused.json.code], [403, 'TAX_NEEDS_SUPER_ADMIN']);
        const change = { token: as('GENERAL_MANAGER'), body: base(tax), headers: hdr(made) };
        const patched = await call('PATCH', `/admin/catalogue/products/${made.json.data.id}`, change);
        assert.deepEqual([patched.status, patched.json.code], [403, 'TAX_NEEDS_SUPER_ADMIN']);
      }
      assert.equal((await call('POST', '/admin/catalogue/products', { token: T(), body: base() })).status, 409);
      for (const bad of [
        base({ sku: 'bad sku' }),
        base({ sku: 'NEW-1', categoryId: 'f'.repeat(24) }),
        base({ sku: 'NEW-2', unitId: 'f'.repeat(24) }),
        base({ sku: 'NEW-3', serviceability: { pinCodeIds: ['f'.repeat(24)], customerTypes: [] } }),
        base({ sku: 'NEW-4', serviceability: { pinCodeIds: [], customerTypes: ['KING'] } }),
        base({ sku: 'NEW-5', imageAssetIds: ['f'.repeat(24)] }),
        base({ sku: 'NEW-6', taxCode: '12' }),
        base({
          sku: 'NEW-7',
          variantDefinitions: [
            { code: 'A', name: bi('a') },
            { code: 'A', name: bi('b') },
          ],
        }),
      ])
        assert.equal(
          (await call('POST', '/admin/catalogue/products', { token: T(), body: bad })).status,
          422,
          JSON.stringify(bad).slice(0, 80),
        );
      assert.equal(
        (await call('POST', '/admin/catalogue/products', { token: as('ASSISTANT_MANAGER'), body: base({ sku: 'X1' }) })).status,
        403,
      );
      assert.equal((await call('POST', '/admin/catalogue/products', { token: as('MARKETING'), body: base({ sku: 'X1' }) })).status, 403);
      assert.equal((await audit('catalogue.product.create', made.json.data.id)).length, 1);
    });

    test('publishing is blocked, with every reason listed, until the owner data and links are in', async () => {
      const url = `/admin/catalogue/products/${product.json.data.id}/publish`;
      const blocked = await call('POST', url, { token: T(), body: { publishNow: true }, headers: hdr(product) });
      assert.equal(blocked.status, 409, JSON.stringify(blocked.json));
      const reasons = JSON.stringify(blocked.json);
      for (const r of ['TAX_CODE_MISSING', 'GST_RATE_MISSING', 'NO_CUSTOMER_TYPE', 'NO_PIN_CODE']) assert.ok(reasons.includes(r), r);
      assert.equal(reasons.includes('CATEGORY_NOT_PUBLISHED'), false);
      assert.equal((await call('POST', url, { token: T(), body: {}, headers: hdr(product) })).status, 422);
      assert.equal((await call('POST', url, { token: T(), body: { publishNow: true } })).status, 428);
    });

    test('edit with a version, then publish; a published product keeps what publishing needs; unpublish and archive', async () => {
      const url = `/admin/catalogue/products/${product.json.data.id}`;
      const full = base({
        taxCode: '0105',
        gstRateBps: 0,
        imageAssetIds: [String(image)],
        serviceability: { pinCodeIds: [String(pin)], customerTypes: ['TRADER', 'RESTAURANT'] },
        storageInstructions: bi('Keep ventilated'),
      });
      assert.equal((await call('PATCH', url, { token: T(), body: full })).status, 428);
      assert.equal(
        (await call('PATCH', url, { token: T(), body: { ...full, sku: 'OTHER-SKU' }, headers: hdr(product) })).status,
        422,
        'the SKU is fixed',
      );
      assert.equal(
        (
          await call('PATCH', url, {
            token: T(),
            body: { ...full, variantDefinitions: [{ code: 'Z', name: bi('z') }] },
            headers: hdr(product),
          })
        ).status,
        422,
      );
      assert.equal((await call('PATCH', url, { token: as('ASSISTANT_MANAGER'), body: full, headers: hdr(product) })).status, 403);
      const edited = await call('PATCH', url, { token: T(), body: full, headers: hdr(product) });
      assert.equal(edited.status, 200, JSON.stringify(edited.json));
      assert.equal(edited.json.data.taxCode, '0105');
      assert.equal(edited.json.data.version, 2);
      // the staff read carries what an edit has to send back (a rate of 0 is a value, not "missing")
      assert.equal(edited.json.data.gstRateBps, 0);
      assert.equal(edited.json.data.unitId, String(unit));
      const read = await call('GET', url, { token: as('ASSISTANT_MANAGER') });
      assert.equal(read.json.data.gstRateBps, 0);
      assert.equal(read.json.data.unitId, String(unit));
      assert.equal((await call('PATCH', url, { token: T(), body: full, headers: hdr(product) })).status, 412);
      // a draft category blocks publication
      const moved = await call('PATCH', url, { token: T(), body: { ...full, categoryId: draftCat }, headers: hdr(edited) });
      assert.equal(moved.status, 200);
      const stillBlocked = await call('POST', `${url}/publish`, { token: T(), body: { publishNow: true }, headers: hdr(moved) });
      assert.equal(stillBlocked.status, 409);
      assert.ok(JSON.stringify(stillBlocked.json).includes('CATEGORY_NOT_PUBLISHED'));
      const back = await call('PATCH', url, { token: T(), body: full, headers: hdr(moved) });
      const pub = await call('POST', `${url}/publish`, { token: T(), body: { publishNow: true, reason: 'launch' }, headers: hdr(back) });
      assert.equal(pub.status, 200, JSON.stringify(pub.json));
      assert.equal(pub.json.data.status, 'PUBLISHED');
      assert.ok(pub.json.data.publishedAt);
      assert.equal(
        (await call('POST', `${url}/publish`, { token: T(), body: { publishNow: true }, headers: hdr(pub) })).status,
        409,
        'already published',
      );
      // a published product cannot lose its tax code or its served PIN codes
      const noTax = { ...full };
      delete noTax.taxCode;
      assert.equal((await call('PATCH', url, { token: T(), body: noTax, headers: hdr(pub) })).status, 409);
      assert.equal(
        (
          await call('PATCH', url, {
            token: T(),
            body: { ...full, serviceability: { pinCodeIds: [], customerTypes: ['TRADER'] } },
            headers: hdr(pub),
          })
        ).status,
        409,
      );
      const held = await call('PATCH', url, { token: T(), body: { ...full, visibility: 'HIDDEN' }, headers: hdr(pub) });
      assert.equal(held.status, 200);
      assert.equal(held.json.data.visibility, 'VISIBLE', 'a change to a published product waits (D-0275)');
      assert.equal((await call('POST', `${url}/publish`, { token: T(), body: { publishNow: true }, headers: hdr(held) })).status, 200);
      const cur = await call('GET', url, { token: as('ASSISTANT_MANAGER') });
      assert.equal(cur.json.data.visibility, 'HIDDEN');
      // the category and the unit cannot be switched off under a live product
      const catNow = await call('GET', `/admin/catalogue/categories/${cat}`, { token: T() });
      assert.equal(
        (
          await call('POST', `/admin/catalogue/categories/${cat}/archive`, {
            token: T(),
            body: { expectedVersion: catNow.json.data.version },
          })
        ).status,
        409,
      );
      const unitList = await call('GET', '/admin/catalogue/units', { token: T() });
      const u = unitList.json.items.find((x) => x.code === 'BIRD');
      const offUnit = await call('PATCH', `/admin/catalogue/units/${u.id}`, {
        token: T(),
        body: { code: 'BIRD', name: bi('Bird'), precision: 0, isActive: false },
        headers: { 'If-Match': '"1"' },
      });
      assert.equal(offUnit.status, 409);
      // unpublish, then archive; an archived product is read-only
      const un = await call('POST', `${url}/unpublish`, {
        token: T(),
        body: { expectedVersion: cur.json.data.version, reason: 'stock issue' },
      });
      assert.equal(un.status, 200, JSON.stringify(un.json));
      assert.equal(un.json.data.status, 'DRAFT');
      assert.equal((await call('POST', `${url}/unpublish`, { token: T(), body: { expectedVersion: un.json.data.version } })).status, 409);
      assert.equal((await call('POST', `${url}/archive`, { token: T(), body: { expectedVersion: 1 } })).status, 412);
      const ar = await call('POST', `${url}/archive`, {
        token: T(),
        body: { expectedVersion: un.json.data.version, reason: 'discontinued' },
      });
      assert.equal(ar.json.data.status, 'ARCHIVED');
      assert.equal((await call('PATCH', url, { token: T(), body: full, headers: hdr(ar) })).status, 409);
      assert.equal((await audit('catalogue.product.publish', product.json.data.id)).length, 2);
      product = ar;
    });

    test('variants: add, update by code, deactivate, never remove; a published product keeps one active variant; expectedVersion is required', async () => {
      const made = await call('POST', '/admin/catalogue/products', {
        token: T(),
        body: base({ sku: 'LAYER-LIVE', name: bi('Live layer') }),
      });
      assert.equal(made.status, 201);
      const url = `/admin/catalogue/products/${made.json.data.id}/variants`;
      const v = made.json.data.version;
      assert.equal(
        (await call('POST', url, { token: T(), body: { variants: [{ code: 'A', name: bi('A'), isActive: true }] } })).status,
        428,
      );
      assert.equal((await call('POST', url, { token: T(), body: { variants: [], expectedVersion: v } })).status, 422);
      assert.equal(
        (
          await call('POST', url, {
            token: as('MARKETING'),
            body: { variants: [{ code: 'A', name: bi('A'), isActive: true }], expectedVersion: v },
          })
        ).status,
        403,
      );
      const added = await call('POST', url, {
        token: T(),
        body: {
          variants: [
            { code: 'A', name: bi('Alpha'), isActive: true },
            {
              code: 'B',
              name: bi('Beta'),
              attributes: { weight: 'above 2 kg' },
              attributesHi: { weight: { name: 'वज़न', value: '2 किलो से ऊपर' } },
              isActive: true,
            },
          ],
          expectedVersion: v,
        },
      });
      assert.equal(added.status, 200, JSON.stringify(added.json));
      assert.deepEqual(
        added.json.data.variants.map((x) => x.code),
        ['A', 'B'],
      );
      assert.deepEqual(
        added.json.data.variants.map((x) => x.isActive),
        [true, true],
      );
      const idA = added.json.data.variants[0].id;
      const again = await call('POST', url, {
        token: T(),
        body: { variants: [{ code: 'A', name: bi('Alpha two'), isActive: false }], expectedVersion: added.json.data.version },
      });
      assert.equal(again.json.data.variants.length, 2, 'nothing is removed');
      assert.equal(again.json.data.variants.find((x) => x.code === 'A').isActive, false, 'the read shows a switched-off variant');
      assert.equal(again.json.data.variants[0].id, idA, 'the variant keeps its id');
      assert.equal(again.json.data.variants[0].name.en, 'Alpha two');
      assert.equal(
        (await call('POST', url, { token: T(), body: { variants: [{ code: 'C', name: bi('c'), isActive: true }], expectedVersion: 1 } }))
          .status,
        412,
      );
    });

    test('list: filters by status, visibility and category; the page envelope; a bad filter is 422', async () => {
      const all = await call('GET', '/admin/catalogue/products', { token: as('ASSISTANT_MANAGER') });
      assert.equal(all.status, 200);
      assert.equal(all.json.items.length, 2);
      assert.equal((await call('GET', '/admin/catalogue/products?status=ARCHIVED', { token: T() })).json.items.length, 1);
      assert.equal((await call('GET', `/admin/catalogue/products?categoryId=${draftCat}`, { token: T() })).json.items.length, 0);
      assert.equal(
        (await call('GET', '/admin/catalogue/products?visibility=HIDDEN', { token: T() })).json.items.length,
        1,
        'the archived product was hidden before it was archived',
      );
      const paged = await call('GET', '/admin/catalogue/products?limit=1', { token: T() });
      assert.equal(paged.json.items.length, 1);
      assert.ok(paged.json.nextCursor);
      assert.equal(
        (await call('GET', `/admin/catalogue/products?limit=1&cursor=${paged.json.nextCursor}`, { token: T() })).json.items.length,
        1,
      );
      assert.equal((await call('GET', '/admin/catalogue/products?status=LIVE', { token: T() })).status, 422);
      assert.equal((await call('GET', '/admin/catalogue/products', { token: as('MARKETING') })).status, 403);
      assert.equal((await call('GET', `/admin/catalogue/products/not-an-id`, { token: T() })).status, 404);
    });
  });

  describe('price rules and history (D-0113)', () => {
    let unit;
    let otherUnit;
    let pin;
    let otherPin;
    let klass;
    let inactiveClass;
    let withRate; // a product that carries a GST rate (a TEST FIXTURE value, not a real rate)
    let noRate; // a product with no GST rate
    let category;
    const T = () => as('SUPER_ADMIN');
    const t0 = Date.now();
    const day = (n) => new Date(t0 + n * 86400000).toISOString();
    const rule = (over = {}) => ({
      productId: withRate,
      customerType: 'TRADER',
      pinCodeId: pin,
      pricingClassId: klass,
      unitCode: 'KGX',
      unitPricePaise: 15000,
      effectiveFrom: day(10),
      ...over,
    });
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
      return String(id);
    };
    const productWith = async (sku, extra) => {
      const r = await call('POST', '/admin/catalogue/products', {
        token: T(),
        body: {
          sku,
          name: bi(sku),
          categoryId: category,
          unitId: unit,
          visibility: 'VISIBLE',
          serviceability: { pinCodeIds: [pin], customerTypes: ['TRADER', 'RESTAURANT'] },
          variantDefinitions: [{ code: 'BIG', name: bi('Big') }],
          ...extra,
        },
      });
      assert.equal(r.status, 201, JSON.stringify(r.json));
      return r.json.data;
    };
    before(async () => {
      unit = (await call('POST', '/admin/catalogue/units', { token: T(), body: { code: 'KGX', name: bi('Kg'), precision: 3 } })).json.data
        .id;
      otherUnit = (await call('POST', '/admin/catalogue/units', { token: T(), body: { code: 'NOSX', name: bi('Nos'), precision: 0 } })).json
        .data.id;
      assert.ok(otherUnit);
      category = (await call('POST', '/admin/catalogue/categories', { token: T(), body: { code: 'PRICED', name: bi('Priced') } })).json.data
        .id;
      pin = await geoPin('888881');
      otherPin = await geoPin('888882');
      klass = (
        await call('POST', '/admin/pricing/classes', { token: T(), body: { code: 'PRICEX-A', name: bi('Wholesale'), status: 'ACTIVE' } })
      ).json.data.id;
      inactiveClass = (
        await call('POST', '/admin/pricing/classes', { token: T(), body: { code: 'PRICEX-OLD', name: bi('Old'), status: 'INACTIVE' } })
      ).json.data.id;
      const rated = await productWith('PRICED-RATED', { taxCode: '0207', gstRateBps: 500 });
      withRate = rated.id;
      noRate = (await productWith('PRICED-UNRATED', {})).id;
    });

    test('create a draft rule: links must fit, no per-gram or tax-exclusive price, roles, history and audit', async () => {
      const made = await call('POST', '/admin/pricing/rules', { token: as('GENERAL_MANAGER'), body: rule() });
      assert.equal(made.status, 200, JSON.stringify(made.json));
      assert.equal(made.json.data.status, 'DRAFT');
      assert.equal(made.json.data.unitPricePaise, 15000);
      assert.equal(made.json.data.taxInclusive, undefined, 'the contract resource has no such field');
      const noClass = await call('POST', '/admin/pricing/rules', { token: T(), body: { ...rule(), pricingClassId: undefined } });
      assert.equal(noClass.status, 200, JSON.stringify(noClass.json));
      assert.equal(noClass.json.data.pricingClassId, undefined, 'a class is optional (contract v1.1)');
      assert.ok(etag(made));
      for (const [over, reason] of [
        [{ unitCode: 'NOSX' }, 'UNIT_DIFFERS_FROM_PRODUCT'],
        [{ pinCodeId: otherPin }, 'PRODUCT_DOES_NOT_SERVE_THIS_PIN_CODE'],
        [{ customerType: 'CUSTOMER' }, 'PRODUCT_DOES_NOT_SERVE_THIS_CUSTOMER_TYPE'],
        [{ pricingClassId: String(new ObjectId()) }, 'PRICING_CLASS_NOT_FOUND_OR_INACTIVE'],
        [{ pricingClassId: inactiveClass }, 'PRICING_CLASS_NOT_FOUND_OR_INACTIVE'],
        [{ variantId: String(new ObjectId()) }, 'VARIANT_NOT_FOUND_OR_INACTIVE'],
        [{ productId: String(new ObjectId()) }, 'PRODUCT_NOT_FOUND'],
        [{ perGramPricePaise: 5 }, 'PER_GRAM_PRICING_NOT_BUILT'],
        [{ unitPricePaise: 0 }, 'PRICE_RANGE'],
      ]) {
        const r = await call('POST', '/admin/pricing/rules', { token: T(), body: rule(over) });
        assert.equal(r.status, 422, JSON.stringify([over, r.json]));
        if (reason) assert.ok(JSON.stringify(r.json).includes(reason), JSON.stringify([reason, r.json]));
      }
      for (const role of ['ASSISTANT_MANAGER', 'MARKETING'])
        assert.equal((await call('POST', '/admin/pricing/rules', { token: as(role), body: rule() })).status, 403, role);
      assert.equal((await audit('pricing.rule.create', made.json.data.id)).length, 1);
      const hist = await ctx.db
        .collection('priceHistory')
        .find({ ruleId: new ObjectId(made.json.data.id) })
        .toArray();
      assert.deepEqual(
        hist.map((h) => h.action),
        ['CREATE'],
      );
    });

    test('edit a draft with If-Match; stale and missing versions are refused; slabs are stored exactly', async () => {
      const made = await call('POST', '/admin/pricing/rules', { token: T(), body: rule({ customerType: 'RESTAURANT' }) });
      const id = made.json.data.id;
      const slabs = [
        { minimumQuantity: '1', maximumQuantity: '10', unitPricePaise: 15000 },
        { minimumQuantity: '10', unitPricePaise: 14000 },
      ];
      const { unitPricePaise: _drop, ...noFlat } = rule({ customerType: 'RESTAURANT', quantitySlabs: slabs });
      void _drop;
      const edit = await call('PATCH', `/admin/pricing/rules/${id}`, { token: T(), body: noFlat, headers: hdr(made) });
      assert.equal(edit.status, 200, JSON.stringify(edit.json));
      assert.equal(edit.json.data.unitPricePaise, undefined);
      assert.deepEqual(edit.json.data.quantitySlabs, slabs);
      assert.equal(edit.json.data.version, 2);
      assert.equal((await call('PATCH', `/admin/pricing/rules/${id}`, { token: T(), body: noFlat, headers: hdr(made) })).status, 412);
      assert.equal((await call('PATCH', `/admin/pricing/rules/${id}`, { token: T(), body: noFlat })).status, 428);
      assert.equal(
        (await call('PATCH', `/admin/pricing/rules/${new ObjectId()}`, { token: T(), body: noFlat, headers: { 'If-Match': '"1"' } }))
          .status,
        404,
      );
      const gap = [
        { minimumQuantity: '1', maximumQuantity: '10', unitPricePaise: 1 },
        { minimumQuantity: '11', unitPricePaise: 1 },
      ];
      const bad = await call('PATCH', `/admin/pricing/rules/${id}`, {
        token: T(),
        body: { ...noFlat, quantitySlabs: gap },
        headers: hdr(edit),
      });
      assert.equal(bad.status, 422);
      assert.ok(JSON.stringify(bad.json).includes('SLABS_MUST_TOUCH'));
    });

    test('publish is blocked with every reason; an overlap is refused; touching windows are allowed; scheduling is refused', async () => {
      const unrated = await call('POST', '/admin/pricing/rules', { token: T(), body: rule({ productId: noRate }) });
      const blocked = await call('POST', `/admin/pricing/rules/${unrated.json.data.id}/publish`, {
        token: T(),
        body: { publishNow: true },
        headers: hdr(unrated),
      });
      assert.equal(blocked.status, 409, JSON.stringify(blocked.json));
      assert.ok(JSON.stringify(blocked.json).includes('GST_RATE_MISSING'));
      const past = await call('POST', '/admin/pricing/rules', { token: T(), body: rule({ effectiveFrom: day(-1) }) });
      const pastTry = await call('POST', `/admin/pricing/rules/${past.json.data.id}/publish`, {
        token: T(),
        body: { publishNow: true },
        headers: hdr(past),
      });
      assert.equal(pastTry.status, 409);
      assert.ok(JSON.stringify(pastTry.json).includes('EFFECTIVE_FROM_IN_PAST'));

      const a = await call('POST', '/admin/pricing/rules', {
        token: T(),
        body: rule({
          pinCodeId: pin,
          customerType: 'TRADER',
          pricingClassId: klass,
          effectiveFrom: day(20),
          effectiveTo: day(30),
          unitPricePaise: 11100,
        }),
      });
      const sched = await call('POST', `/admin/pricing/rules/${a.json.data.id}/publish`, {
        token: T(),
        body: { publishAt: day(5) },
        headers: hdr(a),
      });
      assert.equal(sched.status, 422);
      for (const role of ['ASSISTANT_MANAGER', 'MARKETING'])
        assert.equal(
          (
            await call('POST', `/admin/pricing/rules/${a.json.data.id}/publish`, {
              token: as(role),
              body: { publishNow: true },
              headers: hdr(a),
            })
          ).status,
          403,
          role,
        );
      const pub = await call('POST', `/admin/pricing/rules/${a.json.data.id}/publish`, {
        token: as('GENERAL_MANAGER'),
        body: { publishNow: true, reason: 'First price' },
        headers: hdr(a),
      });
      assert.equal(pub.status, 200, JSON.stringify(pub.json));
      assert.equal(pub.json.data.status, 'SCHEDULED', 'it starts in the future');
      assert.equal((await audit('pricing.rule.publish', a.json.data.id)).length, 1);
      assert.equal(
        (
          await call('POST', `/admin/pricing/rules/${a.json.data.id}/publish`, {
            token: T(),
            body: { publishNow: true },
            headers: hdr(pub),
          })
        ).status,
        409,
        'already published',
      );

      const clash = await call('POST', '/admin/pricing/rules', {
        token: T(),
        body: rule({ effectiveFrom: day(25), effectiveTo: day(40) }),
      });
      const clashTry = await call('POST', `/admin/pricing/rules/${clash.json.data.id}/publish`, {
        token: T(),
        body: { publishNow: true },
        headers: hdr(clash),
      });
      assert.equal(clashTry.status, 409);
      assert.ok(JSON.stringify(clashTry.json).includes(a.json.data.id));
      const touching = await call('POST', '/admin/pricing/rules', {
        token: T(),
        body: rule({ effectiveFrom: day(30), effectiveTo: day(35), unitPricePaise: 12200 }),
      });
      const touchTry = await call('POST', `/admin/pricing/rules/${touching.json.data.id}/publish`, {
        token: T(),
        body: { publishNow: true },
        headers: hdr(touching),
      });
      assert.equal(touchTry.status, 200, JSON.stringify(touchTry.json));
      const otherType = await call('POST', '/admin/pricing/rules', {
        token: T(),
        body: rule({ customerType: 'RESTAURANT', effectiveFrom: day(25), effectiveTo: day(40) }),
      });
      assert.equal(
        (
          await call('POST', `/admin/pricing/rules/${otherType.json.data.id}/publish`, {
            token: T(),
            body: { publishNow: true },
            headers: hdr(otherType),
          })
        ).status,
        200,
        'another customer type is another price',
      );
    });

    test('a published rule keeps its price and may only change its end; two parallel publishes cannot both win', async () => {
      const r = await call('POST', '/admin/pricing/rules', {
        token: T(),
        body: rule({
          pinCodeId: pin,
          pricingClassId: klass,
          customerType: 'TRADER',
          effectiveFrom: day(100),
          effectiveTo: day(110),
          variantId: undefined,
          unitPricePaise: 9900,
        }),
      });
      const pub = await call('POST', `/admin/pricing/rules/${r.json.data.id}/publish`, {
        token: T(),
        body: { publishNow: true },
        headers: hdr(r),
      });
      assert.equal(pub.status, 200, JSON.stringify(pub.json));
      const dearer = await call('PATCH', `/admin/pricing/rules/${r.json.data.id}`, {
        token: T(),
        body: rule({ effectiveFrom: day(100), effectiveTo: day(110), unitPricePaise: 10000 }),
        headers: hdr(pub),
      });
      assert.equal(dearer.status, 409);
      assert.ok(JSON.stringify(dearer.json).includes('PRICE_CHANGE_NEEDS_NEW_RULE'));
      const shorter = await call('PATCH', `/admin/pricing/rules/${r.json.data.id}`, {
        token: T(),
        body: rule({ effectiveFrom: day(100), effectiveTo: day(105), unitPricePaise: 9900 }),
        headers: hdr(pub),
      });
      assert.equal(shorter.status, 200, JSON.stringify(shorter.json));
      assert.equal(shorter.json.data.effectiveTo, day(105), 'the end moved');
      const history = await ctx.db
        .collection('priceHistory')
        .find({ ruleId: new ObjectId(r.json.data.id) })
        .sort({ changedAt: 1 })
        .toArray();
      assert.deepEqual(
        history.map((h) => h.action),
        ['CREATE', 'PUBLISH', 'END_DATE_CHANGE'],
      );
      assert.equal(history[2].before.effectiveTo.toISOString().slice(0, 10), day(110).slice(0, 10), 'the history keeps the old end');

      const mk = (n) =>
        call('POST', '/admin/pricing/rules', {
          token: T(),
          body: rule({
            pinCodeId: pin,
            customerType: 'RESTAURANT',
            effectiveFrom: day(200 + n),
            effectiveTo: day(260),
            unitPricePaise: 7000 + n,
          }),
        });
      const [x, y] = [await mk(0), await mk(1)];
      const race = await Promise.all(
        [x, y].map((d) =>
          call('POST', `/admin/pricing/rules/${d.json.data.id}/publish`, { token: T(), body: { publishNow: true }, headers: hdr(d) }),
        ),
      );
      assert.deepEqual(race.map((q) => q.status).sort(), [200, 409], JSON.stringify(race.map((q) => q.json)));
    });

    test('the history lists newest first, filters by product and time, pages, and is read-only for Assistant Manager', async () => {
      const all = await call('GET', `/admin/pricing/history?productId=${withRate}&limit=2`, { token: as('ASSISTANT_MANAGER') });
      assert.equal(all.status, 200, JSON.stringify(all.json));
      assert.equal(all.json.items.length, 2);
      assert.ok(all.json.nextCursor);
      for (const entry of all.json.items) {
        assert.ok(!Number.isNaN(Date.parse(entry.changedAt)), 'each entry says when it was changed');
        assert.ok(['CREATE', 'UPDATE', 'END_DATE_CHANGE', 'PUBLISH'].includes(entry.changeAction), entry.changeAction);
        assert.match(entry.changedByUserId, /^[a-f0-9]{24}$/);
      }
      const next = await call(
        'GET',
        `/admin/pricing/history?productId=${withRate}&limit=2&cursor=${encodeURIComponent(all.json.nextCursor)}`,
        { token: T() },
      );
      assert.equal(next.status, 200);
      assert.ok(next.json.items.length >= 1);
      assert.equal(
        (await call('GET', `/admin/pricing/history?productId=${noRate}`, { token: T() })).json.items.length,
        1,
        'the unrated product has one rule; its refused publish left no history entry',
      );
      assert.equal((await call('GET', '/admin/pricing/history?productId=nope', { token: T() })).status, 422);
      assert.equal((await call('GET', '/admin/pricing/history?from=nope', { token: T() })).status, 422);
      assert.equal((await call('GET', `/admin/pricing/history?from=${encodeURIComponent(day(1))}`, { token: T() })).json.items.length, 0);
      assert.equal((await call('GET', '/admin/pricing/history', { token: as('MARKETING') })).status, 403);
      const list = await call('GET', `/admin/pricing/rules?productId=${withRate}&customerType=TRADER`, { token: as('ASSISTANT_MANAGER') });
      assert.equal(list.status, 200);
      assert.ok(list.json.items.every((x) => x.customerType === 'TRADER' && x.productId === withRate));
      assert.equal((await call('GET', '/admin/pricing/rules?customerType=VIP', { token: T() })).status, 422);
    });
  });

  describe('what customers see and the price they get (D-0114)', () => {
    const T = () => as('SUPER_ADMIN');
    const t0 = Date.now();
    const day = (n) => new Date(t0 + n * 86400000).toISOString();
    let unit;
    let cat;
    let pinA;
    let pinB;
    let pinAcode;
    let both; // serves TRADER and RESTAURANT in PIN A, has a variant
    let traderOnly; // serves only TRADER in PIN A, no variant
    let draft; // never published
    let clsPlain;
    let clsGold;
    let clsDefault;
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
    const mkClass = async (code) =>
      (await call('POST', '/admin/pricing/classes', { token: T(), body: { code, name: bi(code), status: 'ACTIVE' } })).json.data.id;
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
    const q = (token, path) => call('GET', path, { token });

    before(async () => {
      unit = (await call('POST', '/admin/catalogue/units', { token: T(), body: { code: 'PCSX', name: bi('Pieces'), precision: 1 } })).json
        .data.id;
      const c = await call('POST', '/admin/catalogue/categories', { token: T(), body: { code: 'SHOWN', name: bi('Shown') } });
      cat = c.json.data.id;
      await call('POST', `/admin/catalogue/categories/${cat}/publish`, { token: T(), body: { publishNow: true }, headers: hdr(c) });
      await call('POST', '/admin/catalogue/categories', { token: T(), body: { code: 'NOT-SHOWN', name: bi('Hidden') } });
      pinA = await geoPin('777001');
      pinAcode = '777001';
      pinB = await geoPin('777002');
      clsPlain = await mkClass('CUSTX-PLAIN');
      clsGold = await mkClass('CUSTX-GOLD');
      clsDefault = await mkClass('CUSTX-DEFAULT');
      const mk = (sku, over) =>
        call('POST', '/admin/catalogue/products', {
          token: T(),
          body: { sku, name: bi(sku), categoryId: cat, unitId: unit, visibility: 'VISIBLE', taxCode: '0207', gstRateBps: 500, ...over },
        });
      both = await publish(
        await mk('CUST-BOTH', {
          serviceability: { pinCodeIds: [String(pinA)], customerTypes: ['TRADER', 'RESTAURANT'] },
          variantDefinitions: [{ code: 'STD', name: bi('Standard') }],
        }),
      );
      traderOnly = await publish(await mk('CUST-TRADER', { serviceability: { pinCodeIds: [String(pinA)], customerTypes: ['TRADER'] } }));
      const d = await mk('CUST-DRAFT', { serviceability: { pinCodeIds: [String(pinA)], customerTypes: ['TRADER'] } });
      draft = d.json.data.id;
    });

    test('a customer sees only published, visible products that serve their address and the type they shop as', async () => {
      const one = await customer({ types: ['TRADER'] });
      const list = await q(one.token, '/catalogue/products');
      assert.equal(list.status, 200, JSON.stringify(list.json));
      assert.deepEqual(list.json.items.map((p) => p.id).sort(), [both, traderOnly].sort());
      const item = list.json.items.find((p) => p.id === both);
      assert.equal(item.taxCode, undefined, 'no staff data');
      assert.equal(item.serviceability, undefined);
      assert.equal(item.variants.length, 1);
      assert.equal((await q(one.token, `/catalogue/products/${traderOnly}`)).status, 200);
      assert.equal((await q(one.token, `/catalogue/products/${draft}`)).status, 404, 'a draft does not exist for a customer');
      const rest = await customer({ types: ['RESTAURANT'] });
      assert.deepEqual(
        (await q(rest.token, '/catalogue/products')).json.items.map((p) => p.id),
        [both],
      );
      assert.equal((await q(rest.token, `/catalogue/products/${traderOnly}`)).status, 404, 'a product for another type is invisible');
      const far = await customer({ types: ['TRADER'], pin: pinB });
      assert.deepEqual((await q(far.token, '/catalogue/products')).json.items, [], 'nothing serves PIN B');
      assert.equal((await q(far.token, `/catalogue/products/${both}`)).status, 404);
      assert.equal((await q(one.token, '/catalogue/products?limit=1')).json.items.length, 1);
      const next = (await q(one.token, '/catalogue/products?limit=1')).json.nextCursor;
      assert.deepEqual(
        (await q(one.token, `/catalogue/products?limit=1&cursor=${encodeURIComponent(next)}`)).json.items.map((p) => p.id),
        [traderOnly],
      );
      assert.equal((await q(one.token, `/catalogue/products?categoryId=${new ObjectId()}`)).json.items.length, 0);
      const cats = await q(one.token, '/catalogue/categories');
      const codes = cats.json.items.map((x) => x.code);
      assert.ok(codes.includes('SHOWN') && !codes.includes('NOT-SHOWN'), 'only published categories');
    });

    test('type and address come from the request or the account, and a type the account is not approved for is refused', async () => {
      const multi = await customer({ types: ['TRADER', 'RESTAURANT'] });
      assert.equal((await q(multi.token, '/catalogue/products')).status, 422, 'two approved types: the customer must say which');
      assert.equal((await q(multi.token, '/catalogue/products?customerType=RESTAURANT')).json.items.length, 1);
      assert.equal((await q(multi.token, '/catalogue/products?customerType=CUSTOMER')).status, 422);
      assert.equal((await q(multi.token, '/catalogue/products?customerType=TRADER&addressId=' + new ObjectId())).status, 422);
      const other = await customer({ types: ['TRADER'] });
      assert.equal(
        (await q(multi.token, `/catalogue/products?customerType=TRADER&addressId=${other.addressId}`)).status,
        422,
        'not their address',
      );
      assert.equal((await q(multi.token, `/catalogue/products?customerType=TRADER&addressId=${multi.addressId}`)).status, 200);
      const noAddress = await customer({ types: ['TRADER'], address: false });
      assert.equal((await q(noAddress.token, '/catalogue/products')).status, 422);
      assert.equal((await q(multi.token, '/catalogue/products?previewPin=777001')).status, 400, 'preview is for management');
      assert.equal((await call('GET', '/catalogue/products', {})).status, 401);
    });

    test('management sees the customer view of every published product, never drafts, and may not send customer parameters', async () => {
      for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER']) {
        const r = await q(as(role), '/catalogue/products');
        assert.equal(r.status, 200, role);
        assert.deepEqual(r.json.items.map((p) => p.id).sort(), [both, traderOnly].sort(), role);
      }
      assert.equal((await q(as('SUPER_ADMIN'), `/catalogue/products/${draft}`)).status, 404);
      assert.equal((await q(as('SUPER_ADMIN'), '/catalogue/products?customerType=TRADER')).status, 400);
    });

    test('the price: the rule that applies now, class before no class, variant before product, slabs, and no fallback', async () => {
      const one = await customer({ types: ['TRADER'] });
      const price = (token, id, extra = '') => q(token, `/catalogue/products/${id}/price${extra}`);
      const none = await price(one.token, traderOnly);
      assert.equal(none.status, 409, 'no rule: Contact Us');
      assert.ok(JSON.stringify(none.json).includes('PRICE_NOT_AVAILABLE'));
      await newRule({ productId: traderOnly, unitPricePaise: 10000 });
      const flat = await price(one.token, traderOnly, '?quantity=2');
      assert.equal(flat.status, 200, JSON.stringify(flat.json));
      assert.equal(flat.json.data.unitPricePaise, 10000);
      assert.equal(flat.json.data.lineTotalPaise, 20000);
      assert.equal(flat.json.data.gstRateBps, 500);
      assert.equal(flat.json.data.gstIncluded, true);
      assert.equal(flat.json.data.discountPaise, 0);
      assert.equal(flat.json.data.currency, 'INR');
      assert.ok(flat.json.data.priceRuleId);
      assert.equal((await price(one.token, traderOnly, '?quantity=0.5')).json.data.lineTotalPaise, 5000, 'half a piece (unit precision 1)');
      assert.equal((await price(one.token, traderOnly, '?quantity=0.55')).status, 422, 'more decimals than the unit allows');
      assert.equal((await price(one.token, traderOnly, '?quantity=0')).status, 422);
      assert.equal((await price(one.token, traderOnly, '?unitCode=KG')).status, 422);

      // the product with a variant: the variant is required, and the variant rule beats the product rule
      assert.equal((await price(one.token, both)).status, 422);
      const detail = (await q(one.token, `/catalogue/products/${both}`)).json.data;
      const variantId = detail.variants[0].id;
      assert.equal((await price(one.token, both, `?variantId=${variantId}`)).status, 409, 'no rule yet');
      await newRule({ productId: both, unitPricePaise: 5000 });
      assert.equal(
        (await price(one.token, both, `?variantId=${variantId}`)).json.data.unitPricePaise,
        5000,
        'the product rule serves the variant',
      );
      await newRule({ productId: both, variantId, unitPricePaise: 4500 });
      const v = await price(one.token, both, `?variantId=${variantId}`);
      assert.equal(v.json.data.unitPricePaise, 4500);
      assert.equal(v.json.data.variantId, variantId);
      assert.equal((await price(one.token, both, `?variantId=${new ObjectId()}`)).status, 422);

      // the pricing class: default for type and PIN, then the account's own class wins
      await newRule({ productId: both, pricingClassId: clsDefault, unitPricePaise: 4000 });
      await newRule({ productId: both, pricingClassId: clsGold, unitPricePaise: 3000 });
      assert.equal(
        (await price(one.token, both, `?variantId=${variantId}`)).json.data.unitPricePaise,
        4500,
        'no class yet: the variant rule',
      );
      const put = await call('PUT', '/admin/pricing/class-defaults', {
        token: as('GENERAL_MANAGER'),
        body: { pinCodeId: String(pinA), customerType: 'TRADER', pricingClassId: clsDefault },
      });
      assert.equal(put.status, 200, JSON.stringify(put.json));
      assert.equal(put.json.data.pricingClassId, clsDefault);
      assert.equal((await price(one.token, both)).status, 422);
      const afterDefault = await price(one.token, both, `?variantId=${variantId}`);
      assert.equal(afterDefault.json.data.unitPricePaise, 4500, 'the variant rule still outranks a class rule of the whole product');
      const goldie = await customer({ types: ['TRADER'], classId: clsGold });
      const gold = await price(goldie.token, traderOnly);
      assert.equal(gold.json.data.unitPricePaise, 10000, 'a class with no rule for this product falls to the no-class rule');
      // a variant-less product rule per class: use the second product
      await newRule({ productId: traderOnly, pricingClassId: clsDefault, unitPricePaise: 9000 });
      await newRule({ productId: traderOnly, pricingClassId: clsGold, unitPricePaise: 8000 });
      assert.equal((await price(one.token, traderOnly)).json.data.unitPricePaise, 9000, 'the default class for TRADER in PIN A');
      assert.equal((await price(goldie.token, traderOnly)).json.data.unitPricePaise, 8000, 'the account class wins over the default');
      await call('PUT', '/admin/pricing/class-defaults', { token: T(), body: { pinCodeId: String(pinA), customerType: 'TRADER' } });
      assert.equal((await price(one.token, traderOnly)).json.data.unitPricePaise, 10000, 'default removed: the no-class rule');

      // the other type has no rule at all
      const rest = await customer({ types: ['RESTAURANT'] });
      assert.equal((await price(rest.token, both, `?variantId=${variantId}`)).status, 409);
    });

    test('slabs price by quantity, and a management preview needs both preview values', async () => {
      const sku = await call('POST', '/admin/catalogue/products', {
        token: T(),
        body: {
          sku: 'CUST-SLAB',
          name: bi('Slab'),
          categoryId: cat,
          unitId: unit,
          visibility: 'VISIBLE',
          taxCode: '0207',
          gstRateBps: 0,
          serviceability: { pinCodeIds: [String(pinA)], customerTypes: ['TRADER'] },
        },
      });
      const id = await publish(sku);
      await newRule({
        productId: id,
        quantitySlabs: [
          { minimumQuantity: '5', maximumQuantity: '10', unitPricePaise: 900 },
          { minimumQuantity: '10', unitPricePaise: 800 },
        ],
      });
      const later = await publish(
        await call('POST', '/admin/catalogue/products', {
          token: T(),
          body: {
            sku: 'CUST-LATER',
            name: bi('Later'),
            categoryId: cat,
            unitId: unit,
            visibility: 'VISIBLE',
            taxCode: '0207',
            gstRateBps: 500,
            serviceability: { pinCodeIds: [String(pinA)], customerTypes: ['TRADER'] },
          },
        }),
      );
      await newRule({ productId: later, unitPricePaise: 100, effectiveFrom: day(5) });
      const one = await customer({ types: ['TRADER'] });
      assert.equal(
        (await q(one.token, `/catalogue/products/${later}/price`)).status,
        409,
        'a rule that starts in five days does not apply today',
      );
      const at = async (n) => q(one.token, `/catalogue/products/${id}/price?quantity=${n}`);
      assert.equal((await at('4')).status, 409, 'below the first slab there is no price');
      assert.equal((await at('5')).json.data.unitPricePaise, 900);
      assert.equal((await at('9.9')).json.data.lineTotalPaise, 8910);
      assert.equal((await at('10')).json.data.unitPricePaise, 800);
      assert.equal((await at('10')).json.data.gstRateBps, 0, 'a zero rate is a rate');
      const preview = (role, extra) => q(as(role), `/catalogue/products/${id}/price?quantity=10${extra}`);
      assert.equal((await preview('ASSISTANT_MANAGER', '&previewCustomerType=TRADER&previewPin=777001')).json.data.unitPricePaise, 800);
      assert.equal((await preview('SUPER_ADMIN', '&previewCustomerType=TRADER')).status, 422);
      assert.equal((await preview('SUPER_ADMIN', '&previewPin=777001')).status, 422);
      assert.equal((await preview('SUPER_ADMIN', '&previewCustomerType=TRADER&previewPin=111111')).status, 422);
      assert.equal(
        (await preview('SUPER_ADMIN', '&previewCustomerType=RESTAURANT&previewPin=777001')).status,
        404,
        'the product does not serve that type',
      );
      assert.equal(
        (await preview('MARKETING', '&previewCustomerType=TRADER&previewPin=777001')).status,
        403,
        'Marketing never sees base prices',
      );
      assert.equal((await q(one.token, `/catalogue/products/${id}/price?previewPin=777001&previewCustomerType=TRADER`)).status, 400);
    });

    test('class defaults: roles, validation, repeat is harmless, listing and removal', async () => {
      const body = { pinCodeId: String(pinB), customerType: 'RESTAURANT', pricingClassId: clsPlain };
      assert.equal((await call('PUT', '/admin/pricing/class-defaults', { token: as('ASSISTANT_MANAGER'), body })).status, 403);
      assert.equal((await call('PUT', '/admin/pricing/class-defaults', { token: as('MARKETING'), body })).status, 403);
      for (const bad of [
        { ...body, pinCodeId: String(new ObjectId()) },
        { ...body, pricingClassId: String(new ObjectId()) },
        { ...body, pricingClassId: 'nope' },
        { ...body, customerType: 'VIP' },
      ])
        assert.equal((await call('PUT', '/admin/pricing/class-defaults', { token: T(), body: bad })).status, 422, JSON.stringify(bad));
      const first = await call('PUT', '/admin/pricing/class-defaults', { token: T(), body });
      assert.equal(first.status, 200, JSON.stringify(first.json));
      const again = await call('PUT', '/admin/pricing/class-defaults', { token: T(), body });
      assert.equal(again.status, 200);
      assert.equal(again.json.data.updatedAt, first.json.data.updatedAt, 'the same request changes nothing');
      assert.equal(await ctx.db.collection('priceClassDefaults').countDocuments({ pinCodeId: pinB, customerType: 'RESTAURANT' }), 1);
      const list = await call('GET', `/admin/pricing/class-defaults?pinCodeId=${pinB}`, { token: as('ASSISTANT_MANAGER') });
      assert.equal(list.status, 200, JSON.stringify(list.json));
      assert.deepEqual(
        list.json.items.map((x) => x.pricingClassId),
        [clsPlain],
      );
      assert.equal((await call('GET', '/admin/pricing/class-defaults', { token: as('MARKETING') })).status, 403);
      assert.equal((await call('GET', '/admin/pricing/class-defaults?customerType=VIP', { token: T() })).status, 422);
      const removed = await call('PUT', '/admin/pricing/class-defaults', {
        token: T(),
        body: { pinCodeId: String(pinB), customerType: 'RESTAURANT' },
      });
      assert.equal(removed.status, 200);
      assert.equal(removed.json.data.pricingClassId, undefined);
      assert.equal((await call('GET', `/admin/pricing/class-defaults?pinCodeId=${pinB}`, { token: T() })).json.items.length, 0);
      assert.equal(
        (await audit('pricing.class_default.set', `${pinB}:RESTAURANT`)).length,
        2,
        'set and removal are audited; the repeat is not',
      );
    });
  });

  test('every response this suite provoked matches the contract', () => {
    assert.ok(conformance.stats.checked > 40, `only ${conformance.stats.checked} responses were checked`);
    const lines = conformance.violations.map((v) => `${v.method} ${v.route} -> ${v.status} ${v.kind} ${JSON.stringify(v.detail)}`);
    assert.deepEqual(lines, []);
  });
});
