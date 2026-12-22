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

import { reasonProblem, statusActions } from '../lib/customer-rules.js';
import { messages as allMessages } from '../lib/i18n.js';

test('P1-506 the customer page offers only the status changes that fit, and needs a reason of 3 to 500 characters', () => {
  assert.deepEqual(statusActions('ACTIVE'), ['suspend', 'deactivate']);
  assert.deepEqual(statusActions('SUSPENDED'), ['reactivate', 'deactivate']);
  assert.deepEqual(statusActions('DEACTIVATED'), ['reactivate']);
  for (const s of ['PENDING_APPROVAL', 'REJECTED', 'DRAFT', 'DELETED', undefined]) assert.deepEqual(statusActions(s), [], String(s));
  assert.equal(reasonProblem('ab'), 'TOO_SHORT');
  assert.equal(reasonProblem('   a  '), 'TOO_SHORT');
  assert.equal(reasonProblem('Unpaid dues'), null);
  assert.equal(reasonProblem('x'.repeat(501)), 'TOO_LONG');
  assert.equal(reasonProblem(undefined), 'TOO_SHORT');
});

test('P1-507 every customer status word exists in English and Hindi', () => {
  const keys = Object.keys(allMessages.en).filter((k) =>
    /^custd_(do|help|confirm|reason|msg_status|msg_neverApproved|msg_stepCancelled|statusGroup)/.test(k),
  );
  assert.ok(keys.length >= 16);
  for (const k of keys) assert.ok(allMessages.hi[k], `Hindi ${k}`);
});

import { classificationBody } from '../lib/customer-rules.js';

test('a change of types or pricing class sends both in full with the version, only when something differs', () => {
  const current = { approvedCustomerTypes: ['TRADER'], version: 4 };
  const form = { types: ['TRADER'], pricingClassId: '', reason: 'Opened a restaurant' };
  assert.deepEqual(classificationBody(current, form), { body: null, problems: [] });
  assert.deepEqual(classificationBody(current, { ...form, types: ['RESTAURANT', 'TRADER'] }).body, {
    approvedCustomerTypes: ['TRADER', 'RESTAURANT'],
    pricingClassId: null,
    reason: 'Opened a restaurant',
    expectedVersion: 4,
  });
  assert.equal(classificationBody(current, { ...form, pricingClassId: 'abc' }).body.pricingClassId, 'abc');
  assert.deepEqual(classificationBody(current, { types: [], pricingClassId: '', reason: 'no' }), {
    body: null,
    problems: ['TYPES', 'REASON'],
  });
});
