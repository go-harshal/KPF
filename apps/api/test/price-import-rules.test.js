// Price import rules (D-0254): no database.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPriceRow, groupPriceRows, paiseOf, startOf } from '../src/imports/price-import-rules.js';

const now = new Date('2026-12-22T20:00:00Z'); // 23 December, 01:30 in India

test('rupees become whole paise; anything doubtful is refused', () => {
  assert.equal(paiseOf('182'), 18200);
  assert.equal(paiseOf('182.5'), 18250);
  assert.equal(paiseOf('0.05'), 5);
  for (const bad of ['', '1,200', '-1', '₹10', '1.234', '1e3', ' 5']) assert.equal(paiseOf(bad), null, bad);
});

test('a start day is an India day: blank or today is at once, a later day is its midnight, a past or impossible day is refused', () => {
  assert.deepEqual(startOf('', now), { ok: true, value: null });
  assert.deepEqual(startOf('2026-12-23', now), { ok: true, value: null });
  assert.deepEqual(startOf('2026-12-24', now), { ok: true, value: '2026-12-23T18:30:00.000Z' });
  assert.equal(startOf('2026-12-22', now).code, 'EFFECTIVE_FROM_IN_PAST');
  for (const bad of ['2027-02-30', '24-12-2026', 'soon']) assert.equal(startOf(bad, now).code, 'DATE_NOT_VALID', bad);
});

test('a row is refused for its own faults', () => {
  const row = { sku: 'EGG', customerType: 'TRADER', pinCode: '455001', price: '10', minQuantity: '', maxQuantity: '', effectiveFrom: '' };
  assert.equal(checkPriceRow(row, now).ok, true);
  assert.equal(checkPriceRow({ ...row, price: '0' }, now).code, 'PRICE_NOT_VALID');
  assert.equal(checkPriceRow({ ...row, pinCode: '055001' }, now).code, 'PIN_CODE_NOT_VALID');
  assert.equal(checkPriceRow({ ...row, maxQuantity: '5' }, now).code, 'MIN_QUANTITY_REQUIRED');
});

test('rows of one key with quantities are one rule in quantity order; mixed rows or different days refuse the group', () => {
  const r = (line, minQuantity, day = '') => ({
    line,
    sku: 'EGG',
    variantCode: '',
    customerType: 'TRADER',
    pinCode: '455001',
    pricingClass: '',
    minQuantity,
    effectiveFrom: day,
  });
  const [ok] = groupPriceRows([r(2, '10'), r(3, '2')]);
  assert.equal(ok.problem, null);
  assert.deepEqual(
    ok.rows.map((x) => x.line),
    [3, 2],
  );
  assert.equal(groupPriceRows([r(2, ''), r(3, '')])[0].problem.code, 'DUPLICATE_IN_FILE');
  assert.equal(groupPriceRows([r(2, '1'), r(3, '')])[0].problem.code, 'DUPLICATE_IN_FILE');
  assert.equal(groupPriceRows([r(2, '1'), r(3, '5', '2027-01-01')])[0].problem.code, 'SLAB_DATES_DIFFER');
});
