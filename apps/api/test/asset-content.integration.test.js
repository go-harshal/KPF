// Reading stored pictures (D-0134) over real HTTP against a real MongoDB replica set.
// Locally these SKIP when MONGODB_URI is unset. In CI (KPF_REQUIRE_DB=1) a missing database fails instead of skipping.
import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { createFileStorage } from '../src/uploads/storage.js';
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

describe('stored pictures on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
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
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-assetread' });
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
  const storage = createFileStorage({ rootDir: path.join(os.tmpdir(), 'kpf-assets-dev') });
  const png = (colour = '#2a7') =>
    sharp({ create: { width: 12, height: 8, channels: 3, background: colour } })
      .png()
      .toBuffer();
  // A picture that passed the upload checks: bytes in storage and a row that says so.
  async function stored({ purpose = 'AD_BANNER', ownerId = staff.SUPER_ADMIN.id, status = 'AVAILABLE', type = 'image/png', buffer } = {}) {
    const bytes = buffer ?? (await png());
    const storageKey = status === 'AVAILABLE' ? await storage.put(bytes) : null;
    const _id = new ObjectId();
    await ctx.db.collection('fileAssets').insertOne({
      _id,
      ownerId: new ObjectId(ownerId),
      ownerType: ownerId === staff.SUPER_ADMIN.id ? 'MANAGEMENT' : 'CUSTOMER',
      purpose,
      displayName: 'picture.png',
      declaredType: type,
      declaredSize: bytes.length,
      maxBytes: 100000,
      status,
      tokenHash: 'a'.repeat(64),
      expiresAt: new Date(Date.now() + 86400e3),
      ...(storageKey
        ? { storageKey, detectedType: type, bytes: bytes.length, checksumSha256: crypto.createHash('sha256').update(bytes).digest('hex') }
        : {}),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    return { id: String(_id), bytes };
  }
  const read = async (id, token) => {
    const res = await fetch(`${base}/assets/${id}/content`, {
      headers: { 'X-Forwarded-For': newIp(), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
    return { status: res.status, type: res.headers.get('content-type'), headers: res.headers, bytes: Buffer.from(await res.arrayBuffer()) };
  };
  const product = async (assetId, status = 'PUBLISHED') => {
    const _id = new ObjectId();
    await ctx.db
      .collection('products')
      .insertOne({ _id, sku: `SKU-${_id}`, status, imageAssetIds: [new ObjectId(assetId)] }, { bypassDocumentValidation: true });
    return String(_id);
  };
  const runAd = async (imageAssetId, targeting = {}) => {
    const made = await call('POST', '/admin/ads', {
      token: as('SUPER_ADMIN'),
      body: {
        title: bi('Banner'),
        description: bi('Details'),
        imageAssetId,
        targeting,
        cta: { label: bi('Open'), destinationType: 'INTERNAL_PAGE', destinationId: 'offers' },
        startsAt: hours(-1),
        endsAt: hours(5),
      },
    });
    assert.equal(made.status, 201, JSON.stringify(made.json));
    const p = await call('POST', `/admin/ads/${made.json.data.id}/publish`, {
      token: as('SUPER_ADMIN'),
      body: {},
      headers: { 'If-Match': `"${made.json.data.version}"` },
    });
    assert.equal(p.status, 200, JSON.stringify(p.json));
  };

  test('management with catalogue read gets product pictures and banners; Marketing does not; the file comes back byte for byte with safe headers', async () => {
    const a = await stored({ purpose: 'PRODUCT_IMAGE' });
    const b = await stored({ purpose: 'AD_BANNER' });
    for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER']) {
      for (const f of [a, b]) {
        const r = await read(f.id, as(role));
        assert.equal(r.status, 200, role);
        assert.equal(r.type, 'image/png');
        assert.ok(r.bytes.equals(f.bytes), 'the same bytes');
        assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
        assert.match(r.headers.get('cache-control'), /private/);
        assert.ok(r.headers.get('etag'));
      }
    }
    assert.equal((await read(a.id, as('MARKETING'))).status, 403);
    assert.equal((await read(a.id)).status, 401);
  });

  test('a customer gets a picture of a published product, and only the banner that is theirs to see; nothing else', async () => {
    const mine = await customer({ types: ['TRADER'], address: false });
    const other = await customer({ types: ['SHOP_OWNER'], address: false });
    const pic = await stored({ purpose: 'PRODUCT_IMAGE' });
    assert.equal((await read(pic.id, mine.token)).status, 404, 'no published product uses it yet');
    await product(pic.id, 'DRAFT');
    assert.equal((await read(pic.id, mine.token)).status, 404, 'a draft product');
    await product(pic.id);
    assert.equal((await read(pic.id, mine.token)).status, 200);
    const banner = await stored({ purpose: 'AD_BANNER' });
    assert.equal((await read(banner.id, mine.token)).status, 404, 'not a banner in use');
    await ctx.db.collection('advertisements').deleteMany({});
    await runAd(banner.id, { customerTypes: ['TRADER'] });
    const ok = await read(banner.id, mine.token);
    assert.equal(ok.status, 200);
    assert.ok(ok.bytes.equals(banner.bytes));
    assert.equal((await read(banner.id, other.token)).status, 404, 'a banner aimed at another customer type');
    const profile = await stored({ purpose: 'PROFILE_IMAGE', ownerId: other.id });
    assert.equal((await read(profile.id, other.token)).status, 200, 'the uploader reads their own file');
    assert.equal((await read(profile.id, mine.token)).status, 404, 'a profile picture is private');
    assert.equal((await read(profile.id, as('SUPER_ADMIN'))).status, 404, 'management does not read private files here');
  });

  test('a file that is not available, not a served picture type, missing from storage, or a bad id is 404; a suspended customer is refused', async () => {
    const who = await customer({ types: ['TRADER'], address: false });
    const waiting = await stored({ purpose: 'PRODUCT_IMAGE', status: 'UPLOADED' });
    await product(waiting.id);
    assert.equal((await read(waiting.id, as('SUPER_ADMIN'))).status, 404);
    const pdf = await stored({ purpose: 'PRODUCT_IMAGE', type: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') });
    assert.equal((await read(pdf.id, as('SUPER_ADMIN'))).status, 404);
    const gone = await stored({ purpose: 'PRODUCT_IMAGE' });
    await product(gone.id);
    const row = await ctx.db.collection('fileAssets').findOne({ _id: new ObjectId(gone.id) });
    await ctx.db.collection('fileAssets').updateOne({ _id: row._id }, { $set: { storageKey: 'f'.repeat(32) } });
    assert.equal((await read(gone.id, who.token)).status, 404);
    for (const id of ['nope', String(new ObjectId()), 'A'.repeat(24)]) assert.equal((await read(id, who.token)).status, 404, id);
    const pic = await stored({ purpose: 'PRODUCT_IMAGE' });
    await product(pic.id);
    assert.equal((await read(pic.id, who.token)).status, 200);
    await ctx.db.collection('users').updateOne({ _id: new ObjectId(who.id) }, { $set: { accountStatus: 'SUSPENDED' } });
    assert.equal((await read(pic.id, who.token)).status, 403);
  });

  test('ticket files: only the writer can attach their own; the customer, staff and the Marketing opener read them; an internal ticket stays internal', async () => {
    const owner = await customer({ types: ['TRADER'], address: false });
    const other = await customer({ types: ['TRADER'], address: false });
    const file = (ownerId, over = {}) => stored({ purpose: 'TICKET_ATTACHMENT', ownerId, ...over });
    const mine = await file(owner.id);
    const pdf = await file(owner.id, { type: 'application/pdf', buffer: Buffer.from('%PDF-1.4 test') });
    const theirs = await file(other.id);
    const notReady = await file(owner.id, { status: 'UPLOADED' });
    const banner = await stored({ purpose: 'AD_BANNER', ownerId: owner.id });
    const idem = () => ({ 'Idempotency-Key': `file-${rand(12)}` });
    const open = (attachmentAssetIds) =>
      call('POST', '/tickets', {
        token: owner.token,
        headers: idem(),
        body: { title: 'Damaged goods', description: 'Please see the photo.', category: 'ORDER', priority: 'NORMAL', attachmentAssetIds },
      });
    for (const bad of [[theirs.id], [notReady.id], [banner.id], [mine.id, mine.id], ['nope']]) {
      const r = await open(bad);
      assert.equal(r.status, 422, JSON.stringify([bad, r.json]));
    }
    const made = await open([mine.id]);
    assert.equal(made.status, 201, JSON.stringify(made.json));
    assert.deepEqual(made.json.data.attachmentAssetIds, [mine.id]);
    const url = `/tickets/${made.json.data.id}/messages`;
    assert.equal((await call('POST', url, { token: owner.token, body: { message: 'x', attachmentAssetIds: [theirs.id] } })).status, 422);
    const added = await call('POST', url, { token: owner.token, body: { message: 'the bill', attachmentAssetIds: [pdf.id] } });
    assert.equal(added.status, 200, JSON.stringify(added.json));
    const thread = await call('GET', `/tickets/${made.json.data.id}`, { token: owner.token });
    assert.deepEqual(thread.json.data.messages.at(-1).attachmentAssetIds, [pdf.id]);

    // a staff reply with a file the customer may then read
    const answer = await file(staff.ASSISTANT_MANAGER.id);
    const reply = await call('POST', `/admin/tickets/${made.json.data.id}/messages`, {
      token: as('ASSISTANT_MANAGER'),
      body: { message: 'see this', attachmentAssetIds: [answer.id] },
    });
    assert.equal(reply.status, 200, JSON.stringify(reply.json));
    for (const [id, who] of [
      [mine.id, owner.token],
      [pdf.id, owner.token],
      [answer.id, owner.token],
      [mine.id, as('SUPER_ADMIN')],
      [mine.id, as('GENERAL_MANAGER')],
      [pdf.id, as('ASSISTANT_MANAGER')],
    ])
      assert.equal((await read(id, who)).status, 200);
    assert.equal((await read(pdf.id, owner.token)).headers.get('content-disposition'), 'attachment; filename="attachment.pdf"');
    assert.equal((await read(mine.id, other.token)).status, 404, 'another customer');
    assert.equal((await read(mine.id, as('MARKETING'))).status, 404, 'Marketing did not open this ticket');

    // Marketing opens a ticket with a file of its own and may read it back (PRD 6.6 "Create/view own tickets")
    const picture = await file(staff.MARKETING.id);
    const own = await call('POST', '/admin/tickets', {
      token: as('MARKETING'),
      headers: idem(),
      body: {
        title: 'Shop sign broken',
        description: 'Seen on my visit.',
        category: 'ORDER',
        priority: 'NORMAL',
        attachmentAssetIds: [picture.id],
      },
    });
    assert.equal(own.status, 201, JSON.stringify(own.json));
    assert.equal((await read(picture.id, as('MARKETING'))).status, 200);
    assert.equal((await read(picture.id, as('SUPER_ADMIN'))).status, 200);
    assert.equal((await read(picture.id, other.token)).status, 404);

    // a file on an internal ticket about the same customer is not for the customer
    const internal = await file(staff.GENERAL_MANAGER.id);
    const staffTicket = await call('POST', '/admin/tickets', {
      token: as('GENERAL_MANAGER'),
      headers: idem(),
      body: {
        title: 'Internal note',
        description: 'Kept among staff.',
        category: 'ORDER',
        priority: 'NORMAL',
        customerId: owner.id,
        attachmentAssetIds: [internal.id],
      },
    });
    assert.equal(staffTicket.status, 201, JSON.stringify(staffTicket.json));
    assert.equal((await read(internal.id, owner.token)).status, 404);
    assert.equal((await read(internal.id, as('SUPER_ADMIN'))).status, 200);
  });
});
