import assert from 'node:assert/strict';
import test from 'node:test';
import {
  activeVariants,
  checkAdjustmentForm,
  checkLocationForm,
  checkOpeningForm,
  quantityProblem,
  stockProducts,
} from '../lib/stock-entry.js';

const plain = { id: 'a'.repeat(24), unitCode: 'KG', status: 'PUBLISHED', variants: [] };
const withVariants = {
  id: 'b'.repeat(24),
  unitCode: 'BIRD',
  status: 'PUBLISHED',
  variants: [
    { id: 'c'.repeat(24), isActive: true },
    { id: 'd'.repeat(24), isActive: false },
  ],
};

test('quantities: positive text within the unit places; signed ones may be negative; zero and junk refused', () => {
  assert.equal(quantityProblem('12.5', 3), null);
  assert.equal(quantityProblem('12.500', 1), null, 'trailing zeros are not extra places');
  assert.equal(quantityProblem('12.55', 1), 'QUANTITY_PRECISION');
  assert.equal(quantityProblem('0', 3), 'QUANTITY_NOT_VALID');
  assert.equal(quantityProblem('0.000', 3), 'QUANTITY_NOT_VALID');
  assert.equal(quantityProblem('-4', 3), 'QUANTITY_NOT_VALID');
  assert.equal(quantityProblem('-4', 3, { signed: true }), null);
  assert.equal(quantityProblem('-0', 3, { signed: true }), 'QUANTITY_NOT_VALID');
  assert.equal(quantityProblem('1e3', 3), 'QUANTITY_NOT_VALID');
  assert.equal(quantityProblem('', 3), 'QUANTITY_NOT_VALID');
  assert.equal(quantityProblem('1000000000', 0), 'QUANTITY_TOO_LARGE');
});

test('archived products are not offered; inactive variants are not offered', () => {
  assert.deepEqual(stockProducts([plain, { ...plain, id: 'x', status: 'ARCHIVED' }]), [plain]);
  assert.deepEqual(
    activeVariants(withVariants).map((v) => v.id),
    ['c'.repeat(24)],
  );
});

test('the opening balance: product, variant when the product has them, amount, reason; always the opening source', () => {
  const ok = checkOpeningForm({ quantity: '5', reason: 'Counted on day one', reference: ' ' }, plain, 3);
  assert.deepEqual(ok, {
    body: { productId: plain.id, quantity: '5', unitCode: 'KG', source: 'OPENING_BALANCE', reason: 'Counted on day one' },
    problems: [],
  });
  assert.deepEqual(checkOpeningForm({ quantity: '5', reason: 'abc' }, withVariants, 0).problems, ['VARIANT_REQUIRED']);
  const r = checkOpeningForm({ quantity: '40', reason: 'abc', variantId: 'c'.repeat(24), reference: 'Sheet 1' }, withVariants, 0);
  assert.equal(r.problems.length, 0);
  assert.equal(r.body.variantId, 'c'.repeat(24));
  assert.equal(r.body.reference, 'Sheet 1');
  assert.deepEqual(checkOpeningForm({ quantity: '0', reason: 'ab' }, plain, 3).problems, ['QUANTITY_NOT_VALID', 'REASON_LENGTH']);
  assert.deepEqual(checkOpeningForm({ quantity: '5', reason: 'abc' }, null, 3).problems, ['PRODUCT_REQUIRED']);
  assert.deepEqual(checkOpeningForm({ quantity: '5', reason: 'abc', reference: 'x'.repeat(101) }, plain, 3).problems, ['REFERENCE_LENGTH']);
});

test('an adjustment may remove stock and must say why', () => {
  const r = checkAdjustmentForm({ quantityDelta: ' -2.5 ', reason: ' Spoiled ' }, plain, 3);
  assert.deepEqual(r.body, { productId: plain.id, quantityDelta: '-2.5', unitCode: 'KG', reason: 'Spoiled' });
  assert.deepEqual(checkAdjustmentForm({ quantityDelta: '0', reason: 'x' }, plain, 3).problems, ['QUANTITY_NOT_VALID', 'REASON_LENGTH']);
});

test('location: a name and an address; confirming is a separate choice', () => {
  assert.deepEqual(checkLocationForm({ name: ' Farm ', address: ' Dewas, MP ', validated: true }).body, {
    name: 'Farm',
    address: 'Dewas, MP',
    validated: true,
  });
  assert.deepEqual(checkLocationForm({ name: '', address: 'abcd' }).problems, ['NAME_LENGTH', 'ADDRESS_LENGTH']);
  assert.equal(checkLocationForm({ name: 'F', address: 'abcde' }).body.validated, false);
});
