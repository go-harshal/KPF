import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADMIN_COOKIE,
  CSRF_COOKIE,
  MAX_BODY_BYTES,
  MAX_UPLOAD_BYTES,
  createBff,
  parseApiOrigin,
  parseCookies,
  sessionCookies,
  clearedCookies,
  stripTokens,
  upstreamPath,
  sameOrigin,
} from '../lib/bff.js';

const ORIGIN = 'http://api.test';
const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const req = (path, { method = 'GET', body, headers = {} } = {}) =>
  new Request(`http://portal.test${path}`, {
    method,
    headers: { host: 'portal.test', ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
function setup(handler) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init, headers: Object.fromEntries(new Headers(init.headers)) });
    return handler(url, init, calls.length);
  };
  return { bff: createBff({ apiOrigin: ORIGIN, fetchImpl }), calls };
}
const cookiesOf = (res) => res.headers.getSetCookie();
const SESSION = { user: { id: 'u1', role: 'SUPER_ADMIN' }, accessToken: 'tok-secret-123', tokenType: 'Bearer', expiresInSeconds: 43200 };

test('parseApiOrigin accepts only a bare origin, and https in production', () => {
  assert.equal(parseApiOrigin('http://127.0.0.1:3000'), 'http://127.0.0.1:3000');
  assert.equal(parseApiOrigin('https://api.example.org/'), 'https://api.example.org');
  for (const bad of [undefined, '', 'ftp://x', 'https://x/api', 'https://x?a=1', 'https://u:p@x', 'nonsense'])
    assert.equal(parseApiOrigin(bad), null, String(bad));
  assert.equal(parseApiOrigin('http://x', { production: true }), null);
});

test('P1-569 in production plain http is accepted only when asked for, and only for a one-word private host name', () => {
  const opts = { production: true, privateHttp: true };
  assert.equal(parseApiOrigin('http://api:3000', opts), 'http://api:3000');
  for (const bad of ['http://api.example.org', 'http://10.0.0.5:3000', 'http://localhost:3000', 'http://[::1]:3000'])
    assert.equal(parseApiOrigin(bad, opts), null, bad);
  assert.equal(parseApiOrigin('http://api:3000', { production: true }), null);
});

test('cookies: HttpOnly Secure Strict for the session, readable for the CSRF value, both cleared on sign-out', () => {
  const [a, c] = sessionCookies({ accessToken: 'T', csrfToken: 'C', maxAgeSeconds: 100 });
  assert.match(a, new RegExp(`^${ADMIN_COOKIE}=T; HttpOnly; Path=/; Secure; SameSite=Strict; Max-Age=100$`));
  assert.match(c, new RegExp(`^${CSRF_COOKIE}=C; Path=/; Secure; SameSite=Strict; Max-Age=100$`));
  assert.ok(!/HttpOnly/.test(c));
  assert.ok(!/Domain/i.test(a + c));
  assert.ok(clearedCookies().every((x) => x.includes('Max-Age=0')));
  assert.deepEqual(parseCookies('a=1; b=2; a=3; bad; =x'), { a: '1', b: '2' });
});

test('stripTokens removes accessToken and refreshToken at any depth', () => {
  const out = stripTokens({
    data: { session: { accessToken: 'a', refreshToken: 'r', user: { id: 1 } }, list: [{ accessToken: 'x', ok: 1 }] },
  });
  assert.deepEqual(out, { data: { session: { user: { id: 1 } }, list: [{ ok: 1 }] } });
});

test('upstreamPath builds /api/v1 paths and refuses traversal, odd characters and the auth routes with their own handlers', () => {
  assert.equal(upstreamPath(['admin', 'orders', '65f0']), '/api/v1/admin/orders/65f0');
  assert.equal(upstreamPath(['auth', 'admin', 'mfa', 'enrol']), '/api/v1/auth/admin/mfa/enrol');
  const bad = [
    [],
    [''],
    ['..', 'x'],
    ['.'],
    ['a/b'],
    ['a', '%2e%2e'],
    ['a\\b'],
    ['a b'],
    ['a?x=1'],
    ['a#b'],
    ['auth', 'admin', 'login'],
    ['auth', 'login'],
    ['auth', 'refresh'],
    ['auth', 'admin', 'mfa', 'challenge'],
    ['auth', 'admin', 'bootstrap', 'claim'],
    ['auth', 'admin', 'activation', 'claim'],
    ['auth', 'admin', 'password', 'forgot'],
    ['auth', 'admin', 'password', 'reset'],
    Array(13).fill('a'),
    null,
  ];
  for (const b of bad) assert.equal(upstreamPath(b), null, JSON.stringify(b));
});

