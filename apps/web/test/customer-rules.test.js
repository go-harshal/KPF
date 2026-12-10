import assert from 'node:assert/strict';
import { test } from 'node:test';
import { customerPatch } from '../lib/customer-rules.js';

const current = { fullName: 'Ramesh Patel' };
const blank = { fullName: 'Ramesh Patel', alternateMobile: '', gstin: '', additionalInformation: '' };

test('nothing typed beyond the saved name changes nothing', () => {
  assert.deepEqual(customerPatch(current, blank), { body: {}, problems: [] });
  assert.deepEqual(customerPatch(current, { ...blank, fullName: '  Ramesh Patel  ' }), { body: {}, problems: [] });
});

test('only fields that changed or were typed are sent', () => {
  assert.deepEqual(customerPatch(current, { ...blank, fullName: 'Ramesh K Patel' }).body, { fullName: 'Ramesh K Patel' });
  assert.deepEqual(customerPatch(current, { ...blank, alternateMobile: '98765 43210' }).body, { alternateMobile: '9876543210' });
  assert.deepEqual(customerPatch(current, { ...blank, alternateMobile: '+919876543210' }).body, { alternateMobile: '+919876543210' });
  assert.deepEqual(customerPatch(current, { ...blank, gstin: ' 23abcde1234f1z5 ' }).body, { gstin: '23ABCDE1234F1Z5' });
  assert.deepEqual(customerPatch(current, { ...blank, additionalInformation: ' Prefers morning pickup ' }).body, {
    additionalInformation: 'Prefers morning pickup',
  });
});

test('mistakes are listed with the API reason codes and nothing is sent for them', () => {
  assert.deepEqual(customerPatch(current, { ...blank, fullName: 'R' }), { body: {}, problems: ['NAME_LENGTH'] });
  assert.deepEqual(customerPatch(current, { ...blank, fullName: 'x'.repeat(121) }).problems, ['NAME_LENGTH']);
  for (const bad of ['12345', '98765-43210', '+9198765432101', 'abcdefghij', '09876543210'])
    assert.deepEqual(customerPatch(current, { ...blank, alternateMobile: bad }).problems, ['MOBILE_NOT_VALID'], bad);
  for (const bad of ['23ABCDE1234F1Z', '23ABCDE1234F1Z55', '23ABCDE1234F-Z5'])
    assert.deepEqual(customerPatch(current, { ...blank, gstin: bad }).problems, ['GSTIN_NOT_VALID'], bad);
  assert.deepEqual(customerPatch(current, { ...blank, additionalInformation: 'x'.repeat(1001) }).problems, ['INFO_LENGTH']);
  const many = customerPatch(current, { fullName: '', alternateMobile: '1', gstin: '1', additionalInformation: 'x'.repeat(1001) });
  assert.deepEqual(many.problems, ['NAME_LENGTH', 'MOBILE_NOT_VALID', 'GSTIN_NOT_VALID', 'INFO_LENGTH']);
});
