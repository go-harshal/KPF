// The business logo set from the portal (PRD 17.2; D-0300) over real HTTP: upload, choose, read without signing in, remove.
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

describe('the business logo on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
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
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-logo' });
    await ensureCollections(ctx.db);
    dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'kpf-logo-test-'));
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
      body: { fileName: 'logo.png', contentType: 'image/png', sizeBytes: bytes.length, purpose },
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
  const logo = () => fetch(`${base}/brand/logo`, { headers: { 'X-Forwarded-For': newIp() } });
  const contact = async () => (await call('GET', '/contact')).json.data;

  test('the Super Admin chooses a logo, anyone can read it, and it can be taken away', async () => {
    const sa = staff.SUPER_ADMIN.token;
    assert.equal((await logo()).status, 404);
    assert.equal((await contact()).logo, undefined);
    assert.equal((await upload(staff.ASSISTANT_MANAGER.token, 'BRAND_LOGO')).status, 403);
    const mine = await upload(sa, 'BRAND_LOGO');
    const save = (value, token = sa, headers = {}) => call('PATCH', '/admin/settings/BRAND_LOGO', { token, body: { value }, headers });
    const other = await save({ assetId: mine.id }, staff.GENERAL_MANAGER.token);
    assert.equal(other.status, 404, JSON.stringify(other.json));
    // only a finished picture uploaded as a logo can be chosen
    const banner = await upload(sa, 'AD_BANNER');
    for (const assetId of [banner.id, 'f'.repeat(24), 'x']) assert.equal((await save({ assetId })).status, 422, assetId);
    const saved = await save({ assetId: mine.id });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    assert.deepEqual((await contact()).logo, { id: mine.id });
    const read = await logo();
    assert.equal(read.status, 200);
    assert.equal(read.headers.get('content-type'), 'image/png');
    assert.equal(read.headers.get('x-content-type-options'), 'nosniff');
    const meta = await sharp(Buffer.from(await read.arrayBuffer())).metadata();
    assert.deepEqual([meta.width, meta.height], [64, 32]);
    const gone = await save({ assetId: null }, sa, { 'If-Match': saved.headers.get('etag') });
    assert.equal(gone.status, 200, JSON.stringify(gone.json));
    assert.equal((await logo()).status, 404);
    assert.equal((await contact()).logo, undefined);
    assert.deepEqual(conformance.failures ?? [], []);
  });

  test('the Super Admin chooses the brand colours, the app is told the shades, and unreadable ones are refused (D-0319)', async () => {
    const sa = staff.SUPER_ADMIN.token;
    const save = (value, token = sa, headers = {}) => call('PATCH', '/admin/settings/BRAND_COLOURS', { token, body: { value }, headers });
    assert.equal((await contact()).theme, undefined);
    const other = await save({ primary: '#1E3A8A', accent: '#DC2626' }, staff.GENERAL_MANAGER.token);
    assert.equal(other.status, 404, JSON.stringify(other.json));
    for (const [value, code] of [
      [{ primary: '#FFEE88', accent: '#DC2626' }, 'PRIMARY_COLOUR_TOO_LIGHT'],
      [{ primary: 'navy', accent: '#DC2626' }, 'PRIMARY_NOT_A_COLOUR'],
      [{ primary: '#1E3A8A', accent: null }, 'ACCENT_NOT_A_COLOUR'],
      [{ primary: '#1E3A8A', accent: '#DC2626', canvas: '#000000' }, 'FIELDS_NOT_ALLOWED'],
    ]) {
      const refused = await save(value);
      assert.equal(refused.status, 422, `${code} ${JSON.stringify(refused.json)}`);
      assert.match(JSON.stringify(refused.json), new RegExp(code));
    }
    const saved = await save({ primary: '#1e3a8a', accent: '#dc2626' });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    assert.deepEqual(saved.json.data.value, { primary: '#1E3A8A', accent: '#DC2626' });
    const { theme } = await contact();
    assert.equal(theme.light.primary, '#1E3A8A');
    for (const look of [theme.light, theme.dark]) for (const hex of Object.values(look)) assert.match(hex, /^#[0-9A-F]{6}$/);
    const back = await save({ primary: null, accent: null }, sa, { 'If-Match': saved.headers.get('etag') });
    assert.equal(back.status, 200, JSON.stringify(back.json));
    assert.equal((await contact()).theme, undefined);
    assert.deepEqual(conformance.failures ?? [], []);
  });
});