test('sameOrigin: no Origin passes, the same host passes, any other host fails', () => {
  assert.equal(sameOrigin(req('/x')), true);
  assert.equal(sameOrigin(req('/x', { headers: { origin: 'http://portal.test' } })), true);
  assert.equal(sameOrigin(req('/x', { headers: { origin: 'http://evil.test' } })), false);
  assert.equal(sameOrigin(req('/x', { headers: { origin: 'null' } })), false);
});

test('login: success sets the session cookies, hides the token from the page, forwards the client address', async () => {
  const { bff, calls } = setup(() =>
    json(200, { data: { resultType: 'AUTHENTICATED', session: SESSION }, requestId: 'r1' }, { 'x-csrf-token': 'csrf-abc-123456789' }),
  );
  const res = await bff.login(
    req('/bff/auth/login', {
      method: 'POST',
      body: { email: 'a@b.test', password: 'pw' },
      headers: { 'x-forwarded-for': '203.0.113.9', 'user-agent': 'Office-Browser/1.0' },
    }),
  );
  assert.equal(res.status, 200);
  const body = await res.text();
  assert.ok(!body.includes('tok-secret-123'), 'token must not reach the page');
  assert.equal(JSON.parse(body).data.session.user.id, 'u1');
  const set = cookiesOf(res);
  assert.equal(set.length, 2);
  assert.match(set[0], /^__Host-kpf_admin=tok-secret-123; HttpOnly;.*Max-Age=43200/);
  assert.match(set[1], /^__Host-kpf_csrf=csrf-abc-123456789;/);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(calls[0].url, `${ORIGIN}/api/v1/auth/admin/login`);
  assert.equal(calls[0].headers['x-forwarded-for'], '203.0.113.9');
  // PRD 19.2: the audit log records the person's browser, not the portal's own server.
  assert.equal(calls[0].headers['user-agent'], 'Office-Browser/1.0');
  assert.equal(calls[0].headers.cookie, undefined);
});

test('login: an MFA challenge sets no cookie; a wrong password passes the API problem through', async () => {
  let n = 0;
  const { bff } = setup(() =>
    ++n === 1
      ? json(200, { data: { resultType: 'MFA_CHALLENGE', challenge: { challengeId: 'c1', methods: ['TOTP'], expiresAt: 'x' } } })
      : json(401, { code: 'INVALID_CREDENTIALS', status: 401 }),
  );
  const a = await bff.login(req('/bff/auth/login', { method: 'POST', body: { email: 'a@b.test', password: 'pw' } }));
  assert.equal(a.status, 200);
  assert.deepEqual(cookiesOf(a), []);
  assert.equal((await a.json()).data.challenge.challengeId, 'c1');
  const b = await bff.login(req('/bff/auth/login', { method: 'POST', body: { email: 'a@b.test', password: 'bad' } }));
  assert.equal(b.status, 401);
  assert.equal((await b.json()).code, 'INVALID_CREDENTIALS');
  assert.ok(
    cookiesOf(b).every((c) => c.includes('Max-Age=0')),
    'a refused sign-in clears any old cookies',
  );
});

test('login: refuses a cross-site request, a non-JSON body, bad JSON and an oversize body before calling the API', async () => {
  const { bff, calls } = setup(() => json(200, {}));
  const post = (init) => bff.login(req('/bff/auth/login', { method: 'POST', ...init }));
  assert.equal((await post({ body: {}, headers: { origin: 'http://evil.test' } })).status, 403);
  assert.equal(
    (
      await bff.login(
        new Request('http://portal.test/x', { method: 'POST', headers: { host: 'portal.test', 'content-type': 'text/plain' }, body: 'x' }),
      )
    ).status,
    415,
  );
  assert.equal((await post({ body: '{not json' })).status, 400);
  assert.equal((await post({ body: 'x'.repeat(MAX_BODY_BYTES + 1) })).status, 413);
  assert.equal(calls.length, 0);
});

