import test from 'node:test';
import assert from 'node:assert/strict';
import { PICTURE_DEFAULT_MAX_BYTES, checkPicture, sha256Hex, uploadPicture } from '../lib/upload.js';

const ID = 'ab'.repeat(12);
const TOKEN = 'one-time-token-0123456789';
const fileOf = (name, type, bytes) => ({ name, type, size: bytes.length, arrayBuffer: async () => bytes.buffer.slice(0) });
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);

test('checkPicture: only JPEG, PNG and WebP, a name that agrees with the type, a size within the cap', () => {
  assert.deepEqual(checkPicture({ name: 'a.png', type: 'image/png', size: 10 }), { ok: true });
  assert.deepEqual(checkPicture({ name: 'A.JPEG', type: 'image/jpeg', size: 10 }), { ok: true });
  assert.deepEqual(checkPicture({ name: 'a.webp', type: 'image/webp', size: 10 }), { ok: true });
  const reason = (f) => checkPicture(f).reason;
  assert.equal(reason({ name: 'a.svg', type: 'image/svg+xml', size: 10 }), 'TYPE_NOT_ALLOWED');
  assert.equal(reason({ name: 'a.gif', type: 'image/gif', size: 10 }), 'TYPE_NOT_ALLOWED');
  assert.equal(reason({ name: 'a.pdf', type: 'application/pdf', size: 10 }), 'TYPE_NOT_ALLOWED');
  assert.equal(reason({ name: 'a.jpg', type: 'image/png', size: 10 }), 'EXTENSION_MISMATCH');
  assert.equal(reason({ name: 'noext', type: 'image/png', size: 10 }), 'EXTENSION_MISMATCH');
  assert.equal(reason({ name: 'a.png', type: 'image/png', size: 0 }), 'SIZE_NOT_VALID');
  assert.equal(reason({ name: 'a.png', type: 'image/png', size: 1.5 }), 'SIZE_NOT_VALID');
  assert.equal(reason({ name: 'a.png', type: 'image/png', size: PICTURE_DEFAULT_MAX_BYTES + 1 }), 'FILE_TOO_LARGE');
  assert.equal(checkPicture({ name: 'a.png', type: 'image/png', size: PICTURE_DEFAULT_MAX_BYTES }).ok, true);
});

