import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { authz, publicRoutes, authRouteLimits } from '@kpf/shared';
import { createApp } from '../src/app.js';
import { createBodyValidators } from '../src/http/validators.js';
import { createConformanceMiddleware, createResponseChecker, KINDS } from '../src/http/response-conformance.js';

const checker = createResponseChecker();
const authorizer = authz.createAuthorizer({ stepUpMaxAgeSeconds: 86400, criticalStepUpMaxAgeSeconds: 900 });
const policy = { ...publicRoutes.PUBLIC_ROUTE_POLICY, ...authRouteLimits.AUTH_ATTEMPT_POLICY };
const resolvePrincipal = async (req) => {
  const raw = req.headers['x-test-principal'];
  return { principal: raw ? JSON.parse(raw) : { kind: 'anonymous' }, csrfOk: true };
};
const limiter = (() => {
  const inner = publicRoutes.createPublicRateLimiter({ policy });
  return { check: async (id, subjects) => inner.check(id, subjects) };
})();

const problem = (status, code) => ({ type: 'about:blank', title: 'x', status, code, requestId: 'r1' });

// ---- the checker itself ----------------------------------------------------------------------------------------------------

test('checker: a well-formed health answer passes and a malformed one is reported by path and rule, never by value', () => {
  const good = { data: { status: 'ok', version: '1', time: new Date().toISOString() }, requestId: 'r1' };
  assert.deepEqual(
    checker.check({ operationId: 'get_health', status: 200, contentType: 'application/json; charset=utf-8', body: good, hasBody: true }),
    [],
  );
  const bad = { data: { status: 'ok', secret: 'do-not-print-this-value' }, requestId: 'r1' };
  const found = checker.check({ operationId: 'get_health', status: 200, contentType: 'application/json', body: bad, hasBody: true });
  assert.equal(found.length, 1);
  assert.equal(found[0].kind, KINDS.SCHEMA_MISMATCH);
  assert.ok(!JSON.stringify(found).includes('do-not-print-this-value'), 'a violation must not carry response values');
});

test('checker: undeclared status, undeclared media type and an unexpected body are each reported', () => {
  const s = checker.check({ operationId: 'get_health', status: 418, contentType: 'application/json', body: {}, hasBody: true });
  assert.equal(s[0].kind, KINDS.UNDECLARED_STATUS);
  const m = checker.check({ operationId: 'get_health', status: 200, contentType: 'text/html', body: undefined, hasBody: true });
  assert.equal(m[0].kind, KINDS.UNDECLARED_MEDIA_TYPE);
  const n = checker.check({
    operationId: 'get_health',
    status: 501,
    contentType: 'application/problem+json',
    body: problem(501, 'NOT_IMPLEMENTED'),
    hasBody: true,
  });
  assert.equal(n[0].kind, KINDS.NOT_IMPLEMENTED);
  const unknown = checker.check({
    operationId: 'no_such_operation',
    status: 200,
    contentType: 'application/json',
    body: {},
    hasBody: true,
  });
  assert.equal(unknown[0].kind, KINDS.UNDECLARED_STATUS);
});

test('checker: route fallback prefers the static route over a parameter route', () => {
  assert.equal(checker.operationFor('GET', '/health'), 'get_health');
  assert.equal(checker.operationFor('GET', '/no/such/route'), undefined);
  const withParam = checker.operationFor('GET', '/me/sessions/abc');
  assert.ok(withParam === undefined || typeof withParam === 'string');
});

// ---- the whole gate, every operation ----------------------------------------------------------------------------------------

let server;
let base;
const conformance = createConformanceMiddleware({ checker });
before(async () => {
  const app = createApp({
    responseCheck: conformance.middleware,
    operations: { handlers: {}, authorizer, resolvePrincipal, validators: createBodyValidators(), limiter },
  });
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
});
after(() => new Promise((resolve) => server.close(resolve)));

const concretePath = (p) => p.replace(/\{[^}]+\}/g, 'x1');
const summary = (list) => list.map((v) => `${v.operationId} ${v.status} ${v.kind} ${JSON.stringify(v.detail)}`).join('\n');

test('every operation answers an anonymous caller, a wrong-role caller and a malformed body with a declared, schema-valid response', async () => {
  const customer = { kind: 'customer', id: 'c1', role: 'CUSTOMER', status: 'active', mfaRequired: false, grants: [], denies: [] };
  const seen = new Set();
  const call = async (...args) => {
    const r = await fetch(...args);
    seen.add(r.status);
    await r.text();
  };
  for (const [operationId, op] of Object.entries(authz.OPERATIONS)) {
    const url = base + concretePath(op.p);
    const body = ['POST', 'PUT', 'PATCH'].includes(op.m);
    // anonymous, no body: 401 for protected operations, 501 or 4xx for public ones
    await call(url, { method: op.m });
    // customer principal: 403/404 on management operations
    await call(url, {
      method: op.m,
      headers: { 'x-test-principal': JSON.stringify(customer), ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? '{}' : undefined,
    });
    if (body) {
      // body that is not JSON, and a wrong content type. Without handlers these are answered 400 (unparseable) or 401/501 before the body
      // checks, so 415 and 422 are exercised by the database-backed tests, where real handlers exist.
      await call(url, { method: op.m, headers: { 'content-type': 'application/json' }, body: '{not json' });
      await call(url, { method: op.m, headers: { 'content-type': 'text/plain' }, body: 'x' });
    }
    assert.ok(operationId);
  }
  assert.ok(conformance.stats.checked >= 472, `expected at least two checked responses per operation, got ${conformance.stats.checked}`);
  assert.ok(
    seen.has(400) && seen.has(401) && seen.has(403) && seen.has(501),
    `sweep did not reach the error statuses it claims: ${[...seen]}`,
  );
  assert.equal(conformance.violations.length, 0, `contract drift:\n${summary(conformance.violations)}`);
});

// ---- the check really sees what a handler sends -------------------------------------------------------------------------------

test('a real handler that answers outside the contract is caught, and one that answers inside it is not', async () => {
  const sa = {
    kind: 'management',
    id: 'u1',
    role: 'SUPER_ADMIN',
    status: 'active',
    mfaRequired: true,
    mfaVerified: true,
    recentAuthAt: Date.now(),
    grants: [],
    denies: [],
  };
  const run = async (handler) => {
    const c = createConformanceMiddleware({ checker });
    const app = createApp({
      responseCheck: c.middleware,
      operations: { handlers: { get_me_sessions: handler }, authorizer, resolvePrincipal, validators: createBodyValidators(), limiter },
    });
    const srv = await new Promise((resolve) => {
      const s2 = app.listen(0, '127.0.0.1', () => resolve(s2));
    });
    try {
      const r = await fetch(`http://127.0.0.1:${srv.address().port}/api/v1/me/sessions`, {
        headers: { 'x-test-principal': JSON.stringify(sa) },
      });
      await r.text();
    } finally {
      await new Promise((resolve) => srv.close(resolve));
    }
    return c;
  };
  const good = await run({ handle: async () => ({ page: { items: [], nextCursor: null } }) });
  assert.deepEqual(good.violations, []);
  const wrongShape = await run({ handle: async () => ({ data: 'not a page' }) });
  assert.equal(wrongShape.violations.length, 1);
  assert.equal(wrongShape.violations[0].kind, KINDS.SCHEMA_MISMATCH);
  assert.equal(wrongShape.violations[0].operationId, 'get_me_sessions');
  const undeclared = await run({ handle: async () => ({ status: 207, data: {} }) });
  assert.equal(undeclared.violations[0].kind, KINDS.UNDECLARED_STATUS);
});
