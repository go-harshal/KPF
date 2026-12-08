import test from 'node:test';
import assert from 'node:assert/strict';
import { mobileKey, bankNumberKey, BANK_NUMBER_PATTERN } from '../src/security/uniqueness-keys.js';

test('mobile key: a leading plus does not make a different number; spaces and letters are not numbers', () => {
  assert.equal(mobileKey('+919876543210'), '919876543210');
  assert.equal(mobileKey('919876543210'), '919876543210');
  assert.equal(mobileKey('9876543210'), '9876543210');
  for (const bad of [
    '',
    '123456',
    '1234567890123456',
    '98765 43210',
    '98765-43210',
    '++919876543210',
    'abcdefghij',
    null,
    undefined,
    9876543210,
  ])
    assert.equal(mobileKey(bad), null, String(bad));
});

test('mobile key: the same number with and without its country code is NOT caught (OPEN-17, no country rule in the PRD)', () => {
  assert.notEqual(mobileKey('9876543210'), mobileKey('+919876543210'));
});

test('bank number key: case, spaces and separators do not make a different number', () => {
  const k = bankNumberKey('UTR1234');
  assert.equal(k, 'UTR1234');
  for (const same of ['utr1234', 'UTR 1234', 'utr-1234', 'UTR/1234', 'U.T.R 1234', 'utr_1234']) assert.equal(bankNumberKey(same), k, same);
  assert.notEqual(bankNumberKey('UTR1235'), k);
  assert.notEqual(bankNumberKey('UTR12345'), k);
});

test('bank number key: too short, punctuation-only, bad characters and non-strings are refused', () => {
  for (const bad of ['', 'AB1', '----', 'A-.-', ' UTR1234', '-UTR1234', 'UTR1234#', 'UTR\n1234', 'x'.repeat(65), null, undefined, 123456])
    assert.equal(bankNumberKey(bad), null, JSON.stringify(bad));
  assert.equal(bankNumberKey('A'.repeat(64)), 'A'.repeat(64));
});

test('bank number pattern matches what the key accepts, apart from the length rules', () => {
  const re = new RegExp(BANK_NUMBER_PATTERN);
  for (const good of ['UTR1234', 'utr-1234', 'A 1 2 3']) assert.ok(re.test(good), good);
  for (const bad of ['-UTR', ' UTR', 'UTR#1', '']) assert.equal(re.test(bad), false, bad);
});
