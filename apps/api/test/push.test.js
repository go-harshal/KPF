import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createFcmSender } from '../src/push/fcm.js';

// a key pair made for this run only
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });

test('P1-782 a push is signed with the service account key, the token is reused, and a removed app is reported as gone', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kpf-fcm-'));
  try {
    const file = path.join(dir, 'fcm.json');
    await writeFile(
      file,
      JSON.stringify({ client_email: 'push@test.invalid', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }),
    );
    const calls = [];
    const answers = [
      { ok: true, status: 200, body: { access_token: 'abc', expires_in: 3600 } },
      { ok: true, status: 200, body: {} },
      { ok: false, status: 404, body: { error: { details: [{ errorCode: 'UNREGISTERED' }] } } },
      { ok: false, status: 500, body: {} },
    ];
    const fetch = async (url, init) => {
      calls.push({ url: String(url), init });
      const a = answers.shift();
      return { ok: a.ok, status: a.status, json: async () => a.body };
    };
    const sender = createFcmSender({ projectId: 'kpf-test', serviceAccountFile: file, fetch });
    const message = { token: 'device-token-0001', title: 'T', body: 'B', link: 'app:/orders/1' };
    assert.equal(await sender.send(message), 'SENT');
    assert.equal(await sender.send(message), 'GONE');
    await assert.rejects(() => sender.send(message), { code: 'FCM_500' });

    const [auth, first] = calls;
    assert.equal(auth.url, 'https://oauth2.googleapis.com/token');
    const [head, claims, signature] = auth.init.body.get('assertion').split('.');
    assert.ok(crypto.verify('RSA-SHA256', Buffer.from(`${head}.${claims}`), publicKey, Buffer.from(signature, 'base64url')));
    assert.equal(JSON.parse(Buffer.from(claims, 'base64url')).iss, 'push@test.invalid');
    assert.equal(first.url, 'https://fcm.googleapis.com/v1/projects/kpf-test/messages:send');
    assert.equal(first.init.headers.authorization, 'Bearer abc');
    assert.deepEqual(JSON.parse(first.init.body).message.data, { link: 'app:/orders/1' });
    assert.equal(calls.filter((c) => c.url.includes('oauth2')).length, 1, 'the access token is reused');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
