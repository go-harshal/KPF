import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApiError } from '@kpf/shared';
import { loadEnv } from '../src/config/env.js';
import { redactUri, DbError } from '../src/db/client.js';
import { runInTransaction, TX_OPTIONS } from '../src/db/transaction.js';
import {
  parseIdempotencyKey,
  requestHash,
  classifyExisting,
  sha256Hex,
  idempotencySpec,
  DEFAULT_IN_PROGRESS_TIMEOUT_MS,
} from '../src/db/idempotency.js';
import * as audit from '../src/db/audit.js';
import { parseIfMatch, etagFor, updateVersioned, newVersioned } from '../src/db/version.js';
import { COLLECTION_SPECS } from '../src/db/indexes.js';

const throwsApi = (fn, status, code) =>
  assert.throws(fn, (e) => e instanceof ApiError && e.status === status && e.code === code, `expected ${status} ${code}`);

test('env: MONGODB settings are optional in development and never echoed in errors', () => {
  assert.equal(loadEnv({}).mongodbUri, '');
  assert.equal(loadEnv({}).mongodbDb, 'kpf');
  const secretUri = 'http://user:hunter2@host/db';
  assert.throws(
    () => loadEnv({ MONGODB_URI: secretUri }),
    (e) => /mongodb:\/\/ or mongodb\+srv:\/\//.test(e.message) && !e.message.includes('hunter2'),
  );
  assert.throws(() => loadEnv({ MONGODB_DB: 'bad name!' }), /MONGODB_DB/);
});

// The settings production also needs (secrets and addresses). Dummy values: nothing here is real.
const PROTECTED_BASE = {
  SESSION_HMAC_SECRET: 'x'.repeat(40),
  MFA_SECRET_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  PUBLIC_WEB_BASE_URL: 'https://web.dummy-host.net',
  EMAIL_TRANSPORT: 'smtp',
  EMAIL_FROM_ADDRESS: 'no-reply@dummy-host.net',
  SMTP_HOST: 'smtp.dummy-host.net',
  API_PUBLIC_URL: 'https://api.dummy-host.net',
  ASSET_STORAGE_DIR: '/var/lib/kpf-dummy/assets',
  UPLOAD_SCANNER: 'none',
};

test('env: staging and production require a TLS, non-local MONGODB_URI', () => {
  for (const NODE_ENV of ['staging', 'production']) {
    assert.throws(() => loadEnv({ NODE_ENV, ...PROTECTED_BASE }), /MONGODB_URI is required/);
    assert.throws(() => loadEnv({ NODE_ENV, ...PROTECTED_BASE, MONGODB_URI: 'mongodb://db.internal:27017/?replicaSet=rs0' }), /TLS/);
    assert.throws(() => loadEnv({ NODE_ENV, ...PROTECTED_BASE, MONGODB_URI: 'mongodb://127.0.0.1:27017/?tls=true' }), /localhost/);
    assert.doesNotThrow(() =>
      loadEnv({ NODE_ENV, ...PROTECTED_BASE, MONGODB_URI: 'mongodb+srv://u:p@cluster.example.net/?retryWrites=true' }),
    );
    assert.doesNotThrow(() =>
      loadEnv({ NODE_ENV, ...PROTECTED_BASE, MONGODB_URI: 'mongodb://db.internal:27017/?tls=true&replicaSet=rs0' }),
    );
  }
});

test('client: connection strings are redacted from messages', () => {
  const msg = redactUri('connect failed for mongodb+srv://admin:s3cret@cluster0.example.net/db and mongodb://u:p@h:1/x'); // secretlint-disable-line -- made-up address, the test is that it is hidden
  assert.ok(!msg.includes('s3cret') && !msg.includes(':p@'));
  assert.match(msg, /mongodb\+srv:\/\/\*\*\*@cluster0/);
  assert.equal(new DbError('X', 'm').code, 'X');
});

test('transaction: passes majority/snapshot options, returns the work result and always ends the session', async () => {
  const log = [];
  const fakeSession = {
    async withTransaction(cb, opts) {
      log.push(['opts', opts]);
      return cb(fakeSession);
    },
    async endSession() {
      log.push(['ended']);
    },
  };
  const client = { startSession: () => fakeSession };
  assert.equal(await runInTransaction(client, async (s) => (s === fakeSession ? 'value' : 'wrong-session')), 'value');
  assert.deepEqual(log[0][1], TX_OPTIONS);
  assert.equal(TX_OPTIONS.writeConcern.w, 'majority');
  assert.equal(TX_OPTIONS.readConcern.level, 'snapshot');
  assert.deepEqual(log.at(-1), ['ended']);
  log.length = 0;
  await assert.rejects(
    runInTransaction(client, async () => {
      throw new Error('boom');
    }),
    /boom/,
  );
  assert.deepEqual(log.at(-1), ['ended']);
});

