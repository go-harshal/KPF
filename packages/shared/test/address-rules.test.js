import test from 'node:test';
import assert from 'node:assert/strict';
import { addressRules as r } from '../src/index.js';

test('fields: trimmed, an empty optional text clears, the address line and contact name can never be empty', () => {
  assert.deepEqual(r.checkAddressFields({ addressLine1: '  12   Main Road ', landmark: '' }), {
    ok: true,
    value: { addressLine1: '12 Main Road', landmark: null },
  });
  assert.deepEqual(r.checkAddressFields({ addressLine1: '' }), { ok: false, field: 'addressLine1', reason: 'REQUIRED' });
  assert.deepEqual(r.checkAddressFields({ addressLine1: 'ab' }), { ok: false, field: 'addressLine1', reason: 'TOO_SHORT' });
  assert.deepEqual(r.checkAddressFields({ contactPerson: ' ' }), { ok: false, field: 'contactPerson', reason: 'REQUIRED' });
  assert.equal(r.checkAddressFields({ addressLine2: 'x'.repeat(201) }).reason, 'TOO_LONG');
  assert.equal(r.checkAddressFields({ landmark: 5 }).reason, 'NOT_TEXT');
  assert.deepEqual(r.checkAddressFields({}), { ok: true, value: {} });
});

test('mobile: Indian numbers only, stored as +91 and ten digits, empty clears', () => {
  assert.equal(r.checkAddressFields({ contactMobile: '9876543210' }).value.contactMobile, '+919876543210');
  assert.equal(r.checkAddressFields({ contactMobile: '+919876543210' }).value.contactMobile, '+919876543210');
  assert.equal(r.checkAddressFields({ contactMobile: '' }).value.contactMobile, null);
  assert.equal(r.checkAddressFields({ contactMobile: '12345' }).reason, 'NOT_AN_INDIAN_MOBILE');
  assert.equal(r.checkAddressFields({ isDefault: 'yes' }).reason, 'NOT_BOOLEAN');
  assert.equal(r.checkAddressFields({ isDefault: true }).value.isDefault, true);
});

test('same address: same PIN code and same line, ignoring case', () => {
  assert.equal(r.sameAddress({ pinCodeId: 'p', addressLine1: 'A Road' }, { pinCodeId: 'p', addressLine1: 'a road' }), true);
  assert.equal(r.sameAddress({ pinCodeId: 'p', addressLine1: 'A Road' }, { pinCodeId: 'q', addressLine1: 'A Road' }), false);
});

test('removal: the last address stays, removing the default promotes the oldest other, an unknown id is not found', () => {
  const a = { _id: 'a', isDefault: true };
  const b = { _id: 'b', isDefault: false };
  const c = { _id: 'c', isDefault: false };
  assert.deepEqual(r.planRemoval([a], 'a'), { allowed: false, reason: 'LAST_ADDRESS' });
  assert.deepEqual(r.planRemoval([a, b, c], 'a'), { allowed: true, promote: 'b' });
  assert.deepEqual(r.planRemoval([a, b, c], 'c'), { allowed: true, promote: null });
  assert.deepEqual(r.planRemoval([a, b], 'z'), { allowed: false, reason: 'NOT_FOUND' });
  assert.equal(r.MAX_ACTIVE_ADDRESSES, 10);
});
