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
test('loadEnv: critical step-up window defaults to 15 minutes, uses the same 60..86400 bounds and may not exceed the standard window', () => {
  assert.equal(loadEnv({}).stepUpCriticalMaxAgeSeconds, 900);
  assert.equal(loadEnv({ STEP_UP_CRITICAL_MAX_AGE_SECONDS: '60' }).stepUpCriticalMaxAgeSeconds, 60);
  assert.equal(loadEnv({ STEP_UP_MAX_AGE_SECONDS: '86400', STEP_UP_CRITICAL_MAX_AGE_SECONDS: '86400' }).stepUpCriticalMaxAgeSeconds, 86400);
  for (const bad of ['0', '59', '86401', '-1', '2.5', 'abc', ''])
    assert.throws(() => loadEnv({ STEP_UP_CRITICAL_MAX_AGE_SECONDS: bad }), /STEP_UP_CRITICAL_MAX_AGE_SECONDS/, JSON.stringify(bad));
  assert.throws(() => loadEnv({ STEP_UP_MAX_AGE_SECONDS: '600', STEP_UP_CRITICAL_MAX_AGE_SECONDS: '900' }), /must not exceed/);
  // an unset critical window follows a shorter standard window instead of failing; an explicit longer one is rejected (above)
  assert.equal(loadEnv({ STEP_UP_MAX_AGE_SECONDS: '300' }).stepUpCriticalMaxAgeSeconds, 300);
  assert.equal(loadEnv({ STEP_UP_MAX_AGE_SECONDS: '3600' }).stepUpCriticalMaxAgeSeconds, 900);
});
test('loadEnv: public account flow lifetimes; purge is 30 days (owner), link lifetimes are my recommendation, all are bounded', () => {
  const e = loadEnv({});
  assert.equal(e.unverifiedRegistrationPurgeDays, 30);
  assert.equal(e.draftPurgeDays, 30);
  assert.equal(loadEnv({ DRAFT_PURGE_DAYS: '7' }).draftPurgeDays, 7);
  assert.equal(e.emailVerificationTtlMinutes, 1440);
  assert.equal(e.passwordResetTtlMinutes, 30);
  assert.equal(loadEnv({ UNVERIFIED_REGISTRATION_PURGE_DAYS: '1' }).unverifiedRegistrationPurgeDays, 1);
  assert.equal(loadEnv({ UNVERIFIED_REGISTRATION_PURGE_DAYS: '365' }).unverifiedRegistrationPurgeDays, 365);
  const cases = [
    ['UNVERIFIED_REGISTRATION_PURGE_DAYS', ['0', '366', '-1', '1.5', 'abc', '']],
    ['DRAFT_PURGE_DAYS', ['0', '366', '-1', '1.5', 'abc', '']],
    ['EMAIL_VERIFICATION_TTL_MINUTES', ['14', '4321', '0', 'x']],
    ['PASSWORD_RESET_TTL_MINUTES', ['4', '121', '0', 'x']],
  ];
  for (const [name, bad] of cases)
    for (const v of bad) assert.throws(() => loadEnv({ [name]: v }), new RegExp(name), `${name}=${JSON.stringify(v)}`);
});