test('idempotency: key header validation', () => {
  const ok = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
  assert.equal(parseIdempotencyKey(ok), ok);
  throwsApi(() => parseIdempotencyKey(undefined), 400, 'IDEMPOTENCY_KEY_REQUIRED');
  throwsApi(() => parseIdempotencyKey(''), 400, 'IDEMPOTENCY_KEY_REQUIRED');
  throwsApi(() => parseIdempotencyKey('short'), 400, 'IDEMPOTENCY_KEY_INVALID');
  throwsApi(() => parseIdempotencyKey('x'.repeat(129)), 400, 'IDEMPOTENCY_KEY_INVALID');
  throwsApi(() => parseIdempotencyKey('has space in the middle of it'), 400, 'IDEMPOTENCY_KEY_INVALID');
  throwsApi(() => parseIdempotencyKey(['a'.repeat(20), 'b'.repeat(20)]), 400, 'IDEMPOTENCY_KEY_INVALID');
  assert.equal(parseIdempotencyKey('k'.repeat(16)).length, 16);
  assert.equal(parseIdempotencyKey('k'.repeat(128)).length, 128);
});

test('idempotency: request hash ignores key order, notices every real difference', () => {
  const a = requestHash({ operationId: 'createOrder', body: { items: [{ sku: 'A', qty: '2' }], note: 'x', nested: { b: 1, a: 2 } } });
  const b = requestHash({ body: { nested: { a: 2, b: 1 }, note: 'x', items: [{ qty: '2', sku: 'A' }] }, operationId: 'createOrder' });
  assert.equal(a, b);
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.notEqual(
    a,
    requestHash({ operationId: 'createOrder', body: { items: [{ sku: 'A', qty: '3' }], note: 'x', nested: { b: 1, a: 2 } } }),
  );
  assert.notEqual(requestHash({ l: [1, 2] }), requestHash({ l: [2, 1] }), 'array order matters');
  assert.equal(requestHash({ a: 1, b: undefined }), requestHash({ a: 1 }), 'undefined is dropped like JSON');
  assert.notEqual(requestHash({ a: null }), requestHash({}), 'null is a value');
  assert.notEqual(requestHash({ a: '1' }), requestHash({ a: 1 }), 'string and number differ');
  assert.throws(() => requestHash({ a: NaN }), TypeError);
  assert.throws(() => requestHash({ a: 10n }), TypeError);
});

test('idempotency: classify an existing record', () => {
  const now = new Date('2026-12-07T10:00:00Z');
  const rec = (over) => ({ requestHash: 'h', state: 'IN_PROGRESS', startedAt: new Date(now.getTime() - 1000), ...over });
  const opts = { now, inProgressTimeoutMs: DEFAULT_IN_PROGRESS_TIMEOUT_MS };
  assert.equal(classifyExisting(rec({ requestHash: 'other' }), 'h', opts), 'MISMATCH');
  assert.equal(classifyExisting(rec({ requestHash: 'other', state: 'COMPLETED' }), 'h', opts), 'MISMATCH');
  assert.equal(classifyExisting(rec({ state: 'COMPLETED' }), 'h', opts), 'REPLAY');
  assert.equal(classifyExisting(rec(), 'h', opts), 'IN_PROGRESS');
  assert.equal(classifyExisting(rec({ startedAt: new Date(now.getTime() - DEFAULT_IN_PROGRESS_TIMEOUT_MS) }), 'h', opts), 'STALE');
});

test('idempotency: spec has a unique claim index and a TTL on expiresAt only', () => {
  const byName = Object.fromEntries(idempotencySpec.indexes.map((i) => [i.options.name, i]));
  assert.equal(byName.uniq_scope_keyHash.options.unique, true);
  assert.deepEqual(byName.uniq_scope_keyHash.key, { scope: 1, keyHash: 1 });
  assert.equal(byName.ttl_expiresAt.options.expireAfterSeconds, 0);
  assert.equal(sha256Hex('a').length, 64);
});

