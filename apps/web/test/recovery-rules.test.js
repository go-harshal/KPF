import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PASSWORD_MIN,
  checkForgot,
  checkReset,
  forgotBody,
  forgotFailure,
  readResetToken,
  resetBody,
  resetFailure,
  waitFrom,
} from '../lib/recovery-rules.js';
import { messages } from '../lib/i18n.js';

const TOKEN = 'A'.repeat(43);

test('readResetToken: only "#token=" with a URL-safe value of 32 to 512 characters; everything else gives nothing', () => {
  assert.equal(readResetToken(`#token=${TOKEN}`), TOKEN);
  assert.equal(readResetToken(`token=${TOKEN}`), TOKEN);
  assert.equal(readResetToken(`#token=${encodeURIComponent(TOKEN)}`), TOKEN);
  for (const bad of [
    '',
    '#',
    '#token=',
    '#token=short',
    `#token=${TOKEN}&x=1`,
    `#other=${TOKEN}`,
    `#token=${'A'.repeat(513)}`,
    '#token=%E0%A4%A',
    `#ac-email`,
    undefined,
    null,
  ])
    assert.equal(readResetToken(bad), '', String(bad));
  assert.equal(readResetToken(`#token=${'A'.repeat(32)}`).length, 32);
});

test('checkForgot: an address that cannot be right is named; a plausible one passes (the API decides the rest)', () => {
  assert.deepEqual(checkForgot({ email: 'asha@example.test' }), []);
  assert.deepEqual(checkForgot({ email: '  asha@example.test  ' }), []);
  for (const bad of ['', '   ', 'asha', 'asha@', '@example.test', 'a b@example.test', `${'a'.repeat(250)}@example.test`, undefined])
    assert.deepEqual(checkForgot({ email: bad }), ['EMAIL'], String(bad));
  assert.deepEqual(forgotBody({ email: '  asha@example.test ' }), { email: 'asha@example.test' });
});

test('checkReset: 14 characters, at most 256, and both boxes the same; the body carries the token and the password and nothing else', () => {
  assert.equal(PASSWORD_MIN, 14);
  assert.deepEqual(checkReset({ password: 'x'.repeat(14), confirm: 'x'.repeat(14) }), []);
  assert.deepEqual(checkReset({ password: 'x'.repeat(13), confirm: 'x'.repeat(13) }), ['PASSWORD_SHORT']);
  assert.deepEqual(checkReset({ password: '', confirm: '' }), ['PASSWORD_SHORT']);
  assert.deepEqual(checkReset({ password: 'x'.repeat(257), confirm: 'x'.repeat(257) }), ['PASSWORD_LONG']);
  assert.deepEqual(checkReset({ password: 'x'.repeat(256), confirm: 'x'.repeat(256) }), []);
  assert.deepEqual(checkReset({ password: 'x'.repeat(14), confirm: 'x'.repeat(15) }), ['PASSWORD_MATCH']);
  assert.deepEqual(checkReset({ password: 'x'.repeat(14) }), ['PASSWORD_MATCH']);
  assert.deepEqual(checkReset({ password: 'अ'.repeat(14), confirm: 'अ'.repeat(14) }), [], 'counted in characters, not bytes');
  assert.deepEqual(resetBody({ token: TOKEN, password: 'p' }), { resetToken: TOKEN, newPassword: 'p' });
});

test('forgotFailure and resetFailure: the text key for each answer; a dead link is told apart so the page offers a new one', () => {
  assert.equal(forgotFailure(0), 'network');
  assert.equal(forgotFailure(429), 'slow');
  assert.equal(forgotFailure(422), 'invalid');
  assert.equal(forgotFailure(500), 'failed');
  assert.equal(forgotFailure(502), 'failed');
  assert.equal(resetFailure(0, 'NETWORK'), 'network');
  assert.equal(resetFailure(400, 'LINK_INVALID_OR_EXPIRED'), 'dead');
  assert.equal(resetFailure(400, 'SOMETHING_ELSE'), 'failed');
  assert.equal(resetFailure(422, 'PASSWORD_REJECTED'), 'passwordRejected');
  assert.equal(resetFailure(422, 'VALIDATION_ERROR'), 'invalid');
  assert.equal(resetFailure(429, 'TOO_MANY_REQUESTS'), 'slow');
  assert.equal(resetFailure(503, null), 'failed');
});

test('waitFrom: seconds up to a minute and a half, whole minutes after; nothing when the header is missing or unusable', () => {
  assert.deepEqual(waitFrom('42'), { unit: 'seconds', n: 42 });
  assert.deepEqual(waitFrom('90'), { unit: 'seconds', n: 90 });
  assert.deepEqual(waitFrom('91'), { unit: 'minutes', n: 2 });
  assert.deepEqual(waitFrom('3600'), { unit: 'minutes', n: 60 });
  assert.deepEqual(waitFrom('0.4'), { unit: 'seconds', n: 1 });
  for (const bad of [null, undefined, '', 'soon', '0', '-5', 'Infinity']) assert.equal(waitFrom(bad), null, String(bad));
});

test('every text the recovery pages use exists in English and Hindi, and the wait texts carry their {n}', () => {
  const keys = Object.keys(messages.en).filter((k) => /^(fp|rp)_/.test(k));
  assert.ok(keys.length >= 40);
  for (const k of keys) {
    assert.ok(messages.hi[k] && messages.hi[k].length > 2, `hi ${k}`);
    assert.ok(messages.en[k].length > 2, `en ${k}`);
  }
  for (const lang of ['en', 'hi'])
    for (const k of ['fp_err_wait_seconds', 'fp_err_wait_minutes']) assert.ok(messages[lang][k].includes('{n}'), `${lang} ${k}`);
  for (const k of [
    'fp_err_network',
    'fp_err_slow',
    'fp_err_invalid',
    'fp_err_failed',
    'rp_err_network',
    'rp_err_passwordRejected',
    'rp_err_invalid',
    'rp_err_slow',
    'rp_err_failed',
  ])
    assert.ok(messages.en[k], k);
  // Every key the page code builds must exist.
  for (const p of ['EMAIL']) assert.ok(messages.en[`fp_chk_${p}`]);
  for (const p of ['PASSWORD_SHORT', 'PASSWORD_LONG', 'PASSWORD_MATCH']) assert.ok(messages.en[`rp_chk_${p}`]);
});
