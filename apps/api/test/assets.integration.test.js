// The upload pipeline end to end over real HTTP against the composed app and a real MongoDB replica set: who may start an upload,
// who may send the bytes, what the checks refuse, what the database records, and that no secret reaches a log line.
// Locally these SKIP when MONGODB_URI is unset. In CI (KPF_REQUIRE_DB=1) a missing database fails instead of skipping.
import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { once } from 'node:events';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { ObjectId } from 'mongodb';
import { totp } from '@kpf/shared';
import { loadEnv } from '../src/config/env.js';
import { connect } from '../src/db/client.js';
import { ensureCollections } from '../src/db/indexes.js';
import { buildApp } from '../src/compose.js';
import { createConformanceMiddleware } from '../src/http/response-conformance.js';
import { createLogger } from '../src/logging/logger.js';
import { hashPassword } from '../src/security/passwords.js';
import { sniffType } from '../src/uploads/inspect.js';
import { purgeAbandonedUploads } from '../src/worker/jobs.js';
import { createFileStorage } from '../src/uploads/storage.js';

const URI = process.env.MONGODB_URI;
if (process.env.KPF_REQUIRE_DB === '1' && !URI) {
  test('MongoDB integration tests must not be skipped in CI', () => assert.fail('KPF_REQUIRE_DB=1 but MONGODB_URI is not set'));
}

const PASSWORD = 'correct horse battery staple 7';
const MANAGER_PASSWORD = 'general manager pass 4455';
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const rand = (n) => crypto.randomBytes(n).toString('hex');
const filesUnder = async (dir) => (await fsp.readdir(dir, { recursive: true, withFileTypes: true })).filter((e) => e.isFile());