test('audit: required fields, secret refusal, system actor rule', async () => {
  const inserted = [];
  const db = { collection: (name) => ({ insertOne: async (doc, opts) => inserted.push({ name, doc, opts }) }) };
  const base = {
    actorUserId: 'u1',
    actorRole: 'SUPER_ADMIN',
    action: 'PRICE_PUBLISH',
    module: 'pricing',
    targetType: 'priceRule',
    targetId: 'r1',
    requestId: 'req_1',
  };
  const session = { id: 's' };
  const id = await audit.appendAuditEvent(
    db,
    { ...base, before: { price: 100 }, after: { price: 120 }, userAgent: 'u'.repeat(900) },
    { session, clock: () => new Date('2026-12-07T00:00:00Z') },
  );
  assert.equal(inserted.length, 1);
  assert.equal(inserted[0].name, 'auditEvents');
  assert.equal(inserted[0].opts.session, session, 'joins the caller transaction');
  assert.equal(inserted[0].doc.eventId, id);
  assert.equal(inserted[0].doc.userAgent.length, 512);
  assert.ok(inserted[0].doc.createdAt instanceof Date);
  for (const missing of ['actorRole', 'action', 'module', 'targetType', 'requestId']) {
    await assert.rejects(audit.appendAuditEvent(db, { ...base, [missing]: undefined }), new RegExp(missing));
  }
  await assert.rejects(audit.appendAuditEvent(db, { ...base, actorUserId: null }), /actorUserId is required/);
  await audit.appendAuditEvent(db, { ...base, actorUserId: null, actorRole: 'SYSTEM' });
  for (const bad of [
    { password: 'x' },
    { nested: { refresh_token: 'x' } },
    { list: [{ apiKey: 'x' }] },
    { OTP: '1' },
    { cardNumber: '4' },
    { totp: '1' },
  ]) {
    await assert.rejects(audit.appendAuditEvent(db, { ...base, after: bad }), /looks like a secret/, JSON.stringify(bad));
  }
  await audit.appendAuditEvent(db, { ...base, after: { pin: '455001', footprint: 'ok', pinCode: '455001' } }); // postal PIN and "footprint" are not secrets
  await assert.rejects(audit.appendAuditEvent(db, { ...base, after: { blob: 'x'.repeat(70 * 1024) } }), /larger than/);
  await assert.rejects(audit.appendAuditEvent(db, { ...base, before: [1] }), /must be an object/);
});

test('audit: no update or delete path exists in the module or anywhere else in src', () => {
  const allowed = new Set(['AUDIT_COLLECTION', 'appendAuditEvent', 'assertNoSecrets', 'auditSpec', 'readAuditEvents', 'readAuditEvent']);
  for (const k of Object.keys(audit)) {
    assert.ok(allowed.has(k), `unexpected audit export ${k}`);
    assert.ok(!/update|delete|remove|replace|drop|set/i.test(k.replace('assertNoSecrets', '')), `mutating-looking export ${k}`);
  }
  const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
  const files = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true }))
      e.isDirectory() ? walk(path.join(d, e.name)) : files.push(path.join(d, e.name));
  })(src);
  const auditFile = path.join(src, 'db/audit.js');
  const mutators =
    /\.(updateOne|updateMany|replaceOne|deleteOne|deleteMany|findOneAndUpdate|findOneAndDelete|findOneAndReplace|bulkWrite|drop|rename)\s*\(/;
  assert.doesNotMatch(fs.readFileSync(auditFile, 'utf8'), mutators, 'audit.js must only insert');
  // the database role names the collection to say the application may only add to it; it must not be able to do anything else
  const roleFile = path.join(src, 'db/app-role.js');
  assert.doesNotMatch(fs.readFileSync(roleFile, 'utf8'), mutators, 'app-role.js must only describe rights');
  for (const f of files.filter((f) => f !== auditFile && f !== roleFile)) {
    assert.doesNotMatch(
      fs.readFileSync(f, 'utf8'),
      /auditEvents|AUDIT_COLLECTION/,
      `${path.relative(src, f)} must not touch auditEvents directly`,
    );
  }
});

