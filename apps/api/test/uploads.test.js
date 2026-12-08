// The upload pipeline without a database: private storage, the file inspector, the malware scanner client, and the service rules
// (token, state changes, refusals, the clean-up job) against a small in-memory stand-in for the collection (helpers/fake-db.js).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import sharp from 'sharp';
import { ObjectId } from 'mongodb';
import { createFileStorage, StorageError } from '../src/uploads/storage.js';
import { inspectFile, sniffType } from '../src/uploads/inspect.js';
import { createScanner, ScannerUnavailableError } from '../src/uploads/scanner.js';
import { createAssetService } from '../src/services/asset-service.js';
import { purgeAbandonedUploads } from '../src/worker/jobs.js';
import { loadEnv } from '../src/config/env.js';
import { createFakeDb, fakeClient } from './helpers/fake-db.js';

const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
// every file (not folder) under a directory, however deep
const filesUnder = async (dir) => (await fsp.readdir(dir, { recursive: true, withFileTypes: true })).filter((e) => e.isFile());
const tmpRoot = () => fsp.mkdtemp(path.join(os.tmpdir(), 'kpf-up-test-'));
const picture = (format = 'jpeg', width = 40, height = 20) => {
  const image = sharp({ create: { width, height, channels: 3, background: '#c33' } });
  return image[format]().toBuffer();
};

// ---------------------------------------------------------------- storage
test('storage: bytes are counted while they arrive, stored under a random key, with private permissions, and never overwritten', async () => {
  const root = await tmpRoot();
  const storage = createFileStorage({ rootDir: root });
  const data = Buffer.from('hello upload');
  const got = await storage.receive(Readable.from([data.subarray(0, 5), data.subarray(5)]), { maxBytes: 100 });
  assert.match(got.key, /^[a-f0-9]{32}$/);
  assert.equal(got.bytes, data.length);
  assert.equal(got.sha256, sha256(data));
  assert.deepEqual(await storage.read('quarantine', got.key, { maxBytes: 100 }), data);
  const file = path.join(root, 'quarantine', got.key.slice(0, 2), got.key);
  assert.equal((await fsp.stat(file)).mode & 0o777, 0o600, 'only the server user can read it');
  assert.equal((await fsp.stat(path.join(root, 'quarantine'))).mode & 0o777, 0o700);
  // a second file never replaces the first, even if the same key came up
  const fixed = createFileStorage({ rootDir: root, newKey: () => 'a'.repeat(32) });
  await fixed.put(Buffer.from('one'));
  await assert.rejects(() => fixed.put(Buffer.from('two')), { code: 'EEXIST' });
  assert.deepEqual(await fixed.read('assets', 'a'.repeat(32), { maxBytes: 10 }), Buffer.from('one'));
  assert.deepEqual(await fsp.readdir(path.join(root, 'tmp')), [], 'no partial file is left behind after a failure');
});

test('storage: a body over the cap stops at the cap and leaves nothing; a reader refuses a bigger stored file', async () => {
  const root = await tmpRoot();
  const storage = createFileStorage({ rootDir: root });
  let sent = 0;
  // Not truly endless: it ends after 8 MiB, so a missing cap makes the assertions below fail instead of hanging the test run.
  const endless = new Readable({
    read() {
      sent += 1024;
      this.push(sent > 8 * 1024 * 1024 ? null : Buffer.alloc(1024, 1));
    },
  });
  await assert.rejects(
    () => storage.receive(endless, { maxBytes: 4096 }),
    (e) => e instanceof StorageError && e.code === 'TOO_LARGE',
  );
  assert.ok(sent < 256 * 1024, 'reading stopped soon after the cap, not after an endless stream');
  assert.deepEqual(await fsp.readdir(path.join(root, 'tmp')), []);
  assert.deepEqual(await fsp.readdir(path.join(root, 'quarantine')), []);
  const ok = await storage.receive(Readable.from([Buffer.alloc(50)]), { maxBytes: 100 });
  await assert.rejects(() => storage.read('quarantine', ok.key, { maxBytes: 10 }), { code: 'TOO_LARGE' });
});

