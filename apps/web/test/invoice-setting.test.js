import assert from 'node:assert/strict';
import { test } from 'node:test';
import { invoiceFailure, invoiceForm } from '../lib/invoice-setting.js';

test('the boxes become the stored value; empty Hindi boxes are left out and the switch is true only when ticked', () => {
  const v = invoiceForm({ legalName: ' A ', hi_legalName: 'अ', hi_terms: ' ', enabled: 'on' });
  assert.equal(v.legalName, 'A');
  assert.equal(v.enabled, true);
  assert.deepEqual(v.hi, { legalName: 'अ' });
  assert.equal(invoiceForm({}).enabled, false);
});

test('a refusal names its reason', () => {
  assert.equal(invoiceFailure({ status: 422, errors: [{ path: 'value', message: 'GSTIN_STATE_MISMATCH' }] }), 'GSTIN_STATE_MISMATCH');
  assert.equal(invoiceFailure({ status: 422, errors: [{ path: 'value', message: 'OTHER' }] }), 'failed');
  assert.equal(invoiceFailure({ status: 412 }), 'changed');
});
