import test from 'node:test';
import assert from 'node:assert/strict';
import { HANDOFF_COOKIE, createBff } from '../lib/bff.js';

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const req = (path, { method = 'POST', body, headers = {} } = {}) =>
  new Request(`http://portal.test${path}`, {
    method,
    headers: { host: 'portal.test', ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
function setup(handler) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, headers: Object.fromEntries(new Headers(init.headers)) });
    return handler(url);
  };
  return { bff: createBff({ apiOrigin: 'http://api.test', fetchImpl }), calls };
}
const SESSION = 'S'.repeat(43);

test('P1-563 redeeming a sign-up link keeps its session in an HttpOnly cookie and never gives it to the page', async () => {
  const expiresAt = new Date(Date.now() + 3600_000).toISOString();
  const { bff } = setup(() => json(200, { data: { sessionToken: SESSION, expiresAt, draft: { version: 1 } } }));
  const res = await bff.handoffRedeem(req('/bff/handoff/redeem', { body: { token: 't'.repeat(43) } }));
  assert.equal(res.status, 200);
  const [cookie] = res.headers.getSetCookie();
  assert.match(cookie, new RegExp(`^${HANDOFF_COOKIE}=${SESSION}; HttpOnly; Path=/; Secure; SameSite=Strict; Max-Age=\\d+$`));
  assert.ok(!(await res.text()).includes(SESSION));
});

test('P1-564 sign-up calls send the session as a bearer; without it nothing is sent; its end never signs a staff member out', async () => {
  const { bff, calls } = setup(() => json(401, { code: 'UNAUTHENTICATED' }));
  const none = await bff.handoffDraft(req('/bff/handoff/draft', { method: 'GET' }));
  assert.equal(none.status, 401);
  assert.equal(calls.length, 0);
  const res = await bff.handoffSubmit(
    req('/bff/handoff/submit', { body: {}, headers: { cookie: `${HANDOFF_COOKIE}=${SESSION}; __Host-kpf_admin=staff` } }),
  );
  assert.equal(calls[0].url, 'http://api.test/api/v1/handoff/submit');
  assert.equal(calls[0].headers.authorization, `Bearer ${SESSION}`);
  assert.equal(calls[0].headers.cookie, undefined);
  assert.deepEqual(res.headers.getSetCookie(), [`${HANDOFF_COOKIE}=; HttpOnly; Path=/; Secure; SameSite=Strict; Max-Age=0`]);
});

test('P1-565 the public pages refuse a request from another site', async () => {
  const { bff, calls } = setup(() => json(200, {}));
  for (const name of ['customerVerify', 'customerReset', 'handoffRedeem']) {
    const res = await bff[name](req('/bff/x', { body: { token: 'x' }, headers: { origin: 'https://elsewhere.test' } }));
    assert.equal(res.status, 403);
  }
  assert.equal(calls.length, 0);
});