test('storage: a key that is not 32 hex characters, or a zone that does not exist, never reaches the file system', async () => {
  const storage = createFileStorage({ rootDir: await tmpRoot() });
  for (const key of ['../../etc/passwd', 'A'.repeat(32), 'a'.repeat(31), 'a'.repeat(33), '', null, undefined, 42, `${'a'.repeat(30)}/.`])
    await assert.rejects(() => storage.read('quarantine', key, { maxBytes: 1 }), { code: 'BAD_KEY' }, String(key));
  await assert.rejects(() => storage.remove('..', 'a'.repeat(32)), { code: 'BAD_KEY' });
  await assert.rejects(() => storage.read('tmp', 'a'.repeat(32), { maxBytes: 1 }), { code: 'BAD_KEY' });
  await assert.rejects(() => storage.read('quarantine', 'b'.repeat(32), { maxBytes: 1 }), { code: 'NOT_FOUND' });
  await storage.remove('quarantine', 'b'.repeat(32)); // removing what is already gone is fine
  assert.throws(() => createFileStorage({ rootDir: 'relative/path' }), /absolute/);
});

test('storage: old partial files are swept and new ones are kept', async () => {
  const root = await tmpRoot();
  const storage = createFileStorage({ rootDir: root });
  await storage.init();
  const old = path.join(root, 'tmp', 'old.part');
  const fresh = path.join(root, 'tmp', 'fresh.part');
  const other = path.join(root, 'tmp', 'keep.txt');
  for (const f of [old, fresh, other]) await fsp.writeFile(f, 'x');
  const past = new Date(Date.now() - 3 * 3600 * 1000);
  await fsp.utimes(old, past, past);
  assert.equal(await storage.sweepTemp({ olderThanMs: 3600 * 1000 }), 1);
  assert.deepEqual((await fsp.readdir(path.join(root, 'tmp'))).sort(), ['fresh.part', 'keep.txt']);
});

// ---------------------------------------------------------------- inspector
test('inspector: a picture is decoded and written again, so hidden data and appended bytes do not survive', async () => {
  const source = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#c33' } })
    .jpeg()
    .withExif({ IFD0: { Copyright: 'SECRET-OWNER-NAME' } })
    .toBuffer();
  assert.ok(source.includes(Buffer.from('SECRET-OWNER-NAME')), 'the fixture really carries the hidden data');
  const tampered = Buffer.concat([source, Buffer.from('<script>alert(1)</script>')]);
  const r = await inspectFile({ declaredType: 'image/jpeg', buffer: tampered });
  assert.equal(r.ok, true);
  assert.equal(r.reencoded, true);
  assert.deepEqual([r.width, r.height], [40, 20]);
  assert.ok(!r.output.includes(Buffer.from('SECRET-OWNER-NAME')));
  assert.ok(!r.output.includes(Buffer.from('<script>')));
  assert.equal(sniffType(r.output), 'image/jpeg');
  for (const [format, type] of [
    ['png', 'image/png'],
    ['webp', 'image/webp'],
  ])
    assert.equal((await inspectFile({ declaredType: type, buffer: await picture(format) })).ok, true, type);
});

test('inspector: what the content is decides, never what the sender said', async () => {
  const jpeg = await picture('jpeg');
  const png = await picture('png');
  const reason = async (declaredType, buffer) => (await inspectFile({ declaredType, buffer })).reason;
  assert.equal(await reason('image/png', jpeg), 'TYPE_MISMATCH');
  assert.equal(await reason('image/jpeg', png), 'TYPE_MISMATCH');
  assert.equal(await reason('image/jpeg', Buffer.from('not a picture at all')), 'NOT_A_VALID_FILE');
  assert.equal(await reason('image/jpeg', jpeg.subarray(0, 30)), 'NOT_A_VALID_FILE', 'cut short');
  assert.equal(await reason('image/jpeg', Buffer.from('GIF89a......')), 'NOT_A_VALID_FILE');
  assert.equal(await reason('image/jpeg', Buffer.alloc(0)), 'NOT_A_VALID_FILE');
  assert.equal(await reason('application/pdf', png), 'TYPE_MISMATCH');
  assert.equal(await reason('text/csv', png), 'TYPE_MISMATCH');
  for (const t of ['image/svg+xml', 'text/html', 'application/zip', 'application/octet-stream', undefined])
    assert.equal(await reason(t, Buffer.from('<svg onload="alert(1)"/>')), 'TYPE_MISMATCH', String(t));
});

