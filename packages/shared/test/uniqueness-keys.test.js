import test from 'node:test';
import assert from 'node:assert/strict';
import { mobileKey, MOBILE_PATTERN, bankNumberKey, BANK_NUMBER_PATTERN } from '../src/security/uniqueness-keys.js';

test('mobile key: Indian numbers only; the key is the 10 digits, with or without +91', () => {
  assert.equal(mobileKey('9876543210'), '9876543210');
  assert.equal(mobileKey('+919876543210'), '9876543210');
  assert.equal(mobileKey('9876543210'), mobileKey('+919876543210'));
  assert.notEqual(mobileKey('9876543211'), mobileKey('9876543210'));
  for (const bad of [
    '',
    '987654321',
    '98765432101',
    '919876543210',
    '+449876543210',
    '+11234567890',
    '+91987654321',
    '+9198765432101',
    '98765 43210',
    '98765 4321',
    ' 987654321',
    '987654321 ',
    '+91 9876543210',
    '98765-43210',
    '++919876543210',
    '+9876543210',
    'abcdefghij',
    null,
    undefined,
    9876543210,
  ])
    assert.equal(mobileKey(bad), null, String(bad));
});

test('mobile pattern matches what the key accepts', () => {
  const re = new RegExp(MOBILE_PATTERN);
  for (const good of ['9876543210', '+919876543210']) assert.ok(re.test(good), good);
  for (const bad of ['987654321', '919876543210', '+449876543210', '98765 43210', '+91987654321', ''])
    assert.equal(re.test(bad), false, bad);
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
