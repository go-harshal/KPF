// Opening stock import rules (D-0186): mapping and row checks, pure. All names and quantities are synthetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkMapping, checkRow, readRow } from '../src/imports/opening-stock-rules.js';

const oid = (n) => `${n}`.padStart(24, 'a');
const plain = { _id: oid(1), status: 'DRAFT', unitCode: 'TRAY', variants: [] };
const split = {
  _id: oid(2),
  status: 'DRAFT',
  unitCode: 'KG',
  variants: [
    { _id: oid(3), code: 'WHOLE', isActive: true },
    { _id: oid(4), code: 'OLD', isActive: false },
  ],
};

test('the mapping names a column for each field, ignoring case and spaces', () => {
  const ok = checkMapping({ sku: ' SKU ', quantity: 'Qty' }, ['sku', 'qty', 'note']);
  assert.deepEqual(ok, { ok: true, columns: { sku: 0, quantity: 1 } });
});

test('a mapping with a missing, unknown, absent or reused column is refused with where and why', () => {
  const r = checkMapping({ sku: 'nope', quantity: 'sku', weird: 'qty' }, ['sku', 'qty']);
  assert.equal(r.ok, false);
  const msgs = Object.fromEntries(r.errors.map((e) => [e.path, e.message]));
  assert.equal(msgs['mapping.sku'], 'COLUMN_NOT_IN_FILE');
  assert.equal(msgs['mapping.weird'], 'FIELD_NOT_KNOWN');
  assert.equal(checkMapping({ sku: 'sku' }, ['sku']).errors[0].message, 'FIELD_REQUIRED');
  assert.equal(checkMapping({ sku: 'sku', quantity: 'sku' }, ['sku']).errors[0].message, 'COLUMN_USED_TWICE');
  assert.equal(checkMapping([], ['sku']).errors[0].message, 'MUST_BE_AN_OBJECT');
});

test('a row is read through the mapping: sku and variant code in capitals, text trimmed', () => {
  assert.deepEqual(readRow([' egg-tray ', '', ' 12 '], { sku: 0, variantCode: 1, quantity: 2 }), {
    sku: 'EGG-TRAY',
    variantCode: '',
    quantity: '12',
  });
});

test('a product without variants takes no variant code; one with variants needs an active one', () => {
  assert.equal(checkRow({ sku: 'EGG-TRAY', variantCode: '', quantity: '12' }, plain, 0).ok, true);
  assert.equal(checkRow({ sku: 'EGG-TRAY', variantCode: 'X', quantity: '12' }, plain, 0).code, 'PRODUCT_HAS_NO_VARIANTS');
  assert.equal(checkRow({ sku: 'CHICKEN', variantCode: '', quantity: '2' }, split, 3).code, 'VARIANT_REQUIRED');
  assert.equal(checkRow({ sku: 'CHICKEN', variantCode: 'OLD', quantity: '2' }, split, 3).code, 'VARIANT_NOT_FOUND_OR_INACTIVE');
  assert.equal(checkRow({ sku: 'CHICKEN', variantCode: 'NOPE', quantity: '2' }, split, 3).code, 'VARIANT_NOT_FOUND_OR_INACTIVE');
  const good = checkRow({ sku: 'CHICKEN', variantCode: 'WHOLE', quantity: '2.50' }, split, 3);
  assert.deepEqual(good.value, { productId: oid(2), variantId: oid(3), unitCode: 'KG', quantity: '2.5' });
});

test('unknown, archived and badly written products and quantities are refused with a fixed code', () => {
  assert.equal(checkRow({ sku: 'EGG-TRAY', variantCode: '', quantity: '1' }, null, 0).code, 'PRODUCT_NOT_FOUND');
  assert.equal(checkRow({ sku: 'EGG-TRAY', variantCode: '', quantity: '1' }, { ...plain, status: 'ARCHIVED' }, 0).code, 'PRODUCT_ARCHIVED');
  assert.equal(checkRow({ sku: '?', variantCode: '', quantity: '1' }, plain, 0).code, 'SKU_NOT_VALID');
  assert.equal(checkRow({ sku: 'EGG-TRAY', variantCode: '', quantity: '1.5' }, plain, 0).code, 'QUANTITY_PRECISION');
  assert.equal(checkRow({ sku: 'EGG-TRAY', variantCode: '', quantity: '0' }, plain, 0).code, 'QUANTITY_NOT_VALID');
  assert.equal(checkRow({ sku: 'EGG-TRAY', variantCode: '', quantity: '-3' }, plain, 0).code, 'QUANTITY_NOT_VALID');
  assert.equal(checkRow({ sku: 'EGG-TRAY', variantCode: '', quantity: '1e3' }, plain, 0).code, 'QUANTITY_NOT_VALID');
});
