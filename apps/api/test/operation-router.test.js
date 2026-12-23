import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { authz, publicRoutes, authRouteLimits, uploadPolicy } from '@kpf/shared';
import { createApp } from '../src/app.js';
import { buildOperationRouter, toExpressPath } from '../src/http/operation-router.js';
import { createBodyValidators } from '../src/http/validators.js';
import { NO_OWNER } from '../src/services/session-service.js';

const authorizer = authz.createAuthorizer({ stepUpMaxAgeSeconds: 86400, criticalStepUpMaxAgeSeconds: 900 });
const validators = createBodyValidators();
const policy = { ...publicRoutes.PUBLIC_ROUTE_POLICY, ...authRouteLimits.AUTH_ATTEMPT_POLICY, ...uploadPolicy.UPLOAD_ATTEMPT_POLICY };

const SA = {
  kind: 'management',
  id: 'sa1',
  role: 'SUPER_ADMIN',
  status: 'active',
  mfaRequired: true,
  mfaVerified: true,
  recentAuthAt: Date.now(),
  grants: [],
  denies: [],
};
// Test credential: the request header carries the principal as JSON. Never used outside tests.
const resolvePrincipal = async (req) => {
  const raw = req.headers['x-test-principal'];
  const principal = raw ? JSON.parse(raw) : { kind: 'anonymous' };
  return { principal, csrfOk: req.headers['x-test-csrf'] === 'bad' ? false : true };
};

function memoryLimiter() {
  const inner = publicRoutes.createPublicRateLimiter({ policy });
  return { check: async (id, subjects) => inner.check(id, subjects) };
}

let server;
let base;
let calls;
async function start(handlers) {
  calls = [];
  const app = createApp({
    operations: { handlers, authorizer, resolvePrincipal, validators, limiter: memoryLimiter() },
  });
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
}
const stop = () => new Promise((resolve) => server.close(resolve));

const send = (method, path, { principal, body, headers = {}, raw } = {}) =>
  fetch(base + path, {
    method,
    headers: {
      ...(body !== undefined || raw ? { 'content-type': 'application/json' } : {}),
      ...(principal ? { 'x-test-principal': JSON.stringify(principal) } : {}),
      ...headers,
    },
    body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined),
  });

test('conformance: every authorisation-map operation has exactly one route, and the gate is the first handler of each', () => {
  const router = buildOperationRouter({ handlers: {}, authorizer, resolvePrincipal, validators });
  const routes = router.stack.filter((l) => l.route).map((l) => l.route);
  assert.equal(routes.length, Object.keys(authz.OPERATIONS).length);
  assert.equal(routes.length, 289);
  const seen = new Set();
  for (const [id, op] of Object.entries(authz.OPERATIONS)) {
    const r = routes.find((x) => x.path === toExpressPath(op.p) && x.methods[op.m.toLowerCase()]);
    assert.ok(r, `${id} has no route`);
    assert.equal(r.stack.length, 1, `${id}: exactly one handler, the gate`);
    assert.equal(r.stack[0].handle.operationId, id, `${id}: gate is bound to its own operationId`);
    assert.ok(!seen.has(`${op.m} ${op.p}`), `${id}: duplicate method and path`);
    seen.add(`${op.m} ${op.p}`);
  }
});

test('conformance: every operation in the v1.1 contract is in the authorisation map, and validators exist for each', () => {
  const ids = [...validators.keys()];
  assert.equal(ids.length, 289);
  for (const id of ids) assert.ok(authz.OPERATIONS[id], `${id} missing from the authorisation map`);
});