test('mfa: completing a challenge sets cookies; reauth needs the session cookie and forwards it with the CSRF header', async () => {
  const { bff, calls } = setup((url) =>
    url.endsWith('/mfa/challenge')
      ? json(200, { data: { resultType: 'AUTHENTICATED', session: SESSION } }, { 'x-csrf-token': 'csrf-abc-123456789' })
      : json(200, {}),
  );
  const ok = await bff.mfa(req('/bff/auth/mfa', { method: 'POST', body: { challengeId: 'c1', code: '123456' } }));
  assert.equal(cookiesOf(ok).length, 2);
  assert.equal(calls[0].headers.cookie, undefined, 'a login challenge carries no session');
  const noSession = await bff.mfa(req('/bff/auth/mfa', { method: 'POST', body: { challengeId: 'reauth', code: '123456' } }));
  assert.equal(noSession.status, 401);
  const re = await bff.mfa(
    req('/bff/auth/mfa', {
      method: 'POST',
      body: { challengeId: 'reauth', code: '123456' },
      headers: { cookie: `${ADMIN_COOKIE}=TOK`, 'x-csrf-token': 'CSRFVAL' },
    }),
  );
  assert.equal(re.status, 200);
  assert.equal(calls[1].headers.cookie, `${ADMIN_COOKIE}=TOK`);
  assert.equal(calls[1].headers['x-csrf-token'], 'CSRFVAL');
});

test('mfa: a wrong re-authentication code keeps the session; a refused session during re-authentication still signs out', async () => {
  const problem = (code) => json(401, { type: 'x', title: 't', status: 401, code });
  const headers = { cookie: `${ADMIN_COOKIE}=TOK`, 'x-csrf-token': 'CSRFVAL' };
  const send = (answer, challengeId) => {
    const { bff } = setup(() => answer);
    return bff.mfa(req('/bff/auth/mfa', { method: 'POST', body: { challengeId, code: '000000' }, headers }));
  };
  const wrong = await send(problem('MFA_CODE_INVALID'), 'reauth');
  assert.equal(wrong.status, 401);
  assert.equal(cookiesOf(wrong).length, 0, 'the cookies stay: only the code was wrong');
  const ended = await send(problem('UNAUTHENTICATED'), 'reauth');
  assert.equal(ended.status, 401);
  assert.ok(cookiesOf(ended).every((c) => c.includes('Max-Age=0')) && cookiesOf(ended).length === 2, 'a refused session is still cleared');
  const loginWrong = await send(problem('MFA_CODE_INVALID'), 'c1');
  assert.equal(cookiesOf(loginWrong).length, 2, 'a sign-in challenge has no session to keep, so nothing changes there');
});

test('logout: calls the API when there is a session, always clears the cookies, even if the API is down', async () => {
  const { bff, calls } = setup(() => {
    throw new Error('down');
  });
  const res = await bff.logout(req('/bff/auth/logout', { method: 'POST', headers: { cookie: `${ADMIN_COOKIE}=TOK; ${CSRF_COOKIE}=CV` } }));
  assert.equal(res.status, 204);
  assert.ok(cookiesOf(res).length === 2 && cookiesOf(res).every((c) => c.includes('Max-Age=0')));
  assert.equal(calls[0].url, `${ORIGIN}/api/v1/auth/logout`);
  assert.equal(calls[0].headers['x-csrf-token'], 'CV');
  const none = await bff.logout(req('/bff/auth/logout', { method: 'POST' }));
  assert.equal(none.status, 204);
  assert.equal(calls.length, 1, 'no session, no API call');
});

test('proxy: needs the cookie, adds it to the API call, forwards only allowed headers, never the browser cookie header as is', async () => {
  const { bff, calls } = setup(() =>
    json(200, { data: { items: [], nextCursor: null }, accessToken: 'leak' }, { etag: '"3"', 'set-cookie': 'evil=1', server: 'x' }),
  );
  assert.equal((await bff.proxy(req('/bff/api/admin/orders'), ['admin', 'orders'])).status, 401);
  assert.equal(calls.length, 0);
  const res = await bff.proxy(
    req('/bff/api/admin/orders?limit=5', {
      headers: { cookie: `${ADMIN_COOKIE}=TOK; other=1`, authorization: 'Bearer attacker', 'x-forwarded-host': 'evil', 'if-match': '"2"' },
    }),
    ['admin', 'orders'],
  );
  assert.equal(res.status, 200);
  assert.equal(calls[0].url, `${ORIGIN}/api/v1/admin/orders?limit=5`);
  assert.equal(calls[0].headers.cookie, `${ADMIN_COOKIE}=TOK`);
  assert.equal(calls[0].headers.authorization, undefined);
  assert.equal(calls[0].headers['x-forwarded-host'], undefined);
  assert.equal(calls[0].headers['if-match'], '"2"');
  assert.equal(res.headers.get('etag'), '"3"');
  assert.equal(res.headers.get('server'), null);
  assert.deepEqual(cookiesOf(res), [], 'the API cannot set cookies through the proxy');
  assert.ok(!(await res.text()).includes('leak'));
});

