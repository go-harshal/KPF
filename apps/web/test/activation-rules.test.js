import test from 'node:test';
import assert from 'node:assert/strict';
import { activationBody, activationFailure, checkActivation, readActivationToken } from '../lib/activation-rules.js';

const TOKEN = 'Ab3_-'.repeat(9); // 45 characters of the URL-safe alphabet

test('the token is read from the part after #, and anything that does not look like one gives nothing', () => {
  assert.equal(readActivationToken(`#token=${TOKEN}`), TOKEN);
  assert.equal(readActivationToken(`token=${TOKEN}`), TOKEN);
  assert.equal(readActivationToken(''), '');
  assert.equal(readActivationToken(undefined), '');
  assert.equal(readActivationToken('#token='), '');
  assert.equal(readActivationToken('#token=short'), '');
  assert.equal(readActivationToken(`#token=${TOKEN}&x=1`), '', 'extra parts are not guessed at');
  assert.equal(readActivationToken(`#other=${TOKEN}`), '');
  assert.equal(readActivationToken(`#token=${TOKEN}%`), '', 'bad escapes');
  assert.equal(readActivationToken(`#token=${'a b'.repeat(20)}`), '', 'characters outside the alphabet');
  assert.equal(readActivationToken(`#token=${'a'.repeat(513)}`), '');
});

test('the form: e-mail, a password of at least 14 characters, and the same password twice', () => {
  const ok = { email: 'a@b.test', password: 'p'.repeat(14), confirm: 'p'.repeat(14) };
  assert.deepEqual(checkActivation(ok), []);
  assert.deepEqual(checkActivation({ ...ok, email: 'nobody' }), ['EMAIL']);
  assert.deepEqual(checkActivation({ ...ok, email: ' ' }), ['EMAIL']);
  assert.deepEqual(checkActivation({ ...ok, password: 'p'.repeat(13), confirm: 'p'.repeat(13) }), ['PASSWORD_SHORT']);
  assert.deepEqual(checkActivation({ ...ok, password: 'p'.repeat(257), confirm: 'p'.repeat(257) }), ['PASSWORD_LONG']);
  assert.deepEqual(checkActivation({ ...ok, confirm: 'q'.repeat(14) }), ['PASSWORD_MATCH']);
  assert.deepEqual(checkActivation({}), ['EMAIL', 'PASSWORD_SHORT']);
  // Characters, not bytes: fourteen Hindi letters are fourteen.
  assert.deepEqual(checkActivation({ ...ok, password: 'क'.repeat(14), confirm: 'क'.repeat(14) }), []);
});

test('the body holds the e-mail trimmed, the token as read and the password as typed, and nothing else', () => {
  assert.deepEqual(activationBody({ email: ' a@b.test ', token: TOKEN, password: ' keep my spaces ', extra: 1 }), {
    email: 'a@b.test',
    activationToken: TOKEN,
    newPassword: ' keep my spaces ',
  });
});

test('failures: each answer maps to one message, and an unknown one to "failed"', () => {
  assert.equal(activationFailure(0, 'NETWORK'), 'network');
  assert.equal(activationFailure(400, 'ACTIVATION_LINK_INVALID'), 'linkInvalid');
  assert.equal(activationFailure(422, 'PASSWORD_REJECTED'), 'passwordRejected');
  assert.equal(activationFailure(422, 'VALIDATION_ERROR'), 'invalid');
  assert.equal(activationFailure(429, 'RATE_LIMITED'), 'slow');
  assert.equal(activationFailure(500, 'X'), 'failed');
  assert.equal(activationFailure(400, 'SOMETHING_ELSE'), 'failed');
});
