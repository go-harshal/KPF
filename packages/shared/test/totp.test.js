import test from 'node:test';
import assert from 'node:assert/strict';
import { base32Encode, base32Decode, hotp, totp, verifyTotp, generateSecret, otpauthUri, stepAt } from '../src/security/totp.js';

const RFC_SECRET = Buffer.from('12345678901234567890');

test('hotp matches the RFC 4226 test vectors', () => {
  const expected = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489'];
  expected.forEach((code, counter) => assert.equal(hotp(RFC_SECRET, counter), code, `counter ${counter}`));
});

test('totp matches the RFC 6238 SHA-1 test vectors (8 digits)', () => {
  const vectors = [
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ];
  for (const [seconds, code] of vectors) assert.equal(totp(RFC_SECRET, seconds * 1000, { digits: 8 }), code, `t=${seconds}`);
});

test('base32 round trips and refuses bad input', () => {
  assert.equal(base32Encode(Buffer.from('foobar')), 'MZXW6YTBOI');
  assert.equal(base32Decode('MZXW6YTBOI').toString(), 'foobar');
  const secret = generateSecret();
  assert.equal(base32Encode(base32Decode(secret)), secret);
  assert.equal(secret.length, 32);
  for (const bad of ['', 'abc1', 'ABC!', null, 12]) assert.throws(() => base32Decode(bad), TypeError);
});

test('verifyTotp accepts the current step and one step either side, and nothing further', () => {
  const secret = base32Encode(RFC_SECRET);
  const now = 1111111111 * 1000;
  const at = (delta) => hotp(RFC_SECRET, stepAt(now) + delta);
  for (const d of [-1, 0, 1]) assert.equal(verifyTotp(secret, at(d), { nowMs: now }).ok, true, `delta ${d}`);
  for (const d of [-2, 2, 5]) assert.equal(verifyTotp(secret, at(d), { nowMs: now }).ok, false, `delta ${d}`);
});

test('verifyTotp refuses a step that was already used, and returns the step to store', () => {
  const secret = base32Encode(RFC_SECRET);
  const now = 1111111111 * 1000;
  const code = hotp(RFC_SECRET, stepAt(now));
  const first = verifyTotp(secret, code, { nowMs: now });
  assert.deepEqual(first, { ok: true, step: stepAt(now) });
  assert.equal(verifyTotp(secret, code, { nowMs: now, lastAcceptedStep: first.step }).ok, false);
  // the next step's code still works after the first was used
  const next = hotp(RFC_SECRET, stepAt(now) + 1);
  assert.equal(verifyTotp(secret, next, { nowMs: now, lastAcceptedStep: first.step }).ok, true);
});

test('verifyTotp refuses malformed codes without throwing', () => {
  const secret = generateSecret();
  for (const bad of ['', '12345', '1234567', 'abcdef', '12 456', null, undefined, 123456])
    assert.deepEqual(verifyTotp(secret, bad, { nowMs: 0 }), { ok: false, step: null }, String(bad));
  assert.throws(() => verifyTotp(secret, '123456', {}), /nowMs/);
});

test('otpauth uri carries issuer, account, secret and the 30 second period', () => {
  const uri = otpauthUri({ secret: 'ABCDEFGH', account: 'owner@example.invalid', issuer: 'Kunal Poultry Farms' });
  assert.match(uri, /^otpauth:\/\/totp\/Kunal%20Poultry%20Farms:owner%40example\.invalid\?/);
  assert.match(uri, /secret=ABCDEFGH/);
  assert.match(uri, /period=30/);
  assert.match(uri, /digits=6/);
});