test('proxy: mutating calls need the same site, carry the CSRF header and idempotency key, and the body arrives intact', async () => {
  const { bff, calls } = setup(() => json(201, { data: { id: 'x' } }));
  const evil = await bff.proxy(
    req('/bff/api/admin/x', { method: 'POST', body: {}, headers: { cookie: `${ADMIN_COOKIE}=T`, origin: 'http://evil.test' } }),
    ['admin', 'x'],
  );
  assert.equal(evil.status, 403);
  const ok = await bff.proxy(
    req('/bff/api/admin/x', {
      method: 'POST',
      body: { a: 1 },
      headers: { cookie: `${ADMIN_COOKIE}=T`, 'x-csrf-token': 'CS', 'idempotency-key': 'k1' },
    }),
    ['admin', 'x'],
  );
  assert.equal(ok.status, 201);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers['x-csrf-token'], 'CS');
  assert.equal(calls[0].headers['idempotency-key'], 'k1');
  assert.deepEqual(JSON.parse(new TextDecoder().decode(calls[0].init.body)), { a: 1 });
});

test('proxy: the picture upload route alone carries the upload token and may be larger than a JSON call', async () => {
  const { bff, calls } = setup(() => json(200, { data: { id: 'a'.repeat(24), status: 'UPLOADED' } }));
  const id = 'a1'.repeat(12);
  const bytes = new Uint8Array(MAX_BODY_BYTES + 10).fill(7);
  const put = (path, headers = {}, body = bytes) =>
    bff.proxy(
      new Request(`http://portal.test${path}`, {
        method: 'PUT',
        headers: { host: 'portal.test', 'content-type': 'image/png', cookie: `${ADMIN_COOKIE}=T`, 'x-csrf-token': 'CS', ...headers },
        body,
      }),
      path.replace('/bff/api/', '').split('/'),
    );
  const ok = await put(`/bff/api/assets/${id}/content`, { 'x-upload-token': 'one-time-token-0123456789' });
  assert.equal(ok.status, 200);
  assert.equal(calls[0].headers['x-upload-token'], 'one-time-token-0123456789');
  assert.equal(calls[0].headers['content-type'], 'image/png');
  assert.equal(calls[0].headers['x-csrf-token'], 'CS');
  assert.equal(calls[0].init.body.byteLength, MAX_BODY_BYTES + 10);
  // Any other path: the header is not passed on and the ordinary limit holds.
  const other = await put('/bff/api/admin/x', { 'x-upload-token': 'one-time-token-0123456789' }, new Uint8Array(10));
  assert.equal(other.status, 200);
  assert.equal(calls[1].headers['x-upload-token'], undefined);
  assert.equal((await put('/bff/api/admin/x')).status, 413);
  // The picture route still has a ceiling.
  assert.equal(MAX_UPLOAD_BYTES, 25 * 1024 * 1024);
  const before = calls.length;
  const huge = await put(`/bff/api/assets/${id}/content`, { 'content-length': String(MAX_UPLOAD_BYTES + 1) }, new Uint8Array(1));
  assert.equal(huge.status, 413);
  assert.equal(calls.length, before, 'nothing is sent on when the declared size is over the ceiling');
  // A path that is not a 24-character id is an ordinary call.
  const odd = await put('/bff/api/assets/abc/content', { 'x-upload-token': 'one-time-token-0123456789' }, new Uint8Array(5));
  assert.equal(odd.status, 200);
  assert.equal(calls[calls.length - 1].headers['x-upload-token'], undefined);
});

