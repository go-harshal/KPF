import test from 'node:test';
import assert from 'node:assert/strict';
import { lockSeconds, LOCKOUT } from '../src/security/lockout.js';
import { checkPassword, PASSWORD_MIN, PASSWORD_MIN_SUPER_ADMIN } from '../src/security/password-policy.js';
import { loadSessionSettings, SESSION_SETTINGS } from '../src/security/session-policy.js';
import { mobileStorage, emailKey } from '../src/security/uniqueness-keys.js';

test('lockout: nothing before 5 failures, 15 minutes at 5, doubling every further 5, capped at 24 hours', () => {
  for (const n of [0, 1, 4]) assert.equal(lockSeconds(n), 0, String(n));
  for (const n of [5, 9]) assert.equal(lockSeconds(n), 900, String(n));
  for (const n of [10, 14]) assert.equal(lockSeconds(n), 1800, String(n));
  assert.equal(lockSeconds(15), 3600);
  assert.equal(lockSeconds(20), 7200);
  assert.equal(lockSeconds(10_000), LOCKOUT.maxSeconds);
  for (const bad of [-1, 1.5, '5', null]) assert.throws(() => lockSeconds(bad), TypeError);
});

test('password policy: length is the rule; common, repeated and personal passwords are refused', () => {
  assert.equal(PASSWORD_MIN, 12);
  assert.equal(PASSWORD_MIN_SUPER_ADMIN, 14);
  assert.deepEqual(checkPassword('correct horse battery staple'), { ok: true, problems: [] });
  assert.deepEqual(checkPassword('short1').problems, ['TOO_SHORT']);
  assert.ok(checkPassword('x'.repeat(257)).problems.includes('TOO_LONG'));
  assert.ok(checkPassword('            ').problems.includes('BLANK'));
  assert.ok(checkPassword('Password1').problems.includes('COMMON'));
  assert.ok(checkPassword('aaaaaaaaaaaaaaaa').problems.includes('REPEATED'));
  assert.ok(checkPassword('kunalpoultryfarms').problems.includes('COMMON'));
  assert.ok(checkPassword('my-asha.verma-2026!', { email: 'asha.verma@example.invalid' }).problems.includes('CONTAINS_EMAIL'));
  assert.ok(checkPassword('call9876543210now!!', { mobileKey: '9876543210' }).problems.includes('CONTAINS_MOBILE'));
  assert.ok(checkPassword('verma-is-my-name-1234', { fullName: 'Asha Verma' }).problems.includes('CONTAINS_NAME'));
  assert.equal(checkPassword('three green tea pots on the shelf', { fullName: 'Asha Verma' }).ok, true);
  assert.ok(checkPassword('sharmaji-is-here-1234', { fullName: 'Rohan Sharmaji' }).problems.includes('CONTAINS_NAME'));
  assert.ok(checkPassword('twelve-chars!', { minLength: PASSWORD_MIN_SUPER_ADMIN }).problems.includes('TOO_SHORT'));
  assert.deepEqual(checkPassword(12345678901234).problems, ['NOT_A_STRING']);
  // a long phrase of ordinary words passes without any forced symbol or digit
  assert.equal(checkPassword('three green tea pots on the shelf').ok, true);
});

test('session settings: Blueprint 4.3 baseline defaults, bounds enforced', () => {
  const errors = [];
  const s = loadSessionSettings({}, errors);
  assert.deepEqual(errors, []);
  assert.deepEqual(s, {
    accessTokenSeconds: 600,
    managementIdleSeconds: 43200,
    managementAbsoluteSeconds: 604800,
    customerIdleSeconds: 2592000,
    customerAbsoluteSeconds: 7776000,
    mfaChallengeSeconds: 300,
    bootstrapClaimSeconds: 3600,
  });
  for (const [key, spec] of Object.entries(SESSION_SETTINGS)) {
    const bad = [];
    loadSessionSettings({ [spec.env]: String(spec.min - 1) }, bad);
    assert.equal(bad.length, 1, `${key} below minimum`);
    const bad2 = [];
    loadSessionSettings({ [spec.env]: String(spec.max + 1) }, bad2);
    assert.equal(bad2.length, 1, `${key} above maximum`);
    const bad3 = [];
    loadSessionSettings({ [spec.env]: '10.5' }, bad3);
    assert.equal(bad3.length, 1, `${key} not an integer`);
  }
});

test('mobile storage form is +91 and the 10 digits, or null', () => {
  assert.equal(mobileStorage('9876543210'), '+919876543210');
  assert.equal(mobileStorage('+919876543210'), '+919876543210');
  assert.equal(mobileStorage('919876543210'), null);
  assert.equal(mobileStorage(null), null);
});

test('email key: trimmed, normalised and lower-cased; malformed addresses give null; plus tags stay distinct', () => {
  assert.equal(emailKey('  Asha.Verma@Example.IN '), 'asha.verma@example.in');
  assert.equal(emailKey('asha+shop@example.in'), 'asha+shop@example.in');
  assert.notEqual(emailKey('asha+shop@example.in'), emailKey('asha@example.in'));
  for (const bad of [
    '',
    'a@b',
    'no-at-sign.example.in',
    'two@@example.in',
    'a b@example.in',
    'a@.example.in',
    null,
    undefined,
    42,
    `${'x'.repeat(250)}@e.in`,
  ])
    assert.equal(emailKey(bad), null, String(bad).slice(0, 30));
});