describe('private uploads on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
  let ctx;
  let dbName;
  let server;
  let base;
  let storageDir;
  let ipCounter = 10;
  const conformance = createConformanceMiddleware();
  const logLines = [];
  const log = createLogger({ write: (line) => logLines.push(line), service: 'kpf-test' });
  const issuedTokens = [];
  const users = () => ctx.db.collection('users');
  const assets = () => ctx.db.collection('fileAssets');

  before(async () => {
    assert.notEqual(process.env.NODE_ENV, 'production', 'never run integration tests against production');
    dbName = `kpf_test_${crypto.randomBytes(6).toString('hex')}`;
    storageDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'kpf-assets-it-'));
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-assets' });
    await ensureCollections(ctx.db);
    const env = loadEnv({ NODE_ENV: 'test', TRUST_PROXY_HOPS: '1', ASSET_STORAGE_DIR: storageDir });
    const app = buildApp({ env, db: ctx.db, client: ctx.client, version: 'test', responseCheck: conformance.middleware, log });
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}/api/v1`;
  });
  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    if (ctx) {
      if (dbName.startsWith('kpf_test_')) await ctx.db.dropDatabase();
      await ctx.close();
    }
    if (storageDir) await fsp.rm(storageDir, { recursive: true, force: true });
  });

  const newIp = () => `10.2.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
  async function call(method, urlPath, { body, token, ip = newIp(), headers = {}, raw } = {}) {
    const res = await fetch(base + urlPath, {
      method,
      headers: {
        'X-Forwarded-For': ip,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
    const text = await res.text();
    let json;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { raw: text };
    }
    return { status: res.status, json, headers: res.headers };
  }

  // A signed-in customer in an ACTIVE account (inserted directly, then signed in through the real sign-in route).
  async function customer() {
    const email = `up-${rand(4)}@example.test`;
    const { insertedId } = await users().insertOne({
      principalType: 'CUSTOMER',
      fullName: 'Upload Buyer',
      email,
      emailKey: email,
      emailVerifiedAt: new Date(),
      passwordHash: await hashPassword(PASSWORD),
      managementRole: null,
      accountStatus: 'ACTIVE',
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: null,
      authVersion: 1,
      mfaRequired: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const login = await call('POST', '/auth/login', { body: { identifier: email, password: PASSWORD, deviceName: 'phone' } });
    assert.equal(login.status, 200, JSON.stringify(login.json));
    return { id: String(insertedId), token: login.json.data.accessToken };
  }
  // A management user with an authenticator set up and a fully privileged session.
  // Super Admin and General Manager must set up an authenticator (PRD 7.2); the other two roles sign in with the password alone for now.
  async function manager(role) {
    const mandatory = ['SUPER_ADMIN', 'GENERAL_MANAGER'].includes(role);
    const email = `${role.toLowerCase()}-${rand(4)}@example.test`;
    const { insertedId } = await users().insertOne({
      principalType: 'MANAGEMENT',
      fullName: 'Test Manager',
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
      mfaRequired: mandatory,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const login = await call('POST', '/auth/admin/login', { body: { email, password: MANAGER_PASSWORD, deviceName: 'office pc' } });
    assert.equal(login.status, 200, JSON.stringify(login.json));
    const t = login.json.data.session.accessToken;
    if (!mandatory) {
      assert.ok(!login.json.data.session.activationOnly);
      return { id: String(insertedId), token: t };
    }
    const enrol = await call('POST', '/auth/admin/mfa/enrol', { token: t, body: { factor: 'TOTP' } });
    assert.equal(enrol.status, 200, JSON.stringify(enrol.json));
    const confirm = await call('POST', '/auth/admin/mfa/confirm', {
      token: t,
      body: { challengeId: enrol.json.data.challengeId, code: totp.totp(enrol.json.data.provisioning.secret, Date.now()) },
    });
    assert.equal(confirm.status, 200, JSON.stringify(confirm.json));
    return { id: String(insertedId), token: t };
  }

  const jpeg = (width = 40, height = 20) =>
    sharp({ create: { width, height, channels: 3, background: '#c33' } })
      .jpeg()
      .toBuffer();
  const intentBody = (buffer, over = {}) => ({
    fileName: 'hen.jpg',
    contentType: 'image/jpeg',
    sizeBytes: buffer.length,
    purpose: 'PROFILE_IMAGE',
    ...over,
  });
  async function startUpload(who, buffer, over = {}, path = '/assets/upload-intents') {
    const r = await call('POST', path, { token: who.token, body: intentBody(buffer, over) });
    if (r.status === 200) issuedTokens.push(r.json.data.requiredHeaders['X-Upload-Token']);
    return r;
  }
  const sendBytes = (who, intent, buffer, over = {}) =>
    call('PUT', `/assets/${intent.id}/content`, {
      token: who.token,
      headers: { 'Content-Type': 'image/jpeg', 'X-Upload-Token': intent.requiredHeaders['X-Upload-Token'], ...over.headers },
      raw: buffer,
    });
  const complete = (who, intent, buffer, over = {}) =>
    call('POST', `/assets/${intent.id}/complete`, {
      token: who.token,
      body: { uploadToken: intent.requiredHeaders['X-Upload-Token'], checksumSha256: sha256(buffer), ...over },
    });

  test('a customer uploads a picture: intent, bytes, complete; the stored file is a new clean picture in private storage', async () => {
    const me = await customer();
    const buffer = await jpeg();
    const started = await startUpload(me, buffer);
    assert.equal(started.status, 200, JSON.stringify(started.json));
    const intent = started.json.data;
    assert.equal(intent.status, 'PENDING_UPLOAD');
    assert.equal(intent.uploadUrl, `http://127.0.0.1:${server.address().port}/api/v1/assets/${intent.id}/content`);
    assert.equal(intent.requiredHeaders['Content-Type'], 'image/jpeg');
    const row = await assets().findOne({ _id: new ObjectId(intent.id) });
    assert.equal(String(row.ownerId), me.id);
    assert.equal(row.tokenHash, sha256(intent.requiredHeaders['X-Upload-Token']));
    assert.ok(!JSON.stringify(row).includes(intent.requiredHeaders['X-Upload-Token']), 'the token is stored only as a hash');

    const received = await sendBytes(me, intent, buffer);
    assert.equal(received.status, 200, JSON.stringify(received.json));
    assert.equal(received.json.data.status, 'UPLOADED');
    assert.equal(received.json.data.requiredHeaders, undefined);

    const done = await complete(me, intent, buffer);
    assert.equal(done.status, 200, JSON.stringify(done.json));
    assert.equal(done.json.data.status, 'AVAILABLE');
    const after = await assets().findOne({ _id: new ObjectId(intent.id) });
    assert.equal(after.status, 'AVAILABLE');
    assert.equal(after.quarantineKey, null);
    assert.equal(after.scanResult, 'NOT_SCANNED');
    assert.equal(after.reencoded, true);
    assert.deepEqual([after.width, after.height], [40, 20]);
    const stored = await fsp.readFile(path.join(storageDir, 'assets', after.storageKey.slice(0, 2), after.storageKey));
    assert.equal(sniffType(stored), 'image/jpeg');
    assert.equal(after.checksumSha256, sha256(stored));
    assert.equal(
      (await fsp.stat(path.join(storageDir, 'assets', after.storageKey.slice(0, 2), after.storageKey))).mode & 0o077,
      0,
      'no access for group or others',
    );

    // complete again: the same answer
    const again = await complete(me, intent, buffer);
    assert.equal(again.status, 200);
    assert.deepEqual(again.json.data, done.json.data);
  });

  test('nobody else can send the bytes or complete: no sign-in is 401, another customer is 404, a wrong token is 403', async () => {
    const me = await customer();
    const other = await customer();
    const buffer = await jpeg();
    const intent = (await startUpload(me, buffer)).json.data;
    assert.equal(
      (
        await call('PUT', `/assets/${intent.id}/content`, {
          headers: { 'Content-Type': 'image/jpeg', 'X-Upload-Token': 'x'.repeat(43) },
          raw: buffer,
        })
      ).status,
      401,
    );
    assert.equal((await sendBytes(other, intent, buffer)).status, 404, "another person's upload looks like no upload");
    assert.equal((await complete(other, intent, buffer)).status, 404);
    assert.equal((await sendBytes(me, intent, buffer, { headers: { 'X-Upload-Token': 'y'.repeat(43) } })).status, 403);
    assert.equal(
      (await call('PUT', `/assets/${intent.id}/content`, { token: me.token, headers: { 'Content-Type': 'image/jpeg' }, raw: buffer }))
        .status,
      403,
      'a missing token is refused like a wrong one',
    );
    assert.equal((await sendBytes(me, { id: 'not-an-id', requiredHeaders: intent.requiredHeaders }, buffer)).status, 404);
    assert.equal((await sendBytes(me, { id: 'f'.repeat(24), requiredHeaders: intent.requiredHeaders }, buffer)).status, 404);
    assert.equal((await assets().findOne({ _id: new ObjectId(intent.id) })).status, 'PENDING_UPLOAD', 'nothing changed');
    assert.equal((await sendBytes(me, intent, buffer)).status, 200);
    assert.equal((await complete(me, intent, buffer, { uploadToken: 'z'.repeat(43) })).status, 403);
    assert.equal((await complete(me, intent, buffer)).status, 200);
  });

  test('what a customer may upload: profile pictures and ticket attachments only; the reasons are fixed codes', async () => {
    const me = await customer();
    const buffer = await jpeg();
    for (const purpose of ['PRODUCT_IMAGE', 'AD_BANNER', 'IMPORT_FILE', 'INVOICE']) {
      const r = await startUpload(me, buffer, { purpose });
      assert.equal(r.status, 403, purpose);
    }
    const svg = await startUpload(me, buffer, { fileName: 'x.svg', contentType: 'image/svg+xml' });
    assert.equal(svg.status, 422);
    assert.equal(svg.json.code, 'UPLOAD_REJECTED');
    assert.equal(svg.json.meta.reason, 'TYPE_NOT_ALLOWED');
    assert.equal((await startUpload(me, buffer, { fileName: 'hen.png' })).json.meta.reason, 'EXTENSION_MISMATCH');
    assert.equal((await startUpload(me, buffer, { sizeBytes: 6 * 1024 * 1024 })).json.meta.reason, 'FILE_TOO_LARGE');
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF\n');
    const ticket = await startUpload(me, pdf, { purpose: 'TICKET_ATTACHMENT', fileName: 'bill.pdf', contentType: 'application/pdf' });
    assert.equal(ticket.status, 200, JSON.stringify(ticket.json));
    // body checks come from the contract: an unknown field, a missing field (the purpose is read first, see below)
    assert.equal(
      (await call('POST', '/assets/upload-intents', { token: me.token, body: { ...intentBody(buffer), extra: 1 } })).status,
      422,
    );
    assert.equal(
      (await call('POST', '/assets/upload-intents', { token: me.token, body: { purpose: 'PROFILE_IMAGE', fileName: 'a.jpg' } })).status,
      422,
    );
    // Without a purpose nothing says what the upload is for, and authorisation needs the purpose before the body is validated: 403.
    assert.equal((await call('POST', '/assets/upload-intents', { token: me.token, body: { fileName: 'a.jpg' } })).status, 403);
  });

  test('the bytes must have the declared type and size; JSON is never accepted as a file; a cap breach ends the upload', async () => {
    const me = await customer();
    const buffer = await jpeg();
    const intent = (await startUpload(me, buffer)).json.data;
    assert.equal(
      (
        await call('PUT', `/assets/${intent.id}/content`, {
          token: me.token,
          headers: { 'X-Upload-Token': intent.requiredHeaders['X-Upload-Token'] },
          body: { a: 1 },
        })
      ).status,
      415,
    );
    assert.equal((await sendBytes(me, intent, buffer, { headers: { 'Content-Type': 'image/png' } })).status, 415, 'not the declared type');
    assert.equal(
      (await assets().findOne({ _id: new ObjectId(intent.id) })).status,
      'PENDING_UPLOAD',
      'a wrong header does not end the upload',
    );
    const short = await sendBytes(me, intent, buffer.subarray(0, buffer.length - 1));
    assert.equal(short.status, 422);
    assert.equal(short.json.meta.reason, 'SIZE_MISMATCH');
    const row = await assets().findOne({ _id: new ObjectId(intent.id) });
    assert.equal(row.status, 'REJECTED');
    assert.equal(row.rejectReason, 'SIZE_MISMATCH');
    assert.equal((await sendBytes(me, intent, buffer)).status, 409, 'a refused upload is closed');
    assert.equal((await complete(me, intent, buffer)).json.meta.reason, 'SIZE_MISMATCH', 'and keeps saying why');
  });

  test('the checks at complete: a wrong checksum, a picture that is really another type, a broken file and a PDF with a script are all refused for good', async () => {
    const me = await customer();
    const png = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#00f' } })
      .png()
      .toBuffer();
    const cases = [
      ['CHECKSUM_MISMATCH', await jpeg(), { checksumSha256: 'a'.repeat(64) }, {}],
      ['TYPE_MISMATCH', png, {}, { fileName: 'x.jpg' }],
      ['NOT_A_VALID_FILE', Buffer.from('this is not a picture at all'), {}, {}],
    ];
    for (const [reason, buffer, extra, over] of cases) {
      const intent = (await startUpload(me, buffer, over)).json.data;
      assert.equal((await sendBytes(me, intent, buffer)).status, 200, reason);
      const r = await complete(me, intent, buffer, extra);
      assert.equal(r.status, 422, reason);
      assert.equal(r.json.code, 'UPLOAD_REJECTED');
      assert.equal(r.json.meta.reason, reason);
      const row = await assets().findOne({ _id: new ObjectId(intent.id) });
      assert.equal(row.status, 'REJECTED');
      assert.equal(row.quarantineKey, null);
    }
    const evil = Buffer.from('%PDF-1.4\n<</S/JavaScript/JS(x)>>\n%%EOF\n');
    const intent = (await startUpload(me, evil, { purpose: 'TICKET_ATTACHMENT', fileName: 'b.pdf', contentType: 'application/pdf' })).json
      .data;
    await sendBytes(me, intent, evil, { headers: { 'Content-Type': 'application/pdf' } });
    assert.equal((await complete(me, intent, evil)).json.meta.reason, 'ACTIVE_CONTENT');
    assert.equal((await filesUnder(path.join(storageDir, 'quarantine'))).length, 0, 'no refused bytes are kept');
    // complete before any bytes
    const early = (await startUpload(me, evil, { purpose: 'TICKET_ATTACHMENT', fileName: 'b.pdf', contentType: 'application/pdf' })).json
      .data;
    const r = await complete(me, early, evil);
    assert.equal(r.status, 409);
    assert.equal(r.json.code, 'UPLOAD_NOT_RECEIVED');
  });

  test('management: the role decides the purpose, the intent is audited, and only the starter may send and complete', async () => {
    const gm = await manager('GENERAL_MANAGER');
    const am = await manager('ASSISTANT_MANAGER');
    const buffer = await jpeg();
    assert.equal((await startUpload(am, buffer, { purpose: 'PRODUCT_IMAGE' }, '/admin/assets/upload-intents')).status, 403);
    assert.equal(
      (
        await startUpload(
          gm,
          buffer,
          { purpose: 'INVOICE', fileName: 'a.pdf', contentType: 'application/pdf' },
          '/admin/assets/upload-intents',
        )
      ).status,
      403,
    );
    const started = await startUpload(gm, buffer, { purpose: 'PRODUCT_IMAGE' }, '/admin/assets/upload-intents');
    assert.equal(started.status, 200, JSON.stringify(started.json));
    const intent = started.json.data;
    assert.equal(intent.status, 'PENDING_UPLOAD', 'the management intent now answers with the upload address too');
    const audits = await ctx.db.collection('auditEvents').find({ action: 'upload_intents.create', targetId: intent.id }).toArray();
    assert.equal(audits.length, 1);
    assert.equal(audits[0].actorRole, 'GENERAL_MANAGER');
    assert.equal(audits[0].after.purpose, 'PRODUCT_IMAGE');
    assert.ok(!JSON.stringify(audits[0]).includes('hen.jpg'), 'the file name is not copied into the audit event');
    assert.equal((await sendBytes(am, intent, buffer)).status, 404, 'another management user cannot send the bytes');
    assert.equal((await sendBytes(gm, intent, buffer)).status, 200);
    assert.equal((await complete(am, intent, buffer)).status, 404);
    assert.equal((await complete(gm, intent, buffer)).json.data.status, 'AVAILABLE');
    // the same operation through the customer address follows the same role rules
    assert.equal((await startUpload(am, buffer, { purpose: 'PRODUCT_IMAGE' })).status, 403);
    assert.equal((await startUpload(gm, buffer, { purpose: 'PRODUCT_IMAGE' })).status, 200);
  });

  test('clean-up on the real database: an expired address and a stale received file are closed, a fresh one is left alone', async () => {
    const me = await customer();
    const buffer = await jpeg();
    const waiting = (await startUpload(me, buffer)).json.data;
    const stale = (await startUpload(me, buffer)).json.data;
    await sendBytes(me, stale, buffer);
    const fresh = (await startUpload(me, buffer)).json.data;
    await sendBytes(me, fresh, buffer);
    const storage = createFileStorage({ rootDir: storageDir });
    const later = new Date(Date.now() + 25 * 3600 * 1000);
    // ids to keep apart from the other tests' rows
    const mine = [waiting, stale, fresh].map((i) => new ObjectId(i.id));
    await assets().updateOne({ _id: mine[2] }, { $set: { updatedAt: new Date(later.getTime() + 3600 * 1000) } });
    const res = await purgeAbandonedUploads({ db: ctx.db, storage, hours: 24, clock: () => later });
    assert.ok(res.expired >= 1 && res.abandoned >= 1, JSON.stringify(res));
    const status = async (id) => (await assets().findOne({ _id: id })).status;
    assert.equal(await status(mine[0]), 'REJECTED');
    assert.equal(await status(mine[1]), 'REJECTED');
    assert.equal((await assets().findOne({ _id: mine[1] })).rejectReason, 'EXPIRED');
    assert.equal(await status(mine[2]), 'UPLOADED');
    assert.ok(await ctx.db.collection('auditEvents').findOne({ action: 'UPLOADS_PURGED' }));
  });

  test('a person who asks for too many upload addresses in an hour is slowed down', async () => {
    const me = await customer();
    const buffer = await jpeg();
    let limited = null;
    for (let i = 0; i < 65 && !limited; i++) {
      const r = await startUpload(me, buffer);
      if (r.status === 429) limited = r;
    }
    assert.ok(limited, 'a 429 came before 65 requests');
    assert.ok(Number(limited.headers.get('retry-after')) > 0);
    const other = await customer();
    assert.equal((await startUpload(other, buffer)).status, 200, 'one person is not slowed by another');
  });

  test('no upload token and no file name reaches a log line, and no request failed with a 500', async () => {
    assert.ok(issuedTokens.length > 5);
    const text = logLines.join('\n');
    for (const token of issuedTokens) assert.ok(!text.includes(token), 'an upload token appeared in a log line');
    assert.ok(!/x-upload-token/i.test(text));
    assert.ok(!text.includes('hen.jpg'), 'a file name appeared in a log line');
    assert.ok(!logLines.some((l) => /"status":500/.test(l)));
    assert.ok(
      logLines.some((l) => l.includes('upload.rejected')),
      'refusals are logged as events',
    );
  });

  test('every response of this suite matches the contract', () => {
    assert.deepEqual(conformance.violations, []);
    assert.ok(conformance.stats.checked > 50, `only ${conformance.stats.checked} responses were checked`);
  });
});