test('proxy: a 401 from the API clears the cookies; a file download streams through with its headers', async () => {
  let n = 0;
  const { bff } = setup(() =>
    ++n === 1
      ? json(401, { code: 'UNAUTHENTICATED' })
      : new Response('FILEBYTES', {
          status: 200,
          headers: { 'content-type': 'application/vnd.ms-excel', 'content-disposition': 'attachment; filename="a.xlsx"' },
        }),
  );
  const r = (p) => bff.proxy(req(`/bff/api/${p.join('/')}`, { headers: { cookie: `${ADMIN_COOKIE}=T` } }), p);
  const a = await r(['admin', 'users']);
  assert.equal(a.status, 401);
  assert.equal(cookiesOf(a).length, 2);
  const f = await r(['admin', 'exports', 'e1', 'download']);
  assert.equal(await f.text(), 'FILEBYTES');
  assert.equal(f.headers.get('content-disposition'), 'attachment; filename="a.xlsx"');
  assert.equal(f.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(f.headers.get('cache-control'), 'no-store');
});

test('proxy: unsafe paths, odd methods, and an unreachable API give clean problems; no origin configured gives 503', async () => {
  const { bff } = setup(() => {
    throw new Error('down');
  });
  const c = { cookie: `${ADMIN_COOKIE}=T` };
  assert.equal((await bff.proxy(req('/x', { headers: c }), ['..', 'etc'])).status, 404);
  assert.equal((await bff.proxy(req('/x', { headers: c }), ['auth', 'admin', 'login'])).status, 404);
  assert.equal((await bff.proxy(new Request('http://portal.test/x', { method: 'OPTIONS', headers: c }), ['a'])).status, 405);
  assert.equal((await bff.proxy(req('/x', { headers: c }), ['admin', 'users'])).status, 502);
  const off = createBff({ apiOrigin: null });
  assert.equal((await off.login(req('/x', { method: 'POST', body: {} }))).status, 503);
  assert.equal((await off.proxy(req('/x'), ['a'])).status, 503);
  assert.deepEqual(await off.me('T'), { status: 401, user: null });
});

test('me: returns the user for a good token and nothing for a refused one', async () => {
  let n = 0;
  const { bff, calls } = setup(() =>
    ++n === 1 ? json(200, { data: { id: 'u1', role: 'GENERAL_MANAGER', accessToken: 'x' } }) : json(401, {}),
  );
  assert.deepEqual(await bff.me('TOK'), { status: 200, user: { id: 'u1', role: 'GENERAL_MANAGER' } });
  assert.equal(calls[0].headers.cookie, `${ADMIN_COOKIE}=TOK`);
  assert.deepEqual(await bff.me('TOK'), { status: 401, user: null });
});

test('claim: a 201 activation session sets the cookies and hides the token; a refused claim sets none and passes the problem through', async () => {
  let n = 0;
  const { bff, calls } = setup(() =>
    ++n === 1
      ? json(
          201,
          { data: { user: { id: 'u1' }, accessToken: 'tok-claim-999', expiresInSeconds: 900, activationOnly: true }, requestId: 'r' },
          { 'x-csrf-token': 'csrf-claim-123456789' },
        )
      : json(401, { code: 'BOOTSTRAP_CLAIM_INVALID', status: 401 }),
  );
  const ok = await bff.claim(
    req('/bff/auth/claim', {
      method: 'POST',
      body: { email: 'a@b.test', setupToken: 'x'.repeat(40), newPassword: 'p'.repeat(14), deviceName: 'Portal' },
    }),
  );
  assert.equal(ok.status, 201);
  const text = await ok.text();
  assert.ok(!text.includes('tok-claim-999'));
  assert.equal(JSON.parse(text).data.activationOnly, true);
  const set = cookiesOf(ok);
  assert.equal(set.length, 2);
  assert.match(set[0], /^__Host-kpf_admin=tok-claim-999; HttpOnly;.*Max-Age=900/);
  assert.equal(calls[0].url, `${ORIGIN}/api/v1/auth/admin/bootstrap/claim`);
  const bad = await bff.claim(
    req('/bff/auth/claim', {
      method: 'POST',
      body: { email: 'a@b.test', setupToken: 'y'.repeat(40), newPassword: 'p'.repeat(14), deviceName: 'Portal' },
    }),
  );
  assert.equal(bad.status, 401);
  assert.deepEqual(cookiesOf(bad), []);
  assert.equal(
    (await bff.claim(req('/bff/auth/claim', { method: 'POST', body: {}, headers: { origin: 'http://evil.test' } }))).status,
    403,
  );
});

test('activate: passes the link and password to the API, sets no cookie, passes every answer through, and refuses a cross-site call', async () => {
  let n = 0;
  const { bff, calls } = setup(() =>
    ++n === 1
      ? json(200, { data: { activated: true, mfaSetupRequired: true }, requestId: 'r' })
      : json(400, { code: 'ACTIVATION_LINK_INVALID', status: 400 }),
  );
  const body = { email: 'a@b.test', activationToken: 'x'.repeat(43), newPassword: 'p'.repeat(14) };
  const ok = await bff.activate(req('/bff/auth/activate', { method: 'POST', body, headers: { 'x-forwarded-for': '203.0.113.9' } }));
  assert.equal(ok.status, 200);
  assert.deepEqual((await ok.json()).data, { activated: true, mfaSetupRequired: true });
  assert.deepEqual(cookiesOf(ok), [], 'no session is made, so no cookie');
  assert.equal(calls[0].url, `${ORIGIN}/api/v1/auth/admin/activation/claim`);
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].headers['x-forwarded-for'], '203.0.113.9');
  assert.equal(calls[0].headers.cookie, undefined, 'a signed-in browser cookie is never sent along');
  assert.deepEqual(JSON.parse(new TextDecoder().decode(calls[0].init.body)), body);
  const bad = await bff.activate(req('/bff/auth/activate', { method: 'POST', body, headers: { cookie: `${ADMIN_COOKIE}=old` } }));
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).code, 'ACTIVATION_LINK_INVALID');
  assert.equal(calls.length, 2);
  assert.equal(
    (await bff.activate(req('/bff/auth/activate', { method: 'POST', body, headers: { origin: 'http://evil.test' } }))).status,
    403,
  );
  assert.equal((await bff.activate(req('/bff/auth/activate', { method: 'POST', body: 'not json' }))).status, 400);
  assert.equal(calls.length, 2, 'refused requests never reach the API');
});