test('audit: spec has the Blueprint 5.4 indexes and no TTL', () => {
  const names = audit.auditSpec.indexes.map((i) => i.options.name);
  assert.deepEqual(names, [
    'uniq_eventId',
    'createdAt_desc',
    'target_createdAt',
    'actor_createdAt',
    'module_createdAt',
    'action_createdAt',
  ]);
  assert.ok(audit.auditSpec.indexes.every((i) => i.options.expireAfterSeconds === undefined));
});

test('version: If-Match parsing and ETag format', () => {
  assert.equal(parseIfMatch('"3"'), 3);
  assert.equal(parseIfMatch(' W/"12" '), 12);
  assert.equal(etagFor(7), '"7"');
  throwsApi(() => parseIfMatch(undefined), 428, 'PRECONDITION_REQUIRED');
  throwsApi(() => parseIfMatch(''), 428, 'PRECONDITION_REQUIRED');
  for (const bad of ['3', '"abc"', '*', '"1.5"', '"-1"', '"1234567890"', '""']) throwsApi(() => parseIfMatch(bad), 400, 'IF_MATCH_INVALID');
  assert.deepEqual(newVersioned({ a: 1 }, new Date(0)), { a: 1, version: 1, createdAt: new Date(0), updatedAt: new Date(0) });
});

test('version: updateVersioned maps results and refuses unsafe updates', async () => {
  const calls = [];
  const make = (found, exists) => ({
    findOneAndUpdate: async (...a) => (calls.push(a), found),
    findOne: async () => exists,
  });
  const now = () => new Date('2026-12-07T00:00:00Z');
  const doc = { _id: 1, version: 3 };
  assert.equal(await updateVersioned(make(doc, null), { _id: 1 }, 2, { $set: { name: 'n' } }, { now }), doc);
  const [filter, update] = calls[0];
  assert.deepEqual(filter, { _id: 1, version: 2 });
  assert.deepEqual(update, { $set: { name: 'n', updatedAt: now() }, $inc: { version: 1 } });
  await assert.rejects(
    updateVersioned(make(null, null), { _id: 1 }, 2, { $set: { a: 1 } }),
    (e) => e.status === 404 && e.code === 'NOT_FOUND',
  );
  await assert.rejects(
    updateVersioned(make(null, { _id: 1 }), { _id: 1 }, 2, { $set: { a: 1 } }),
    (e) => e.status === 412 && e.code === 'VERSION_MISMATCH',
  );
  const c = make(doc, null);
  await assert.rejects(updateVersioned(c, { _id: 1 }, 0, { $set: { a: 1 } }), /positive integer/);
  await assert.rejects(updateVersioned(c, { _id: 1, version: 2 }, 2, { $set: { a: 1 } }), /must not contain version/);
  await assert.rejects(updateVersioned(c, { _id: 1 }, 2, { name: 'replacement document' }), /update operators/);
  await assert.rejects(updateVersioned(c, { _id: 1 }, 2, {}), /update operators/);
  await assert.rejects(updateVersioned(c, { _id: 1 }, 2, { $set: { version: 99 } }), /managed by updateVersioned/);
  await assert.rejects(updateVersioned(c, { _id: 1 }, 2, { $inc: { version: 5 } }), /managed by updateVersioned/);
  await assert.rejects(updateVersioned(c, { _id: 1 }, 2, { $set: { updatedAt: 1 } }), /managed by updateVersioned/);
});

test('indexes: every collection spec is well formed and names are unique', () => {
  const names = COLLECTION_SPECS.map((s) => s.name);
  assert.equal(new Set(names).size, names.length);
  for (const s of COLLECTION_SPECS) {
    assert.ok(s.validator.$jsonSchema.required.length > 0, `${s.name} has a validator`);
    const idx = s.indexes.map((i) => i.options.name);
    assert.equal(new Set(idx).size, idx.length, `${s.name} index names unique`);
    assert.ok(idx.every(Boolean));
  }
});

test('client: an unreachable server fails with a DbError that does not leak credentials', async () => {
  const { connect } = await import('../src/db/client.js');
  await assert.rejects(
    connect({ uri: 'mongodb://dbuser:Hunter2pw@127.0.0.1:1/?serverSelectionTimeoutMS=500', dbName: 'kpf_test_unreachable' }), // secretlint-disable-line -- made-up address, the test is that it is hidden
    (e) => e instanceof DbError && e.code === 'DB_CONNECT_FAILED' && !e.message.includes('Hunter2pw') && !e.message.includes('dbuser'),
  );
  await assert.rejects(connect({ uri: '', dbName: 'x' }), (e) => e.code === 'DB_NOT_CONFIGURED');
});

