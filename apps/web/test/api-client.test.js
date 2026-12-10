import test from 'node:test';
import assert from 'node:assert/strict';
import { apiGet, formatWhen, query } from '../lib/api-client.js';

const reply = (status, body) => async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('query keeps only values that are set, and encodes them', () => {
  assert.equal(query({ a: 1, b: '', c: undefined, d: null, e: 'x y&z' }), '?a=1&e=x%20y%26z');
  assert.equal(query({}), '');
  assert.equal(query({ role: undefined }), '');
});

test('apiGet goes through the portal relay and returns the page on success', async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url, init };
    return reply(200, { items: [{ id: 1 }], nextCursor: 'n', requestId: 'r' })();
  };
  const r = await apiGet('/admin/users?limit=5', { fetchImpl });
  assert.equal(seen.url, '/bff/api/admin/users?limit=5');
  assert.equal(seen.init.credentials, 'same-origin');
  assert.equal(r.ok, true);
  assert.deepEqual(r.page.items, [{ id: 1 }]);
  assert.equal(r.page.nextCursor, 'n');
});

test('apiGet returns the status and code for a refusal, and signs the person out on 401', async () => {
  let signedOut = 0;
  const onSignedOut = () => signedOut++;
  const denied = await apiGet('/x', { fetchImpl: reply(403, { code: 'FORBIDDEN' }), onSignedOut });
  assert.deepEqual([denied.ok, denied.status, denied.code, signedOut], [false, 403, 'FORBIDDEN', 0]);
  const out = await apiGet('/x', { fetchImpl: reply(401, { code: 'UNAUTHENTICATED' }), onSignedOut });
  assert.deepEqual([out.ok, out.status, signedOut], [false, 401, 1]);
});

test('apiGet reports a network failure and a non-JSON answer without throwing', async () => {
  const net = await apiGet('/x', {
    fetchImpl: async () => {
      throw new Error('offline');
    },
  });
  assert.deepEqual([net.ok, net.status, net.code], [false, 0, 'NETWORK']);
  const odd = await apiGet('/x', { fetchImpl: async () => new Response('<html>', { status: 502 }) });
  assert.deepEqual([odd.ok, odd.status, odd.code], [false, 502, null]);
});

test('formatWhen shows Indian time in the chosen language and tolerates bad input', () => {
  assert.match(formatWhen('2026-11-10T05:30:00Z', 'en'), /10 Nov 2026/);
  assert.match(formatWhen('2026-11-10T05:30:00Z', 'en'), /11:00/);
  assert.notEqual(formatWhen('2026-11-10T05:30:00Z', 'hi'), formatWhen('2026-11-10T05:30:00Z', 'en'));
  assert.equal(formatWhen('not a date', 'en'), '');
});