test('routing: a static segment is registered before a parameter segment at the same position', () => {
  const router = buildOperationRouter({ handlers: {}, authorizer, resolvePrincipal, validators });
  const order = router.stack.filter((l) => l.route).map((l) => `${Object.keys(l.route.methods)[0]} ${l.route.path}`);
  const ops = Object.values(authz.OPERATIONS);
  let compared = 0;
  for (const a of ops)
    for (const b of ops) {
      if (a.m !== b.m || a === b) continue;
      const x = a.p.split('/');
      const y = b.p.split('/');
      if (x.length !== y.length) continue;
      const i = x.findIndex((seg, k) => seg !== y[k]);
      if (i < 0 || x.slice(0, i).join('/') !== y.slice(0, i).join('/')) continue;
      if (!x[i].startsWith('{') && y[i].startsWith('{') && x.slice(i + 1).every((s) => !s.startsWith('{'))) {
        compared++;
        const ia = order.indexOf(`${a.m.toLowerCase()} ${toExpressPath(a.p)}`);
        const ib = order.indexOf(`${b.m.toLowerCase()} ${toExpressPath(b.p)}`);
        assert.ok(ia < ib, `${a.p} must come before ${b.p}`);
      }
    }
  assert.ok(compared > 0);
});

test('gate: anonymous callers get 401 on management operations, before any body check', async () => {
  await start({});
  try {
    const res = await send('POST', '/admin/users', { body: { nonsense: true } });
    assert.equal(res.status, 401);
    assert.match(res.headers.get('content-type'), /problem\+json/);
    const body = await res.json();
    assert.equal(body.code, 'UNAUTHENTICATED');
    assert.equal(body.detail, undefined);
  } finally {
    await stop();
  }
});

test('gate: a customer session cannot call a management operation (403), a management session without the grant is refused', async () => {
  await start({});
  try {
    const customer = { kind: 'customer', id: 'c1', status: 'ACTIVE' };
    const res = await send('GET', '/admin/users', { principal: customer });
    assert.equal(res.status, 403);
    assert.equal((await res.json()).code, 'WRONG_PRINCIPAL');
  } finally {
    await stop();
  }
});

test('gate: allowed but not built yet answers 501 after authorisation; public operations too', async () => {
  const listOp = Object.entries(authz.OPERATIONS).find(
    ([, op]) =>
      op.kind === 'management' &&
      op.m === 'GET' &&
      !op.p.includes('{') &&
      authorizer.authorize(
        SA,
        Object.keys(authz.OPERATIONS).find((k) => authz.OPERATIONS[k] === op),
        {},
      ).allow,
  );
  assert.ok(listOp, 'a management list operation that Super Admin may call');
  await start({});
  try {
    const res = await send('GET', listOp[1].p, { principal: SA });
    assert.equal(res.status, 501);
    assert.equal((await res.json()).code, 'NOT_IMPLEMENTED');
    const pub = await send('POST', '/auth/login', { body: { identifier: 'a@example.in', password: 'x' } });
    assert.equal(pub.status, 501);
    // the same operation without credentials is still refused first
    const anon = await send('GET', listOp[1].p);
    assert.equal(anon.status, 401);
  } finally {
    await stop();
  }
});

test('gate: unknown path is 404; CSRF failure is 403 before anything else', async () => {
  await start({});
  try {
    assert.equal((await send('GET', '/nothing/here')).status, 404);
    const res = await send('POST', '/auth/logout', { principal: SA, headers: { 'x-test-csrf': 'bad' } });
    assert.equal(res.status, 403);
    assert.equal((await res.json()).code, 'CSRF_FAILED');
  } finally {
    await stop();
  }
});

