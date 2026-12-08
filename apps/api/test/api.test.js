import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { loadEnv } from '../src/config/env.js';

async function withServer(fn, opts) {
  const server = createApp(opts).listen(0);
  await new Promise((r) => server.once('listening', r));
  try {
    return await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.close();
  }
}

test('GET /api/v1/health returns the contract envelope', () =>
  withServer(async (base) => {
    const res = await fetch(base + '/api/v1/health');
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.data.status, 'ok');
    assert.ok(body.requestId);
    assert.equal(res.headers.get('x-request-id'), body.requestId);
    assert.equal(res.headers.get('x-powered-by'), null);
    assert.equal(res.headers.get('cache-control'), 'no-store');
  }));
test('unknown route returns problem+json 404 with requestId', () =>
  withServer(async (base) => {
    const res = await fetch(base + '/api/v1/nope');
    assert.equal(res.status, 404);
    assert.match(res.headers.get('content-type'), /application\/problem\+json/);
    const b = await res.json();
    assert.equal(b.code, 'NOT_FOUND');
    assert.ok(b.requestId);
  }));
test('malformed JSON yields 400 without a stack trace', () =>
  withServer(async (base) => {
    const res = await fetch(base + '/api/v1/health', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' });
    const text = await res.text();
    assert.equal(res.status, 400);
    assert.ok(!/at .*\.js/.test(text));
  }));
test('unsafe incoming x-request-id is replaced', () =>
  withServer(async (base) => {
    const res = await fetch(base + '/api/v1/health', { headers: { 'x-request-id': 'bad id\twith spaces' } });
    assert.notEqual(res.headers.get('x-request-id'), 'bad id\twith spaces');
  }));
test('loadEnv validates and rejects bad values', () => {
  assert.equal(loadEnv({}).port, 3000);
  assert.throws(() => loadEnv({ PORT: '0' }), /PORT/);
  assert.throws(() => loadEnv({ NODE_ENV: 'prod' }), /NODE_ENV/);
  assert.throws(() => loadEnv({ NODE_ENV: 'production', API_PUBLIC_URL: 'https://api.example.invalid' }), /API_PUBLIC_URL/);
});
test('loadEnv: step-up window defaults to 24 hours (owner Q-13) and rejects values outside 60..86400', () => {
  assert.equal(loadEnv({}).stepUpMaxAgeSeconds, 86400);
  assert.equal(loadEnv({ STEP_UP_MAX_AGE_SECONDS: '300' }).stepUpMaxAgeSeconds, 300);
  for (const bad of ['0', '59', '86401', '-5', '1.5', 'abc', ''])
    assert.throws(() => loadEnv({ STEP_UP_MAX_AGE_SECONDS: bad }), /STEP_UP_MAX_AGE_SECONDS/, JSON.stringify(bad));
});
