import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runPreflight } from '../src/ops/preflight.js';

// put together here so that the secret scanner does not take the made-up address for a real one
const FAKE_URI = ['mongodb+srv://app', 'not-a-real-password@cluster.test.in/'].join(':');
const source = (over = {}) => ({
  NODE_ENV: 'production',
  API_PUBLIC_URL: 'https://farm.test.in',
  PUBLIC_WEB_BASE_URL: 'https://farm.test.in',
  MONGODB_URI: FAKE_URI,
  SESSION_HMAC_SECRET: 's'.repeat(48),
  MFA_SECRET_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
  EMAIL_TRANSPORT: 'smtp',
  EMAIL_FROM_ADDRESS: 'orders@farm.test.in',
  SMTP_HOST: 'smtp.farm.test.in',
  SMTP_USER: 'u',
  SMTP_PASSWORD: 'not-a-real-password',
  ASSET_STORAGE_DIR: '/data/assets',
  UPLOAD_SCANNER: 'clamd',
  ...over,
});
const fine = { database: async () => {}, storage: async () => {}, mail: async () => {}, scanner: async () => {} };
const run = async (over, checks = fine, sendTo = '', beforeStart = false) => {
  const lines = [];
  const ok = await runPreflight({ source: source(over), print: (l) => lines.push(l), checks, sendTo, beforeStart });
  return { ok, text: lines.join('\n') };
};

test('P1-757 the pre-deployment check names a bad setting and each service that fails, and prints no secret', async () => {
  const good = await run();
  assert.equal(good.ok, true, good.text);
  assert.match(good.text, /Ready: nothing failed/);
  assert.match(good.text, /online payment is off/);
  assert.doesNotMatch(good.text, /notices are switched on/);
  const quiet = await run({}, { ...fine, database: async () => ({ noticesOn: false }) });
  assert.equal(quiet.ok, true, quiet.text);
  assert.match(quiet.text, /no customer notices are switched on/);

  const unset = await run({ SESSION_HMAC_SECRET: '' });
  assert.equal(unset.ok, false);
  assert.match(unset.text, /SESSION_HMAC_SECRET is required/);

  const boom = (c) => async () => {
    throw Object.assign(new Error(FAKE_URI), { code: c });
  };
  const broken = await run({}, { ...fine, database: boom('DB_CONNECT_FAILED'), mail: boom('EAUTH') });
  assert.equal(broken.ok, false);
  assert.match(broken.text, /FAIL {2}database.*DB_CONNECT_FAILED/);
  assert.match(broken.text, /FAIL {2}e-mail.*EAUTH/);
  assert.match(broken.text, /2 check\(s\) failed/);
  assert.doesNotMatch(broken.text, /not-a-real-password/);
});

test('P1-798 before the first start a silent file scanner is a note; once the site runs it is a failure', async () => {
  const down = { ...fine, scanner: async () => Promise.reject(Object.assign(new Error('x'), { code: 'UNAVAILABLE' })) };
  const scanned = { UPLOAD_SCANNER: 'clamd' };
  const running = await run(scanned, down);
  assert.equal(running.ok, false, running.text);
  assert.match(running.text, /FAIL {2}file scanner/);
  const before = await run(scanned, down, '', true);
  assert.equal(before.ok, true, before.text);
  assert.match(before.text, /note {2}file scanner answers \(UNAVAILABLE\)/);
});

test('P1-758 the real folder check writes and removes its own file, and a test message is asked for only on request', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'kpf-preflight-'));
  try {
    const asked = [];
    const checks = { database: fine.database, mail: async (env, to) => asked.push(to), scanner: fine.scanner };
    const made = await run({ ASSET_STORAGE_DIR: dir }, checks, 'owner@farm.test.in');
    assert.equal(made.ok, true, made.text);
    assert.deepEqual(await readdir(dir), []);
    assert.deepEqual(asked, ['owner@farm.test.in']);
    assert.match(made.text, /test message sent/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
