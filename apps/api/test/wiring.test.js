// The real application, composed with a stand-in database object (nothing is queried), must start. This catches wiring mistakes
// without MongoDB, such as a handler that asks for a rate limit while the limiter has no policy for its operation (that
// would otherwise be a 500 on the first request).
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadEnv } from '../src/config/env.js';
import { buildApp } from '../src/compose.js';
import { createMongoRateLimiter } from '../src/http/rate-limiter.js';

const sink = new Proxy(function () {}, { get: (_, k) => (k === 'then' ? undefined : sink), apply: () => sink });
const db = new Proxy({}, { get: (_, k) => (k === 'then' ? undefined : () => sink) });

test('the composed application starts: every handler that asks for a rate limit has a limiter policy', () => {
  const env = loadEnv({ NODE_ENV: 'test', TRUST_PROXY_HOPS: '1' });
  assert.doesNotThrow(() => buildApp({ env, db, client: { startSession: () => ({}) }, version: 'test' }));
});

test('the MongoDB limiter reports which operations have a policy', () => {
  const limiter = createMongoRateLimiter({ db, policy: { some_op: { limits: [] } }, secret: 'x'.repeat(32) });
  assert.equal(limiter.has('some_op'), true);
  assert.equal(limiter.has('toString'), false);
  assert.equal(limiter.has('other_op'), false);
});