test('forgot and reset: each goes to its own API route, sets no cookie, never sends the browser cookie, and passes every answer through', async () => {
  for (const [method, apiPath, body, answer] of [
    [
      'forgot',
      '/api/v1/auth/admin/password/forgot',
      { email: 'a@b.test' },
      { data: { message: 'If a staff account uses that address' }, requestId: 'r' },
    ],
    [
      'reset',
      '/api/v1/auth/admin/password/reset',
      { resetToken: 'x'.repeat(43), newPassword: 'p'.repeat(14) },
      { data: { reset: true }, requestId: 'r' },
    ],
  ]) {
    let n = 0;
    const { bff, calls } = setup(() =>
      ++n === 1 ? json(200, answer) : json(429, { code: 'TOO_MANY_REQUESTS', status: 429 }, { 'retry-after': '42' }),
    );
    const ok = await bff[method](req(`/bff/auth/${method}`, { method: 'POST', body, headers: { 'x-forwarded-for': '203.0.113.9' } }));
    assert.equal(ok.status, 200, method);
    assert.deepEqual((await ok.json()).data, answer.data);
    assert.deepEqual(cookiesOf(ok), [], 'no session is made, so no cookie');
    assert.equal(calls[0].url, `${ORIGIN}${apiPath}`);
    assert.equal(calls[0].headers['x-forwarded-for'], '203.0.113.9');
    assert.deepEqual(JSON.parse(new TextDecoder().decode(calls[0].init.body)), body);
    const slow = await bff[method](req(`/bff/auth/${method}`, { method: 'POST', body, headers: { cookie: `${ADMIN_COOKIE}=old` } }));
    assert.equal(slow.status, 429);
    assert.equal(slow.headers.get('retry-after'), '42', 'the wait is passed on so the page can say how long');
    assert.equal(calls[1].headers.cookie, undefined, 'a signed-in browser cookie is never sent along');
    assert.equal(
      (await bff[method](req(`/bff/auth/${method}`, { method: 'POST', body, headers: { origin: 'http://evil.test' } }))).status,
      403,
    );
    assert.equal((await bff[method](req(`/bff/auth/${method}`, { method: 'POST', body: 'not json' }))).status, 400);
    assert.equal(calls.length, 2, 'refused requests never reach the API');
  }
});

test('proxy: a wrong code at mfa/confirm keeps the session; any other 401 still ends it', async () => {
  const { bff } = setup(() => json(401, { code: 'MFA_CODE_INVALID', status: 401 }));
  const hdr = { cookie: `${ADMIN_COOKIE}=tok; ${CSRF_COOKIE}=c`, 'x-csrf-token': 'c' };
  const call = (segs) => bff.proxy(req(`/bff/api/${segs}`, { method: 'POST', body: { code: '1' }, headers: hdr }), segs.split('/'));
  const kept = await call('auth/admin/mfa/confirm');
  assert.equal(kept.status, 401);
  assert.deepEqual(cookiesOf(kept), []);
  const ended = await call('admin/orders');
  assert.equal(ended.status, 401);
  assert.equal(cookiesOf(ended).length, 2);
});
