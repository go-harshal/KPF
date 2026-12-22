// Photographs behind a stock adjustment (PRD 11.4; D-0313) over real HTTP: who may send one, what an adjustment accepts, who may see it,
// and the Super Admin's switch that makes a photograph necessary.
// Locally these SKIP when MONGODB_URI is unset. In CI (KPF_REQUIRE_DB=1) a missing database fails instead of skipping.
import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { createFileStorage } from '../src/uploads/storage.js';
import { once } from 'node:events';
import { totp } from '@kpf/shared';
import { ObjectId } from 'mongodb';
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

describe('stock evidence photographs on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
  let ctx;
  let dbName;
  let server;
  let base;
  let env;
  let dir;
  let ipCounter = 10;
  const conformance = createConformanceMiddleware();
  const staff = {};
  const logLines = [];
  const log = createLogger({ write: (line) => logLines.push(line), service: 'kpf-test' });

  before(async () => {
    assert.notEqual(process.env.NODE_ENV, 'production', 'never run integration tests against production');
    dbName = `kpf_test_${crypto.randomBytes(6).toString('hex')}`;
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-evidence' });
    await ensureCollections(ctx.db);
    dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'kpf-evidence-test-'));
    env = loadEnv({ NODE_ENV: 'test', TRUST_PROXY_HOPS: '1' });
    const storage = createFileStorage({ rootDir: dir });
    const app = buildApp({ env, db: ctx.db, client: ctx.client, storage, version: 'test', responseCheck: conformance.middleware, log });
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
    await fsp.rm(dir, { recursive: true, force: true });
  });

  const newIp = () => `10.9.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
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

  const picture = () =>
    sharp({ create: { width: 64, height: 32, channels: 4, background: '#8a1c1c' } })
      .png()
      .toBuffer();
  async function upload(token, purpose) {
    const bytes = await picture();
    const intent = await call('POST', '/admin/assets/upload-intents', {
      token,
      body: { fileName: 'shelf.png', contentType: 'image/png', sizeBytes: bytes.length, purpose },
    });
    if (!intent.json?.data?.id) return { status: intent.status, json: intent.json };
    const { id, requiredHeaders } = intent.json.data;
    const sent = await fetch(`${base}/assets/${id}/content`, {
      method: 'PUT',
      headers: { ...requiredHeaders, Authorization: `Bearer ${token}`, 'X-Forwarded-For': newIp() },
      body: bytes,
    });
    assert.ok(sent.ok, `${sent.status} ${await sent.text()}`);
    const done = await call('POST', `/assets/${id}/complete`, {
      token,
      body: { uploadToken: requiredHeaders['X-Upload-Token'], checksumSha256: crypto.createHash('sha256').update(bytes).digest('hex') },
    });
    assert.equal(done.status, 200, JSON.stringify(done.json));
    return { status: intent.status, id };
  }
  let productId;
  const idem = () => ({ 'Idempotency-Key': `key-${rand(12)}` });
  const ask = (who, extra = {}) =>
    call('POST', '/admin/inventory/adjustments', {
      token: staff[who].token,
      body: { productId, quantityDelta: '-1', unitCode: 'TRAY', reason: 'broken in the shed', category: 'WASTAGE', ...extra },
      headers: idem(),
    });
  const codes = (r) => (r.json.errors ?? r.json.meta?.errors ?? []).map((e) => e.message);
  const see = async (who, id) =>
    (await fetch(`${base}/assets/${id}/content`, { headers: { Authorization: `Bearer ${staff[who].token}`, 'X-Forwarded-For': newIp() } }))
      .status;

  test('only those who may ask for an adjustment may send a photograph for one', async () => {
    const now = new Date();
    const stamps = { version: 1, createdAt: now, updatedAt: now };
    const bi = { en: 'Eggs', hi: 'अंडे' };
    const unit = await ctx.db
      .collection('unitsOfMeasure')
      .insertOne({ code: 'TRAY', name: bi, precision: 0, baseUnitCode: null, conversionFactor: null, isActive: true, ...stamps });
    productId = String(
      (
        await ctx.db.collection('products').insertOne({
          sku: 'EGG-30',
          name: bi,
          categoryId: new ObjectId(),
          unitId: unit.insertedId,
          unitCode: 'TRAY',
          variants: [],
          visibility: 'VISIBLE',
          status: 'DRAFT',
          serviceability: { pinCodeIds: [], customerTypes: [] },
          imageAssetIds: [],
          taxCode: null,
          gstRateBps: null,
          publishedAt: null,
          ...stamps,
        })
      ).insertedId,
    );
    assert.equal((await upload(staff.ASSISTANT_MANAGER.token, 'STOCK_EVIDENCE')).status, 403);
    assert.equal((await upload(staff.MARKETING.token, 'STOCK_EVIDENCE')).status, 403);
    assert.equal((await upload(staff.GENERAL_MANAGER.token, 'STOCK_EVIDENCE')).status, 200);
  });

  test('an adjustment takes only its own finished photograph, once, and shows it to those who may read stock', async () => {
    const mine = await upload(staff.GENERAL_MANAGER.token, 'STOCK_EVIDENCE');
    const hers = await upload(staff.SUPER_ADMIN.token, 'STOCK_EVIDENCE');
    const banner = await upload(staff.SUPER_ADMIN.token, 'AD_BANNER');
    for (const id of ['f'.repeat(24), hers.id]) {
      const r = await ask('GENERAL_MANAGER', { evidenceAssetIds: [id] });
      assert.equal(r.status, 422, JSON.stringify(r.json));
      assert.deepEqual(codes(r), ['EVIDENCE_NOT_VALID']);
    }
    assert.deepEqual(codes(await ask('SUPER_ADMIN', { evidenceAssetIds: [banner.id] })), ['EVIDENCE_NOT_VALID']);
    const made = await ask('GENERAL_MANAGER', { evidenceAssetIds: [mine.id] });
    assert.equal(made.status, 200, JSON.stringify(made.json));
    assert.deepEqual(made.json.data.evidenceAssetIds, [mine.id]);
    assert.deepEqual(codes(await ask('GENERAL_MANAGER', { evidenceAssetIds: [mine.id] })), ['EVIDENCE_ALREADY_USED']);
    const listed = await call('GET', '/admin/inventory/adjustments?status=PENDING_APPROVAL', { token: staff.ASSISTANT_MANAGER.token });
    assert.deepEqual(listed.json.items[0].evidenceAssetIds, [mine.id]);
    for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER']) assert.equal(await see(role, mine.id), 200, role);
    assert.notEqual(await see('MARKETING', mine.id), 200);
    assert.equal((await fetch(`${base}/assets/${mine.id}/content`, { headers: { 'X-Forwarded-For': newIp() } })).status, 401);
  });

  test('the Super Admin can make a photograph necessary, and nobody else can', async () => {
    assert.equal((await ask('GENERAL_MANAGER')).status, 200);
    const set = (who, value) => call('PATCH', '/admin/settings/STOCK_EVIDENCE', { token: staff[who].token, body: { value } });
    assert.equal((await set('GENERAL_MANAGER', { required: true })).status, 404);
    assert.equal((await set('SUPER_ADMIN', { required: 'yes' })).status, 422);
    assert.equal((await set('SUPER_ADMIN', { required: true })).status, 200);
    const without = await ask('GENERAL_MANAGER');
    assert.equal(without.status, 422, JSON.stringify(without.json));
    assert.deepEqual(codes(without), ['EVIDENCE_REQUIRED']);
    const photo = await upload(staff.GENERAL_MANAGER.token, 'STOCK_EVIDENCE');
    assert.equal((await ask('GENERAL_MANAGER', { evidenceAssetIds: [photo.id] })).status, 200);
    assert.deepEqual(conformance.failures ?? [], []);
  });
});
