import assert from 'node:assert/strict';
import { test } from 'node:test';
import { receiptProblems } from '../lib/receipt-rules.js';

const plain = { id: 'p1', unitCode: 'KG', variants: [] };
const withVariants = { id: 'p3', unitCode: 'KG', variants: [{ id: 'v1' }] };
const ok = { productId: 'p1', variantId: '', quantity: '12.5', source: 'PRODUCTION_OUTPUT', reference: '', reason: 'Morning batch' };

test('a complete receipt has no problems', () => {
  assert.deepEqual(receiptProblems(ok, plain), []);
  assert.deepEqual(receiptProblems({ ...ok, quantity: ' 3 ' }, plain), []);
});

test('no product chosen, or a variant missing for a product that has variants', () => {
  assert.deepEqual(receiptProblems(ok, undefined), ['PRODUCT_NOT_FOUND']);
  assert.deepEqual(receiptProblems({ ...ok, productId: 'p3' }, withVariants), ['VARIANT_REQUIRED']);
  assert.deepEqual(receiptProblems({ ...ok, productId: 'p3', variantId: 'v1' }, withVariants), []);
});

test('the quantity must be plain digits above zero, with at most 12 whole digits and 6 decimals', () => {
  for (const bad of ['', '0', '0.000', '-3', '1e3', '1,5', '12.1234567', '1234567890123', 'abc', '.5'])
    assert.deepEqual(receiptProblems({ ...ok, quantity: bad }, plain), ['QUANTITY_NOT_VALID'], bad);
  for (const good of ['1', '0.5', '999999999999', '12.123456'])
    assert.deepEqual(receiptProblems({ ...ok, quantity: good }, plain), [], good);
});

test('a reversal needs a reference; the reference and the reason have length limits', () => {
  const reversal = { ...ok, source: 'ADJUSTMENT_REVERSAL' };
  assert.deepEqual(receiptProblems(reversal, plain), ['REFERENCE_REQUIRED']);
  assert.deepEqual(receiptProblems({ ...reversal, reference: '   ' }, plain), ['REFERENCE_REQUIRED']);
  assert.deepEqual(receiptProblems({ ...reversal, reference: 'ADJ-1' }, plain), []);
  assert.deepEqual(receiptProblems({ ...ok, reference: 'x'.repeat(101) }, plain), ['REFERENCE_LENGTH']);
  assert.deepEqual(receiptProblems({ ...ok, reason: 'ab' }, plain), ['REASON_LENGTH']);
  assert.deepEqual(receiptProblems({ ...ok, reason: 'x'.repeat(501) }, plain), ['REASON_LENGTH']);
  assert.deepEqual(receiptProblems({ ...ok, reason: '  abc  ' }, plain), []);
});

test('several problems are all listed, in a stable order', () => {
  assert.deepEqual(receiptProblems({ ...ok, quantity: '', reason: '', source: 'ADJUSTMENT_REVERSAL' }, undefined), [
    'PRODUCT_NOT_FOUND',
    'QUANTITY_NOT_VALID',
    'REFERENCE_REQUIRED',
    'REASON_LENGTH',
  ]);
});