test('env: staging and production refuse to start without their own secrets, a real https web address and the smtp email transport', () => {
  const uri = 'mongodb+srv://u:p@cluster.example.net/?retryWrites=true';
  for (const NODE_ENV of ['staging', 'production']) {
    for (const [name, bad] of [
      ['SESSION_HMAC_SECRET', { SESSION_HMAC_SECRET: '' }],
      ['SESSION_HMAC_SECRET', { SESSION_HMAC_SECRET: 'short' }],
      ['MFA_SECRET_ENCRYPTION_KEY', { MFA_SECRET_ENCRYPTION_KEY: '' }],
      ['MFA_SECRET_ENCRYPTION_KEY', { MFA_SECRET_ENCRYPTION_KEY: 'not-32-bytes' }],
      ['PUBLIC_WEB_BASE_URL', { PUBLIC_WEB_BASE_URL: 'http://app.example.net' }],
      ['PUBLIC_WEB_BASE_URL', { PUBLIC_WEB_BASE_URL: 'https://localhost' }],
      ['EMAIL_TRANSPORT', { EMAIL_TRANSPORT: 'capture' }],
      ['EMAIL_TRANSPORT', { EMAIL_TRANSPORT: 'ses' }],
      ['SMTP_HOST', { SMTP_HOST: '' }],
      ['SMTP_HOST', { SMTP_HOST: 'mail.example.com' }],
      ['SMTP_HOST', { SMTP_HOST: 'localhost' }],
      ['SMTP_TLS', { SMTP_TLS: 'none' }],
      ['EMAIL_FROM_ADDRESS', { EMAIL_FROM_ADDRESS: '' }],
    ]) {
      assert.throws(() => loadEnv({ NODE_ENV, MONGODB_URI: uri, ...PROTECTED_BASE, ...bad }), new RegExp(name), `${NODE_ENV} ${name}`);
    }
  }
});

test('env: development and test get throw-away secrets, and the proxy and session settings are bounded', () => {
  const a = loadEnv({ NODE_ENV: 'test' });
  const b = loadEnv({ NODE_ENV: 'test' });
  assert.notEqual(a.sessionHmacSecret, b.sessionHmacSecret, 'each start gets its own secret');
  assert.equal(a.mfaEncryptionKey.length, 32);
  assert.equal(a.trustProxyHops, 0);
  assert.equal(a.sessions.accessTokenSeconds, 600);
  assert.throws(() => loadEnv({ TRUST_PROXY_HOPS: '9' }), /TRUST_PROXY_HOPS/);
  assert.throws(() => loadEnv({ TRUST_PROXY_HOPS: '-1' }), /TRUST_PROXY_HOPS/);
  assert.throws(() => loadEnv({ ACCESS_TOKEN_TTL_SECONDS: '5' }), /ACCESS_TOKEN_TTL_SECONDS/);
  assert.throws(() => loadEnv({ PUBLIC_WEB_BASE_URL: 'http://localhost:3001/path' }), /PUBLIC_WEB_BASE_URL/);
});

