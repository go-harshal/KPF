import test from 'node:test';
import assert from 'node:assert/strict';
import { BREACH_RANGE_URL, createBreachCheck } from '../src/security/breach-check.js';
import { loadEnv } from '../src/config/env.js';
import { sha1Upper } from './helpers/breach-stub.js';

const PASSWORD = 'a test passphrase that leaked';
const HASH = sha1Upper(PASSWORD);
const answer =
  (body, ok = true, status = 200) =>
  async () => ({ ok, status, text: async () => body });

test('only the first 5 characters of the hash are sent, with padding asked for', async () => {
  const seen = [];
  const check = createBreachCheck({
    mode: 'hibp',
    fetchImpl: async (url, options) => {
      seen.push({ url, options });
      return { ok: true, status: 200, text: async () => `${HASH.slice(5)}:3\r\n` };
    },
  });
  assert.equal(await check.isBreached(PASSWORD), true);
  assert.equal(seen[0].url, BREACH_RANGE_URL + HASH.slice(0, 5));
  assert.equal(seen[0].options.headers['Add-Padding'], 'true');
  assert.equal(seen[0].options.redirect, 'error');
  assert.equal(seen[0].options.body, undefined);
  assert.equal(JSON.stringify(seen[0]).includes(HASH.slice(5)), false);
});

test('a padding row (count 0) and another suffix are not a match', async () => {
  const check = createBreachCheck({ mode: 'hibp', fetchImpl: answer(`${HASH.slice(5)}:0\n${'A'.repeat(35)}:9`) });
  assert.equal(await check.isBreached(PASSWORD), false);
  await check.assertNotBreached(PASSWORD);
});

test('a match is refused with the same code as the other password rules', async () => {
  const check = createBreachCheck({ mode: 'hibp', fetchImpl: answer(`${HASH.slice(5)}:1`) });
  await assert.rejects(check.assertNotBreached(PASSWORD), (e) => e.status === 422 && e.code === 'PASSWORD_REJECTED');
});

test('it is off unless switched on', async () => {
  const fetchImpl = async () => assert.fail('no call expected');
  assert.equal(await createBreachCheck({ fetchImpl }).isBreached(PASSWORD), false);
  assert.equal(await createBreachCheck({ mode: undefined, fetchImpl }).isBreached(PASSWORD), false);
});

test('an unreachable or failing service does not block the person, and the log holds no password or hash', async () => {
  const lines = [];
  const log = (level, fields) => lines.push({ level, ...fields });
  // AbortSignal.timeout does not keep Node alive by itself; a server's socket does, so the test holds the loop open the same way.
  const alive = setInterval(() => {}, 1000);
  for (const fetchImpl of [
    answer('', false, 503),
    async () => {
      throw new TypeError('fetch failed');
    },
    (url, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason))),
  ]) {
    assert.equal(await createBreachCheck({ mode: 'hibp', fetchImpl, timeoutMs: 20, log }).isBreached(PASSWORD), false);
  }
  clearInterval(alive);
  assert.equal(lines.length, 3);
  assert.equal(lines[2].reason, 'timeout');
  const text = JSON.stringify(lines);
  for (const secret of [PASSWORD, HASH, HASH.slice(0, 5), HASH.slice(5)]) assert.equal(text.includes(secret), false);
});

test('PASSWORD_BREACH_CHECK accepts none or hibp, and is none when unset', () => {
  assert.equal(loadEnv({ NODE_ENV: 'test' }).passwordBreachCheck, 'none');
  assert.equal(loadEnv({ NODE_ENV: 'test', PASSWORD_BREACH_CHECK: 'hibp' }).passwordBreachCheck, 'hibp');
  assert.throws(() => loadEnv({ NODE_ENV: 'test', PASSWORD_BREACH_CHECK: 'yes' }), /PASSWORD_BREACH_CHECK/);
});
