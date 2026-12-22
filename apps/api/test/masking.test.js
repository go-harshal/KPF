import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskBody, MASK_FIELDS } from '../src/services/masking.js';

test('masks the chosen kinds at any depth and leaves the rest', () => {
  const at = new Date();
  const body = {
    name: 'A',
    mobile: '+919876543210',
    nested: [{ addresses: [{ addressLine1: '1 Road', addressLine2: '', landmark: null, pinCode: '000000' }] }],
    order: { buyerGstin: '22AAAAA0000A1Z5', email: 'someone@example.test', at },
  };
  const out = maskBody(body, MASK_FIELDS);
  assert.equal(out.mobile, '+91XXXXXXXXXX');
  assert.deepEqual(out.nested[0].addresses[0], { addressLine1: '***', addressLine2: '', landmark: null, pinCode: '000000' });
  assert.equal(out.order.buyerGstin, '***');
  assert.equal(out.order.email, 's***@example.test');
  assert.equal(out.order.at, at);
  assert.equal(out.name, 'A');
  assert.equal(body.mobile, '+919876543210', 'the original is not changed');
});

test('nothing chosen, or nothing to mask, returns the body', () => {
  const body = { mobile: '9876543210' };
  assert.equal(maskBody(body, []), body);
  assert.equal(maskBody(undefined, MASK_FIELDS), undefined);
  assert.deepEqual(maskBody(body, ['EMAIL']), body);
});