test('sha256Hex gives the known digest, lower-case, 64 characters', async () => {
  const empty = await sha256Hex(new Uint8Array(0));
  assert.equal(empty, 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.match(await sha256Hex(PNG), /^[a-f0-9]{64}$/);
  await assert.rejects(() => sha256Hex(PNG, null), /NO_CRYPTO/);
});

function rig({ intent, put, complete } = {}) {
  const sent = [];
  const puts = [];
  const send = async (method, path, body) => {
    sent.push({ method, path, body });
    if (path.endsWith('/upload-intents'))
      return (
        intent ?? {
          ok: true,
          status: 200,
          data: {
            id: ID,
            requiredHeaders: { 'Content-Type': 'image/png', 'X-Upload-Token': TOKEN },
            maxBytes: 5242880,
            status: 'PENDING_UPLOAD',
          },
        }
      );
    return complete ?? { ok: true, status: 200, data: { id: ID, status: 'AVAILABLE' } };
  };
  const fetchImpl = async (url, init) => {
    puts.push({ url, init });
    return (
      put ??
      new Response(JSON.stringify({ data: { id: ID, status: 'UPLOADED' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    );
  };
  return { sent, puts, opts: { send, fetchImpl, cookieText: '__Host-kpf_csrf=CSRF%20X; other=1' } };
}

test('uploadPicture: intent, bytes through the relay with the token and CSRF value, then complete with the checksum', async () => {
  const { sent, puts, opts } = rig();
  const r = await uploadPicture(fileOf('banner.png', 'image/png', PNG), 'AD_BANNER', opts);
  assert.deepEqual(r, { ok: true, assetId: ID });
  assert.deepEqual(sent[0], {
    method: 'POST',
    path: '/admin/assets/upload-intents',
    body: { fileName: 'banner.png', contentType: 'image/png', sizeBytes: PNG.length, purpose: 'AD_BANNER' },
  });
  assert.equal(puts.length, 1);
  assert.equal(puts[0].url, `/bff/api/assets/${ID}/content`);
  assert.equal(puts[0].init.method, 'PUT');
  assert.equal(puts[0].init.headers['x-upload-token'], TOKEN);
  assert.equal(puts[0].init.headers['content-type'], 'image/png');
  assert.equal(puts[0].init.headers['x-csrf-token'], 'CSRF X');
  assert.equal(puts[0].init.body.byteLength, PNG.length);
  assert.equal(puts[0].init.credentials, 'same-origin');
  assert.equal(sent[1].method, 'POST');
  assert.equal(sent[1].path, `/assets/${ID}/complete`);
  assert.deepEqual(sent[1].body, { uploadToken: TOKEN, checksumSha256: await sha256Hex(PNG) });
});

test('uploadPicture: a file that fails the quick check never reaches the server', async () => {
  const { sent, puts, opts } = rig();
  const r = await uploadPicture(fileOf('a.svg', 'image/svg+xml', PNG), 'AD_BANNER', opts);
  assert.deepEqual([r.ok, r.step, r.reason], [false, 'check', 'TYPE_NOT_ALLOWED']);
  assert.equal(sent.length + puts.length, 0);
});

test('uploadPicture: each step reports where it stopped and the fixed reason the server gave', async () => {
  const refusedIntent = rig({ intent: { ok: false, status: 422, code: 'UPLOAD_REJECTED', reason: 'FILE_TOO_LARGE', errors: [] } });
  let r = await uploadPicture(fileOf('a.png', 'image/png', PNG), 'AD_BANNER', refusedIntent.opts);
  assert.deepEqual([r.ok, r.step, r.status, r.code, r.reason], [false, 'intent', 422, 'UPLOAD_REJECTED', 'FILE_TOO_LARGE']);
  assert.equal(refusedIntent.puts.length, 0);

  const odd = rig({ intent: { ok: true, status: 200, data: { id: 'short', requiredHeaders: {} } } });
  r = await uploadPicture(fileOf('a.png', 'image/png', PNG), 'AD_BANNER', odd.opts);
  assert.deepEqual([r.step, r.reason], ['intent', 'INTENT_NOT_USABLE']);

  const refusedBytes = rig({
    put: new Response(JSON.stringify({ code: 'UPLOAD_REJECTED', meta: { reason: 'SIZE_MISMATCH' } }), {
      status: 422,
      headers: { 'content-type': 'application/problem+json' },
    }),
  });
  r = await uploadPicture(fileOf('a.png', 'image/png', PNG), 'AD_BANNER', refusedBytes.opts);
  assert.deepEqual([r.step, r.status, r.reason], ['bytes', 422, 'SIZE_MISMATCH']);
  assert.equal(refusedBytes.sent.length, 1, 'complete is not called after a refused upload');

  const refusedDecode = rig({ complete: { ok: false, status: 422, code: 'UPLOAD_REJECTED', reason: 'NOT_A_VALID_FILE' } });
  r = await uploadPicture(fileOf('a.png', 'image/png', PNG), 'AD_BANNER', refusedDecode.opts);
  assert.deepEqual([r.step, r.reason], ['complete', 'NOT_A_VALID_FILE']);

  const notReady = rig({ complete: { ok: true, status: 200, data: { id: ID, status: 'SCANNING' } } });
  r = await uploadPicture(fileOf('a.png', 'image/png', PNG), 'AD_BANNER', notReady.opts);
  assert.deepEqual([r.ok, r.step, r.reason], [false, 'complete', 'NOT_AVAILABLE']);
});

test('uploadPicture: a network failure while sending the bytes is reported, not thrown', async () => {
  const { opts } = rig();
  opts.fetchImpl = async () => {
    throw new Error('offline');
  };
  const r = await uploadPicture(fileOf('a.png', 'image/png', PNG), 'AD_BANNER', opts);
  assert.deepEqual([r.ok, r.step, r.code], [false, 'bytes', 'NETWORK']);
});

test('uploadProblemKey: a fixed reason wins, then the status; every reason has words in both languages', async () => {
  const { uploadProblemKey, UPLOAD_REASONS } = await import('../lib/upload.js');
  const { messages } = await import('../lib/i18n.js');
  assert.equal(uploadProblemKey({ reason: 'FILE_TOO_LARGE', status: 413 }), 'up_r_FILE_TOO_LARGE');
  assert.equal(uploadProblemKey({ reason: 'SOMETHING_NEW', status: 422 }), 'up_failed');
  assert.equal(uploadProblemKey({ status: 0, code: 'NETWORK' }), 'up_network');
  assert.equal(uploadProblemKey({ status: 403 }), 'up_denied');
  assert.equal(uploadProblemKey({ status: 410 }), 'up_r_EXPIRED');
  assert.equal(uploadProblemKey({ status: 429 }), 'up_busy');
  assert.equal(uploadProblemKey({ status: 503, code: 'SCANNER_UNAVAILABLE' }), 'up_scanner');
  assert.equal(uploadProblemKey({ status: 500 }), 'up_failed');
  for (const lang of ['en', 'hi'])
    for (const key of [...UPLOAD_REASONS.map((r) => `up_r_${r}`), 'up_network', 'up_denied', 'up_busy', 'up_scanner', 'up_failed'])
      assert.ok(messages[lang][key], `${lang} ${key}`);
});