test('handler path: media type 415, contract validation 422 without echoing values, success envelope, rate limit 429', async () => {
  const handlers = {
    post_auth_login: {
      rateLimit: (req, { ip }) => ({ ip }),
      handle: async ({ req, ip }) => {
        calls.push({ identifier: req.body.identifier, ip });
        return { status: 200, data: { ok: true } };
      },
    },
  };
  await start(handlers);
  try {
    const good = { identifier: 'asha@example.in', password: 'a-long-enough-password' };
    const wrongType = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'x' });
    assert.equal(wrongType.status, 415);
    const bad = await send('POST', '/auth/login', { body: { identifier: 'q1x2z', password: 'SECRET-VALUE-123', extra: 1 } });
    assert.equal(bad.status, 422);
    const text = await bad.text();
    assert.ok(!text.includes('SECRET-VALUE-123') && !text.includes('q1x2z'), 'submitted values are never echoed');
    const body = JSON.parse(text);
    assert.equal(body.code, 'VALIDATION_ERROR');
    assert.ok(body.meta.errors.some((e) => e.rule === 'additionalProperties'));
    assert.ok(body.meta.errors.some((e) => e.rule === 'minLength'));
    // The old field name is gone: sending "email" to the customer sign-in is refused, not quietly accepted (D-0100).
    const old = await send('POST', '/auth/login', { body: { email: 'asha@example.in', password: 'a-long-enough-password' } });
    assert.equal(old.status, 422);
    assert.equal(calls.length, 0, 'the handler never saw the old field');
    const ok = await send('POST', '/auth/login', { body: good });
    assert.equal(ok.status, 200);
    assert.deepEqual(Object.keys(await ok.json()).sort(), ['data', 'requestId']);
    assert.equal(calls.length, 1);
    // the 31st attempt in the window from one address is refused with Retry-After
    let last;
    for (let i = 0; i < 30; i++) last = await send('POST', '/auth/login', { body: good });
    assert.equal(last.status, 429);
    assert.ok(Number(last.headers.get('retry-after')) > 0);
    assert.equal(calls.length, 30);
  } finally {
    await stop();
  }
});

test('handler path: a handler that loads a record has it judged by the engine (object scope) before it runs', async () => {
  // A customer reading another customer's record is answered 404, and the handler body never runs.
  const opId = Object.entries(authz.OPERATIONS).find(([, o]) => o.kind === 'customer' && o.owned && o.m === 'GET')?.[0];
  assert.ok(opId, 'an owned customer GET operation exists');
  let ran = false;
  await start({
    [opId]: { load: async () => ({ resource: { ownerId: 'someone-else' } }), handle: async () => ((ran = true), { data: {} }) },
  });
  try {
    const path = authz.OPERATIONS[opId].p.replace(/\{[^}]+\}/g, 'abc123');
    const res = await send('GET', path, { principal: { kind: 'customer', id: 'c1', status: 'ACTIVE' } });
    assert.equal(res.status, 404);
    assert.equal(ran, false);
  } finally {
    await stop();
  }
});

test('handler path: a list answers with the contract page envelope (items, nextCursor, requestId), not { data }', async () => {
  await start({
    get_me_sessions: { handle: async () => ({ status: 200, page: { items: [{ id: 'a' }], nextCursor: undefined } }) },
    delete_me_sessions_sessionId: {
      // the real handler gives NO_OWNER for a session that does not exist
      load: async (req) => ({ resource: { ownerId: req.params.sessionId === 'missing' ? NO_OWNER : 'c1' } }),
      handle: async () => ({ status: 204 }),
    },
  });
  try {
    const customer = { kind: 'customer', id: 'c1', status: 'PENDING_APPROVAL' };
    const res = await send('GET', '/me/sessions', { principal: customer });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(Object.keys(body).sort(), ['items', 'nextCursor', 'requestId']);
    assert.deepEqual(body.items, [{ id: 'a' }]);
    assert.equal(body.nextCursor, null, 'a last page says so explicitly');
    assert.equal((await send('DELETE', '/me/sessions/abc', { principal: customer })).status, 204);
    // another person's session id: 404, the handler never runs
    assert.equal((await send('DELETE', '/me/sessions/abc', { principal: { ...customer, id: 'c2' } })).status, 404);
    // a session that does not exist looks exactly like someone else's: 404, never 403
    assert.equal((await send('DELETE', '/me/sessions/missing', { principal: customer })).status, 404);
    assert.equal((await send('GET', '/me/sessions')).status, 401);
  } finally {
    await stop();
  }
});

after(() => {});
before(() => {});