test('inspector: a picture with too many pixels, and an animated picture, are refused', async () => {
  const huge = await sharp({ create: { width: 7000, height: 6000, channels: 3, background: '#fff' } })
    .png({ compressionLevel: 9 })
    .toBuffer();
  assert.ok(huge.length < 1024 * 1024, 'a small file that decodes to 42 million pixels');
  assert.equal((await inspectFile({ declaredType: 'image/png', buffer: huge })).reason, 'IMAGE_TOO_LARGE');
  const f1 = await picture('png', 10, 10);
  const f2 = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#00f' } })
    .png()
    .toBuffer();
  const animated = await sharp([f1, f2], { join: { animated: true } })
    .webp()
    .toBuffer();
  assert.equal((await inspectFile({ declaredType: 'image/webp', buffer: animated })).ok, false);
});

test('inspector: a PDF must look like one and must not name a script, a launch action or an attachment (even hidden by an escape)', async () => {
  const pdf = (body) => Buffer.from(`%PDF-1.4\n${body}\ntrailer<<>>\n%%EOF\n`);
  assert.equal((await inspectFile({ declaredType: 'application/pdf', buffer: pdf('1 0 obj<</Type/Page>>endobj') })).ok, true);
  assert.equal(
    (await inspectFile({ declaredType: 'application/pdf', buffer: pdf('1 0 obj<</Type/Catalog/OpenAction[3 0 R/Fit]>>endobj') })).ok,
    true,
    'a normal open action is fine',
  );
  for (const evil of [
    '<</S/JavaScript/JS(x)>>',
    '<</S/Launch>>',
    '<</Type/EmbeddedFile>>',
    '<</S/J#61vaScript>>',
    '<</AA<</JS 1 0 R>>>>',
    '<</S/SubmitForm>>',
  ])
    assert.equal((await inspectFile({ declaredType: 'application/pdf', buffer: pdf(evil) })).reason, 'ACTIVE_CONTENT', evil);
  assert.equal(
    (await inspectFile({ declaredType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\nno end marker') })).reason,
    'NOT_A_VALID_FILE',
  );
  assert.equal((await inspectFile({ declaredType: 'application/pdf', buffer: Buffer.from('MZ\x90 exe') })).reason, 'NOT_A_VALID_FILE');
});

test('inspector: a CSV is plain UTF-8 text; binary, other encodings and disguised files are refused', async () => {
  const csv = (b) => inspectFile({ declaredType: 'text/csv', buffer: Buffer.isBuffer(b) ? b : Buffer.from(b) });
  assert.equal((await csv('name,qty\nहेन,2\r\n')).ok, true, 'Hindi text is fine');
  assert.equal((await csv('﻿name,qty\n')).ok, true, 'a byte order mark is fine');
  assert.equal((await csv('a,b\u0000\n')).reason, 'NOT_A_VALID_FILE', 'NUL');
  assert.equal((await csv('a,b\u0007\n')).reason, 'NOT_A_VALID_FILE', 'bell');
  assert.equal((await csv(Buffer.from([0xff, 0xfe, 0x41, 0x00]))).reason, 'NOT_A_VALID_FILE', 'UTF-16, not UTF-8');
  assert.equal((await csv(Buffer.from([0x61, 0x2c, 0xe9, 0x0a]))).reason, 'NOT_A_VALID_FILE', 'Latin-1 text, not UTF-8');
  assert.equal((await csv('   \n\n')).reason, 'NOT_A_VALID_FILE', 'empty');
  assert.equal((await csv(await picture('png'))).reason, 'TYPE_MISMATCH');
  assert.equal((await csv(Buffer.from('%PDF-1.4\n%%EOF'))).reason, 'TYPE_MISMATCH');
});

// ---------------------------------------------------------------- scanner (a fake ClamAV daemon)
// Every fake daemon is closed when the file ends, even when an assertion failed half way: an open server would keep the test process
// alive forever instead of letting it fail (the mutation check relies on a broken rule failing a test, not hanging it).
const openDaemons = new Set();
after(() => Promise.all([...openDaemons].map((d) => d.close())));
async function fakeClamd(reply) {
  const seen = { command: null, bytes: 0 };
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    let buf = Buffer.alloc(0);
    socket.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      if (seen.command === null && buf.length >= 10) {
        seen.command = buf.subarray(0, 10).toString('latin1');
        buf = buf.subarray(10);
      }
      // chunks: 4-byte big-endian length then that many bytes; a zero length ends the stream
      while (seen.command !== null && buf.length >= 4) {
        const n = buf.readUInt32BE(0);
        if (n === 0) {
          if (reply === 'hang') return;
          socket.end(reply);
          return;
        }
        if (buf.length < 4 + n) break;
        seen.bytes += n;
        buf = buf.subarray(4 + n);
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const daemon = {
    server,
    seen,
    port: server.address().port,
    close: () => {
      openDaemons.delete(daemon);
      for (const socket of sockets) socket.destroy();
      return new Promise((r) => (server.listening ? server.close(() => r()) : r()));
    },
  };
  openDaemons.add(daemon);
  return daemon;
}

test('scanner: with no scanner every file is recorded as not scanned, never as clean', async () => {
  assert.deepEqual(await createScanner({ mode: 'none' }).scan(Buffer.from('x')), { result: 'NOT_SCANNED' });
  assert.throws(() => createScanner({ mode: 'defender' }), /none or clamd/);
});

test('scanner: clamd answers clean, infected (with the signature name), and every other case fails closed', async () => {
  const body = Buffer.alloc(150_000, 7); // more than two 64 KiB chunks
  const clean = await fakeClamd('stream: OK\0');
  assert.deepEqual(await createScanner({ mode: 'clamd', port: clean.port }).scan(body), { result: 'CLEAN' });
  assert.equal(clean.seen.command, 'zINSTREAM\0');
  assert.equal(clean.seen.bytes, body.length, 'every byte was sent');
  await clean.close();

  const infected = await fakeClamd('stream: Eicar-Test-Signature FOUND\0');
  assert.deepEqual(await createScanner({ mode: 'clamd', port: infected.port }).scan(body), {
    result: 'INFECTED',
    signature: 'Eicar-Test-Signature',
  });
  await infected.close();

  for (const reply of ['INSTREAM size limit exceeded. ERROR\0', 'garbage', '', 'stream: OK and more\0']) {
    const bad = await fakeClamd(reply);
    await assert.rejects(() => createScanner({ mode: 'clamd', port: bad.port }).scan(body), ScannerUnavailableError, JSON.stringify(reply));
    await bad.close();
  }
  const hang = await fakeClamd('hang');
  await assert.rejects(() => createScanner({ mode: 'clamd', port: hang.port, timeoutMs: 100 }).scan(body), { code: 'SCANNER_TIMEOUT' });
  await hang.close();
  // nothing listening: the daemon is down
  const closed = await fakeClamd('x');
  const port = closed.port;
  await closed.close();
  await assert.rejects(() => createScanner({ mode: 'clamd', port }).scan(body), ScannerUnavailableError);
});

// ---------------------------------------------------------------- service rules
async function setup({ scanner = createScanner({ mode: 'none' }), overrides = {} } = {}) {
  const env = loadEnv({ NODE_ENV: 'test', ...overrides });
  const db = createFakeDb();
  const root = await tmpRoot();
  const storage = createFileStorage({ rootDir: root });
  const logged = [];
  let now = new Date('2026-12-09T10:00:00Z');
  const clock = () => now;
  const service = createAssetService({
    client: fakeClient,
    db,
    config: env,
    clock,
    storage,
    scanner,
    log: (l, f) => logged.push({ l, ...f }),
  });
  const owner = { _id: new ObjectId(), principalType: 'CUSTOMER' };
  const assets = db.collection('fileAssets');
  const base = 'https://api.dummy-host.net';
  return { service, db, assets, storage, root, owner, base, logged, setNow: (d) => (now = d), env, clock };
}
async function intent(t, over = {}) {
  const buffer = over.buffer ?? (await picture('jpeg'));
  const body = { fileName: 'hen.jpg', contentType: 'image/jpeg', sizeBytes: buffer.length, purpose: 'PROFILE_IMAGE', ...over.body };
  const r = await t.service.createIntent({ user: over.user ?? t.owner, body, baseUrl: t.base, requestId: 'req-1', ip: '10.0.0.1' });
  return { r: r.data, buffer, token: r.data.requiredHeaders['X-Upload-Token'], id: r.data.id };
}
const send = (t, i, over = {}) =>
  t.service.receive({
    id: i.id,
    token: 'token' in over ? over.token : i.token,
    stream: Readable.from([over.buffer ?? i.buffer]),
    contentType: over.contentType ?? 'image/jpeg',
    contentLength: 'contentLength' in over ? over.contentLength : (over.buffer ?? i.buffer).length,
    baseUrl: t.base,
  });
const finish = (t, i, over = {}) =>
  t.service.complete({
    id: i.id,
    body: { uploadToken: over.token ?? i.token, checksumSha256: over.checksum ?? sha256(i.buffer) },
    baseUrl: t.base,
  });
const problem = (fn, status, code, reason) =>
  assert.rejects(
    fn,
    (e) => e.status === status && e.code === code && (reason === undefined || e.meta?.reason === reason),
    `${status} ${code} ${reason ?? ''}`,
  );

test('service: an intent returns an address, the headers to send and a one-time token, and stores only the token hash', async () => {
  const t = await setup();
  const { r, token, id } = await intent(t);
  assert.equal(r.status, 'PENDING_UPLOAD');
  assert.equal(r.uploadUrl, `${t.base}/api/v1/assets/${id}/content`);
  assert.equal(r.requiredHeaders['Content-Type'], 'image/jpeg');
  assert.ok(token.length >= 16 && token.length <= 512);
  assert.equal(r.checksumRequired, true);
  assert.equal(r.maxBytes, 5 * 1024 * 1024);
  assert.equal(new Date(r.expiresAt).getTime() - new Date('2026-12-09T10:00:00Z').getTime(), 900_000);
  const row = t.assets.rows[0];
  assert.equal(row.tokenHash, sha256(token));
  assert.ok(!JSON.stringify(row).includes(token), 'the token itself is never stored');
  assert.equal(row.displayName, 'hen.jpg');
  assert.equal(t.db.collection('auditEvents').rows.length, 0, 'a customer intent writes no audit event');
});

test('service: a management intent is audited with the facts and not the file name', async () => {
  const t = await setup();
  const manager = { _id: new ObjectId(), principalType: 'MANAGEMENT', managementRole: 'GENERAL_MANAGER', fullName: 'Test Manager' };
  const { id } = await intent(t, { user: manager, body: { purpose: 'PRODUCT_IMAGE', fileName: 'secret-customer-name.jpg' } });
  const events = t.db.collection('auditEvents').rows;
  assert.equal(events.length, 1);
  assert.equal(events[0].action, 'upload_intents.create');
  assert.equal(events[0].targetId, id);
  assert.equal(events[0].actorRole, 'GENERAL_MANAGER');
  assert.ok(!JSON.stringify(events[0]).includes('secret-customer-name'));
});

test('service: an intent is refused with a fixed reason and creates nothing', async () => {
  const t = await setup();
  const base = { fileName: 'a.jpg', contentType: 'image/jpeg', sizeBytes: 100, purpose: 'PROFILE_IMAGE' };
  const refuse = (over, reason) =>
    problem(
      () => t.service.createIntent({ user: t.owner, body: { ...base, ...over }, baseUrl: t.base, requestId: 'r', ip: 'i' }),
      422,
      'UPLOAD_REJECTED',
      reason,
    );
  await refuse({ contentType: 'image/svg+xml', fileName: 'a.svg' }, 'TYPE_NOT_ALLOWED');
  await refuse({ fileName: 'a.png' }, 'EXTENSION_MISMATCH');
  await refuse({ sizeBytes: 6 * 1024 * 1024 }, 'FILE_TOO_LARGE');
  await refuse({ purpose: 'INVOICE' }, 'TYPE_NOT_ALLOWED');
  await refuse({ purpose: 'NOPE' }, 'PURPOSE_NOT_SUPPORTED');
  assert.equal(t.assets.rows.length, 0);
});

test('service: the whole path works: bytes, then complete, and the stored file is a new, clean picture', async () => {
  const t = await setup();
  const i = await intent(t);
  const received = await send(t, i);
  assert.equal(received.data.status, 'UPLOADED');
  assert.equal(received.data.requiredHeaders, undefined, 'the token is not sent again');
  const row = () => t.assets.rows[0];
  assert.equal(row().receivedSha256, sha256(i.buffer));
  assert.equal((await t.storage.read('quarantine', row().quarantineKey, { maxBytes: 1e6 })).length, i.buffer.length);
  const done = await finish(t, i);
  assert.equal(done.data.status, 'AVAILABLE');
  assert.equal(row().status, 'AVAILABLE');
  assert.equal(row().quarantineKey, null, 'the original is gone from quarantine');
  assert.equal(row().scanResult, 'NOT_SCANNED');
  assert.equal(row().reencoded, true);
  assert.deepEqual([row().width, row().height], [40, 20]);
  const stored = await t.storage.read('assets', row().storageKey, { maxBytes: 1e6 });
  assert.equal(row().checksumSha256, sha256(stored));
  assert.equal(sniffType(stored), 'image/jpeg');
  // complete again: the same answer, nothing done twice
  const again = await finish(t, i);
  assert.deepEqual(again.data, done.data);
  assert.equal((await filesUnder(path.join(t.root, 'assets'))).length, 1);
});

test('service: the token is required for the bytes and for completing, and a wrong one changes nothing', async () => {
  const t = await setup();
  const i = await intent(t);
  for (const token of [undefined, '', 'short', 'x'.repeat(43), `${i.token}x`, i.token.slice(1)])
    await problem(() => send(t, i, { token }), 403, 'UPLOAD_TOKEN_INVALID');
  assert.equal(t.assets.rows[0].status, 'PENDING_UPLOAD');
  await send(t, i);
  await problem(() => finish(t, i, { token: 'y'.repeat(43) }), 403, 'UPLOAD_TOKEN_INVALID');
  assert.equal(t.assets.rows[0].status, 'UPLOADED');
});

test('service: bytes are accepted once, only before expiry, and only with the declared type', async () => {
  const t = await setup();
  const i = await intent(t);
  await problem(() => send(t, i, { contentType: 'image/png' }), 415, 'UNSUPPORTED_MEDIA_TYPE');
  assert.equal(t.assets.rows[0].status, 'PENDING_UPLOAD', 'a wrong header does not end the upload');
  await send(t, i, { contentType: 'IMAGE/JPEG; charset=binary' });
  await problem(() => send(t, i), 409, 'UPLOAD_ALREADY_RECEIVED');
  const late = await intent(t);
  t.setNow(new Date('2026-12-09T10:20:00Z'));
  await problem(() => send(t, late), 410, 'UPLOAD_EXPIRED');
  await problem(() => finish(t, late), 410, 'UPLOAD_EXPIRED');
});

test('service: too big or the wrong size ends the upload and removes the bytes', async () => {
  const t = await setup();
  const big = await intent(t);
  await problem(() => send(t, big, { contentLength: 6 * 1024 * 1024 }), 413, 'UPLOAD_REJECTED', 'FILE_TOO_LARGE');
  assert.equal(t.assets.rows[0].status, 'REJECTED');
  assert.equal(t.assets.rows[0].rejectReason, 'FILE_TOO_LARGE');

  const lie = await intent(t);
  await problem(() => send(t, lie, { contentLength: lie.buffer.length + 1 }), 422, 'UPLOAD_REJECTED', 'SIZE_MISMATCH');

  // no Content-Length (chunked): the count while receiving decides
  const t2 = await setup({ overrides: { UPLOAD_MAX_BYTES_PROFILE_IMAGE: '2048' } });
  const small = await intent(t2, { buffer: Buffer.alloc(1500, 1), body: { sizeBytes: 1500 } });
  await problem(
    () => send(t2, small, { buffer: Buffer.alloc(3000, 1), contentLength: undefined }),
    413,
    'UPLOAD_REJECTED',
    'FILE_TOO_LARGE',
  );
  const fewer = await intent(t2, { buffer: Buffer.alloc(1500, 1), body: { sizeBytes: 1500 } });
  await problem(() => send(t2, fewer, { buffer: Buffer.alloc(900, 1), contentLength: undefined }), 422, 'UPLOAD_REJECTED', 'SIZE_MISMATCH');
  assert.equal((await filesUnder(path.join(t2.root, 'quarantine'))).length, 0, 'no refused bytes are kept');
  assert.equal(t2.assets.rows.filter((r) => r.status === 'REJECTED').length, 2);
  // a rejected upload stays rejected and says why, every time
  await problem(() => finish(t2, small), 422, 'UPLOAD_REJECTED', 'FILE_TOO_LARGE');
  await problem(() => send(t2, small), 409, 'UPLOAD_ALREADY_RECEIVED');
});

test('service: complete refuses a wrong checksum, a disguised file, a bad picture, and a PDF with a script; each ends the upload for good', async () => {
  const cases = [
    ['checksum', { checksum: 'a'.repeat(64) }, 'CHECKSUM_MISMATCH', {}],
    ['type', {}, 'TYPE_MISMATCH', { buffer: await picture('png'), body: { fileName: 'x.jpg' } }],
    ['garbage', {}, 'NOT_A_VALID_FILE', { buffer: Buffer.from('this is not a jpeg'), body: { sizeBytes: 18 } }],
  ];
  for (const [name, over, reason, make] of cases) {
    const t = await setup();
    const i = await intent(t, make);
    await send(t, i);
    await problem(() => finish(t, i, over), 422, 'UPLOAD_REJECTED', reason);
    assert.equal(t.assets.rows[0].status, 'REJECTED', name);
    assert.equal(t.assets.rows[0].quarantineKey, null, `${name}: the quarantined bytes are gone`);
    assert.equal((await filesUnder(path.join(t.root, 'assets'))).length, 0, `${name}: nothing was published`);
    assert.equal((await filesUnder(path.join(t.root, 'quarantine'))).length, 0, `${name}: the quarantined file is deleted`);
    assert.ok(
      t.logged.some((l) => l.event === 'upload.rejected' && l.category === 'security' && l.reason === reason),
      `${name}: logged as a security event`,
    );
  }
  const t = await setup();
  const pdf = Buffer.from('%PDF-1.4\n<</S/JavaScript>>\n%%EOF');
  const i = await intent(t, {
    buffer: pdf,
    body: { purpose: 'TICKET_ATTACHMENT', fileName: 'bill.pdf', contentType: 'application/pdf', sizeBytes: pdf.length },
  });
  await send(t, i, { contentType: 'application/pdf' });
  await problem(() => finish(t, i), 422, 'UPLOAD_REJECTED', 'ACTIVE_CONTENT');
  assert.equal((await filesUnder(path.join(t.root, 'quarantine'))).length, 0, 'the quarantined PDF is deleted');
});

test('service: complete before the bytes arrive is a conflict and changes nothing', async () => {
  const t = await setup();
  const i = await intent(t);
  await problem(() => finish(t, i), 409, 'UPLOAD_NOT_RECEIVED');
  assert.equal(t.assets.rows[0].status, 'PENDING_UPLOAD');
});

test('service: a file the scanner calls infected is rejected and recorded; an unreachable scanner publishes nothing and can be retried', async () => {
  const infectedDaemon = await fakeClamd('stream: Eicar-Test-Signature FOUND\0');
  const t = await setup({ scanner: createScanner({ mode: 'clamd', port: infectedDaemon.port }) });
  const i = await intent(t);
  await send(t, i);
  await problem(() => finish(t, i), 422, 'UPLOAD_REJECTED', 'MALWARE_FOUND');
  assert.equal(t.assets.rows[0].scanResult, 'INFECTED');
  assert.equal(t.assets.rows[0].scanSignature, 'Eicar-Test-Signature');
  assert.equal((await filesUnder(path.join(t.root, 'assets'))).length, 0);
  await infectedDaemon.close();

  const down = await fakeClamd('x');
  const deadPort = down.port;
  await down.close();
  const t2 = await setup({ scanner: createScanner({ mode: 'clamd', port: deadPort }) });
  const j = await intent(t2);
  await send(t2, j);
  await problem(() => finish(t2, j), 503, 'SCANNER_UNAVAILABLE');
  assert.equal(t2.assets.rows[0].status, 'UPLOADED', 'back to UPLOADED, so the same call can be repeated');
  assert.equal((await filesUnder(path.join(t2.root, 'assets'))).length, 0, 'fail closed: nothing published');
  // the daemon comes back
  const up = await fakeClamd('stream: OK\0');
  const t3 = Object.assign(t2, {});
  t3.service = createAssetService({
    client: fakeClient,
    db: t2.db,
    config: t2.env,
    clock: t2.clock,
    storage: t2.storage,
    scanner: createScanner({ mode: 'clamd', port: up.port }),
  });
  assert.equal((await finish(t3, j)).data.status, 'AVAILABLE');
  assert.equal(t2.assets.rows[0].scanResult, 'CLEAN');
  await up.close();
});

test('service: two requests at once cannot both receive the bytes or both complete', async () => {
  let scans = 0;
  const counting = {
    mode: 'none',
    scan: async () => {
      scans += 1;
      return { result: 'NOT_SCANNED' };
    },
  };
  const t = await setup({ scanner: counting });
  const i = await intent(t);
  const first = await Promise.allSettled([send(t, i), send(t, i)]);
  assert.equal(first.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(t.assets.rows[0].status, 'UPLOADED');
  assert.equal((await filesUnder(path.join(t.root, 'quarantine'))).length, 1, 'one received file, not two');
  const both = await Promise.allSettled([finish(t, i), finish(t, i)]);
  assert.ok(both.some((r) => r.status === 'fulfilled' && r.value.data.status === 'AVAILABLE'));
  assert.equal(t.assets.rows[0].status, 'AVAILABLE');
  assert.equal((await filesUnder(path.join(t.root, 'assets'))).length, 1, 'one published file, not two');
  assert.equal(scans, 1, 'the file was checked once, not by both requests');
});

test('service: only an owner-shaped answer for a real upload; anything else has no owner', async () => {
  const t = await setup();
  const i = await intent(t);
  assert.deepEqual(await t.service.resourceFor(i.id), { ownerId: String(t.owner._id), purpose: 'PROFILE_IMAGE' });
  for (const id of ['not-an-id', '', undefined, 'f'.repeat(24), `${i.id}0`, { $ne: 1 }])
    assert.deepEqual(await t.service.resourceFor(id), { ownerId: '-' }, JSON.stringify(id));
});

// ---------------------------------------------------------------- clean-up job
test('clean-up: expired addresses and stale received files are closed and their bytes deleted; fresh ones and finished files are untouched', async () => {
  const t = await setup();
  const waiting = await intent(t); // expires, never sent
  const stale = await intent(t);
  await send(t, stale); // received, never completed
  const finished = await intent(t);
  await send(t, finished);
  await finish(t, finished);
  const fresh = await intent(t);
  await send(t, fresh);
  const live = await intent(t); // not expired yet at the moment of the run
  // a leftover quarantined original on a finished file
  const leftoverKey = await t.storage.put(Buffer.from('leftover'), 'quarantine');
  t.assets.rows.find((r) => String(r._id) === finished.id).quarantineKey = leftoverKey;
  // age things: the first two rows are old
  const old = new Date('2026-12-08T09:00:00Z');
  for (const id of [waiting.id, stale.id])
    Object.assign(
      t.assets.rows.find((r) => String(r._id) === id),
      { updatedAt: old },
    );
  t.assets.rows.find((r) => String(r._id) === waiting.id).expiresAt = new Date('2026-12-08T09:15:00Z');
  const partial = path.join(t.root, 'tmp', 'crash.part');
  await fsp.writeFile(partial, 'x');
  await fsp.utimes(partial, new Date('2026-12-09T05:00:00Z'), new Date('2026-12-09T05:00:00Z'));
  // the fresh-and-live rows keep their real "now" timestamps
  t.assets.rows.find((r) => String(r._id) === live.id).expiresAt = new Date('2026-12-09T10:10:00Z');

  assert.equal((await filesUnder(path.join(t.root, 'quarantine'))).length, 3, 'before: the stale file, the fresh file and the leftover');
  const res = await purgeAbandonedUploads({ db: t.db, storage: t.storage, hours: 24, clock: t.clock });
  assert.deepEqual(res, { expired: 1, abandoned: 1, leftovers: 1, temporaryFiles: 1 });
  assert.equal((await filesUnder(path.join(t.root, 'quarantine'))).length, 1, 'after: only the fresh file is still in quarantine');
  const status = (id) => t.assets.rows.find((r) => String(r._id) === id);
  assert.equal(status(waiting.id).status, 'REJECTED');
  assert.equal(status(waiting.id).rejectReason, 'EXPIRED');
  assert.equal(status(stale.id).status, 'REJECTED');
  assert.equal(status(stale.id).quarantineKey, null);
  assert.equal(status(finished.id).status, 'AVAILABLE');
  assert.equal(status(finished.id).quarantineKey, null);
  assert.equal(status(fresh.id).status, 'UPLOADED');
  assert.equal(status(live.id).status, 'PENDING_UPLOAD');
  await assert.rejects(() => t.storage.read('quarantine', leftoverKey, { maxBytes: 100 }), { code: 'NOT_FOUND' });
  const event = t.db.collection('auditEvents').rows.find((e) => e.action === 'UPLOADS_PURGED');
  assert.deepEqual(event.after, { expired: 1, abandoned: 1, leftovers: 1, temporaryFiles: 1 });
  assert.equal(event.actorRole, 'SYSTEM');
  // running it again changes nothing
  assert.deepEqual(await purgeAbandonedUploads({ db: t.db, storage: t.storage, hours: 24, clock: t.clock }), {
    expired: 0,
    abandoned: 0,
    leftovers: 0,
    temporaryFiles: 0,
  });
});