test('env: smtp settings have safe defaults, are checked, and the password never appears in an error', () => {
  const dev = loadEnv({ EMAIL_TRANSPORT: 'smtp', EMAIL_FROM_ADDRESS: 'no-reply@dummy-host.net', SMTP_HOST: 'smtp.dummy-host.net' });
  assert.deepEqual(dev.smtp, { host: 'smtp.dummy-host.net', port: 587, tls: 'starttls', user: '', password: '' });
  const implicit = loadEnv({
    EMAIL_TRANSPORT: 'smtp',
    EMAIL_FROM_ADDRESS: 'a@dummy-host.net',
    SMTP_HOST: 'smtp.dummy-host.net',
    SMTP_TLS: 'implicit',
  });
  assert.equal(implicit.smtp.port, 465);
  assert.equal(loadEnv({}).smtp, null, 'capture mode carries no smtp settings');
  const smtpDev = { EMAIL_TRANSPORT: 'smtp', EMAIL_FROM_ADDRESS: 'a@dummy-host.net', SMTP_HOST: 'smtp.dummy-host.net' };
  assert.throws(() => loadEnv({ ...smtpDev, SMTP_USER: 'u' }), /SMTP_USER and SMTP_PASSWORD/);
  assert.throws(
    () => loadEnv({ ...smtpDev, SMTP_PASSWORD: 'Hunter2-secret' }),
    (e) => /SMTP_USER and SMTP_PASSWORD/.test(e.message) && !e.message.includes('Hunter2-secret'),
  );
  assert.throws(() => loadEnv({ ...smtpDev, SMTP_PORT: '0' }), /SMTP_PORT/);
  assert.throws(() => loadEnv({ ...smtpDev, SMTP_TLS: 'ssl' }), /SMTP_TLS/);
  assert.throws(() => loadEnv({ ...smtpDev, SMTP_HOST: 'bad host!' }), /SMTP_HOST/);
  // plain text is allowed only outside staging and production (a local test server)
  assert.equal(loadEnv({ ...smtpDev, SMTP_TLS: 'none' }).smtp.tls, 'none');
  const uri = 'mongodb+srv://u:p@cluster.example.net/?retryWrites=true';
  for (const NODE_ENV of ['staging', 'production']) {
    const ok = loadEnv({ NODE_ENV, MONGODB_URI: uri, ...PROTECTED_BASE, SMTP_USER: 'u', SMTP_PASSWORD: 'p' });
    assert.equal(ok.smtp.tls, 'starttls');
    assert.equal(ok.smtp.user, 'u');
  }
});

test('env: upload settings have safe defaults, are checked, and staging and production must name the storage, the address and the scanner', () => {
  const dev = loadEnv({});
  assert.equal(dev.uploadScanner.mode, 'none');
  assert.equal(dev.uploadUrlTtlSeconds, 900);
  assert.equal(dev.uploadCaps.PRODUCT_IMAGE, 5 * 1024 * 1024);
  assert.ok(dev.assetStorageDir.startsWith('/'), 'development gets a private folder under the system temp directory');
  assert.equal(loadEnv({ UPLOAD_MAX_BYTES_INVOICE: '2097152' }).uploadCaps.INVOICE, 2097152);
  assert.throws(() => loadEnv({ UPLOAD_MAX_BYTES_INVOICE: '99999999999' }), /UPLOAD_MAX_BYTES_INVOICE/);
  assert.throws(() => loadEnv({ UPLOAD_URL_TTL_SECONDS: '5' }), /UPLOAD_URL_TTL_SECONDS/);
  assert.throws(() => loadEnv({ ASSET_STORAGE_DIR: 'relative/dir' }), /ASSET_STORAGE_DIR must be an absolute path/);
  assert.throws(() => loadEnv({ UPLOAD_SCANNER: 'defender' }), /UPLOAD_SCANNER/);
  assert.throws(() => loadEnv({ UPLOAD_SCANNER: 'clamd', CLAMD_PORT: '0' }), /CLAMD_PORT/);
  assert.throws(() => loadEnv({ UPLOAD_SCANNER: 'clamd', CLAMD_HOST: 'bad host!' }), /CLAMD_HOST/);
  assert.deepEqual(loadEnv({ UPLOAD_SCANNER: 'clamd', CLAMD_HOST: 'scan.dummy-host.net', CLAMD_PORT: '3311' }).uploadScanner, {
    mode: 'clamd',
    host: 'scan.dummy-host.net',
    port: 3311,
  });
  assert.throws(() => loadEnv({ API_PUBLIC_URL: 'https://api.dummy-host.net/some/path' }), /API_PUBLIC_URL/);
  const uri = 'mongodb+srv://u:p@cluster.example.net/?retryWrites=true';
  for (const NODE_ENV of ['staging', 'production']) {
    const base = { NODE_ENV, MONGODB_URI: uri, ...PROTECTED_BASE, SMTP_USER: 'u', SMTP_PASSWORD: 'p' };
    assert.doesNotThrow(() => loadEnv(base));
    for (const [name, pattern] of [
      ['API_PUBLIC_URL', /API_PUBLIC_URL is required/],
      ['ASSET_STORAGE_DIR', /ASSET_STORAGE_DIR is required/],
      ['UPLOAD_SCANNER', /UPLOAD_SCANNER/],
    ]) {
      const without = { ...base };
      delete without[name];
      assert.throws(() => loadEnv(without), pattern, `${NODE_ENV} without ${name}`);
    }
    assert.throws(() => loadEnv({ ...base, API_PUBLIC_URL: 'http://api.dummy-host.net' }), /must use https/);
  }
});
