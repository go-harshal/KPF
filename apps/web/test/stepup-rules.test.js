import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanCode, codeProblem, needsStepUp, stepUpFailure } from '../lib/stepup-rules.js';
import { reauthenticate } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';

test('needsStepUp is true only for the 403 STEP_UP_REQUIRED answer', () => {
  assert.equal(needsStepUp({ ok: false, status: 403, code: 'STEP_UP_REQUIRED' }), true);
  assert.equal(needsStepUp({ ok: false, status: 403, code: 'FORBIDDEN' }), false);
  assert.equal(needsStepUp({ ok: false, status: 401, code: 'STEP_UP_REQUIRED' }), false);
  assert.equal(needsStepUp({ ok: true, status: 200 }), false);
  assert.equal(needsStepUp(null), false);
  assert.equal(needsStepUp(undefined), false);
});

test('codes: spaces and dashes are removed and letters upper-cased; empty and odd codes are refused before sending', () => {
  assert.equal(cleanCode(' 123 456 '), '123456');
  assert.equal(cleanCode('abcde-fghjk'), 'ABCDEFGHJK');
  assert.equal(cleanCode(null), '');
  assert.equal(codeProblem(''), 'EMPTY');
  assert.equal(codeProblem('   '), 'EMPTY');
  assert.equal(codeProblem('12345'), 'FORMAT');
  assert.equal(codeProblem('12 34!6'), 'FORMAT');
  assert.equal(codeProblem('1'.repeat(21)), 'FORMAT');
  assert.equal(codeProblem('123 456'), null);
  assert.equal(codeProblem('abcde-fghjk'), null);
});

test('failures map to a message key; success gives none', () => {
  assert.equal(stepUpFailure({ ok: true }), null);
  assert.equal(stepUpFailure({ ok: false, status: 0, code: 'NETWORK' }), 'NETWORK');
  assert.equal(stepUpFailure({ ok: false, status: 401, code: 'MFA_CODE_INVALID' }), 'WRONG');
  assert.equal(stepUpFailure({ ok: false, status: 429 }), 'SLOW');
  assert.equal(stepUpFailure({ ok: false, status: 423 }), 'LOCKED');
  assert.equal(stepUpFailure({ ok: false, status: 500 }), 'FAILED');
  for (const lang of ['en', 'hi'])
    for (const k of ['WRONG', 'SLOW', 'LOCKED', 'NETWORK', 'FAILED']) assert.ok(messages[lang][`su_f_${k}`], `${lang} su_f_${k}`);
});

test('reauthenticate posts challengeId reauth to the portal relay with the CSRF header, and returns answers instead of throwing', async () => {
  let seen;
  const ok = await reauthenticate('123456', {
    cookieText: 'a=1; __Host-kpf_csrf=CSRF%20X; b=2',
    fetchImpl: async (url, init) => {
      seen = { url, init };
      return new Response(JSON.stringify({ data: { methods: ['TOTP'] } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  });
  assert.equal(ok.ok, true);
  assert.equal(seen.url, '/bff/auth/mfa');
  assert.equal(seen.init.method, 'POST');
  assert.equal(seen.init.headers['x-csrf-token'], 'CSRF X');
  assert.deepEqual(JSON.parse(seen.init.body), { challengeId: 'reauth', code: '123456' });
  const wrong = await reauthenticate('000000', {
    cookieText: '',
    fetchImpl: async () =>
      new Response(JSON.stringify({ code: 'MFA_CODE_INVALID' }), { status: 401, headers: { 'content-type': 'application/json' } }),
  });
  assert.deepEqual([wrong.ok, wrong.status, wrong.code], [false, 401, 'MFA_CODE_INVALID']);
  const down = await reauthenticate('000000', {
    cookieText: '',
    fetchImpl: async () => {
      throw new Error('offline');
    },
  });
  assert.deepEqual([down.ok, down.status, down.code], [false, 0, 'NETWORK']);
});