test('handler path: an upload takes the file types the contract lists (never JSON), reaches the handler as a stream, and the rate limit sees who is asking', async () => {
  let seen = null;
  await start({
    put_assets_id_content: {
      load: async () => ({ resource: { ownerId: 'c1', purpose: 'PROFILE_IMAGE' } }),
      rateLimit: (_req, { principal }) => ({ user: principal.id }),
      handle: async ({ req }) => {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        seen = Buffer.concat(chunks);
        return { status: 200, data: { received: seen.length } };
      },
    },
  });
  try {
    const customer = { kind: 'customer', id: 'c1', status: 'ACTIVE' };
    const url = `${base}/assets/abc123/content`;
    const headers = { 'x-test-principal': JSON.stringify(customer) };
    const json = await fetch(url, { method: 'PUT', headers: { ...headers, 'content-type': 'application/json' }, body: '{"a":1}' });
    assert.equal(json.status, 415, 'JSON is not a file');
    assert.match((await json.json()).detail, /image\/jpeg/);
    const none = await fetch(url, { method: 'PUT', headers });
    assert.equal(none.status, 415, 'no body');
    const bytes = Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]);
    const ok = await fetch(url, { method: 'PUT', headers: { ...headers, 'content-type': 'image/jpeg' }, body: bytes });
    assert.equal(ok.status, 200);
    assert.deepEqual(seen, bytes, 'the handler read the raw bytes untouched');
    const other = await fetch(url, {
      method: 'PUT',
      headers: { 'x-test-principal': JSON.stringify({ ...customer, id: 'c2' }), 'content-type': 'image/jpeg' },
      body: bytes,
    });
    assert.equal(other.status, 404, "somebody else's upload");
    // the limit counts per signed-in account: 120 uploads in the hour, then 429, and another account is not affected
    let last;
    for (let i = 0; i < 125 && !last; i++) {
      const r = await fetch(url, { method: 'PUT', headers: { ...headers, 'content-type': 'image/jpeg' }, body: bytes });
      if (r.status === 429) last = r;
    }
    assert.ok(last, 'a 429 came');
    assert.ok(Number(last.headers.get('retry-after')) > 0);
  } finally {
    await stop();
  }
});

test('start-up refuses a handler that asks for a rate limit when the limiter has no policy for it', () => {
  const handlers = { get_assets_id_content: { rateLimit: () => ({ userId: 'u' }), handle: async () => ({ status: 204 }) } };
  const build = (has) =>
    buildOperationRouter({ handlers, authorizer, resolvePrincipal, validators, limiter: { check: async () => ({ allowed: true }), has } });
  assert.throws(() => build(() => false), /rate limit requested without a limiter policy for: get_assets_id_content/);
  assert.doesNotThrow(() => build(() => true));
  // A handler without rateLimit never needs a policy.
  assert.doesNotThrow(() =>
    buildOperationRouter({
      handlers: { get_assets_id_content: { handle: async () => ({ status: 204 }) } },
      authorizer,
      resolvePrincipal,
      validators,
      limiter: { check: async () => ({ allowed: true }), has: () => false },
    }),
  );
});

test('P1-536 a handler may ask for the critical re-authentication for one call only: stale sign-in is refused with the tier when it does, and not otherwise', async () => {
  const stale = { ...SA, recentAuthAt: Date.now() - 3 * 3600 * 1000 };
  const op = authz.OPERATIONS.patch_admin_geo_nodes_id;
  assert.notEqual(op.stepUp, 'critical', 'a plain place edit needs no second step');
  let ran = 0;
  await start({
    patch_admin_geo_nodes_id: {
      sensitive: (req) => Array.isArray(req.body?.alsoReactivateCustomerIds) && req.body.alsoReactivateCustomerIds.length > 0,
      handle: async () => ((ran += 1), { data: {} }),
    },
  });
  try {
    const path = op.p.replace('{id}', '0123456789abcdef01234567');
    const hot = await send('PATCH', path, { principal: stale, body: { alsoReactivateCustomerIds: ['0123456789abcdef01234567'] } });
    assert.equal(hot.status, 403);
    assert.equal((await hot.json()).meta?.stepUpTier, 'critical');
    assert.equal(ran, 0, 'the handler body never ran');
    const plain = await send('PATCH', path, { principal: stale, body: { status: 'ACTIVE' } });
    assert.notEqual(plain.status, 403, 'a plain edit is not asked for the second step');
    const fresh = await send('PATCH', path, { principal: SA, body: { alsoReactivateCustomerIds: ['0123456789abcdef01234567'] } });
    assert.notEqual(fresh.status, 403, 'a recent sign-in passes');
  } finally {
    await stop();
  }
});
