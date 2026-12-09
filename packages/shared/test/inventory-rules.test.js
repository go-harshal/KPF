import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inventoryRules as r } from '../src/index.js';

const id = (n) => String(n).padStart(24, '0');

test('decimal text is normalised without floating point', () => {
  assert.equal(r.normalizeDecimal('3.500'), '3.5');
  assert.equal(r.normalizeDecimal('2.0'), '2');
  assert.equal(r.normalizeDecimal('0.000'), '0');
  assert.equal(r.normalizeDecimal('-1.250'), '-1.25');
  assert.equal(r.normalizeDecimal('100'), '100');
});

test('a receipt needs a positive quantity within the unit precision, a reason and an allowed source', () => {
  const ok = { productId: id(1), quantity: '12.50', source: 'PRODUCTION_OUTPUT', reason: 'Morning batch' };
  const res = r.checkReceipt(ok, { precision: 2, opening: false });
  assert.equal(res.ok, true);
  assert.equal(res.value.quantity, '12.5');
  assert.equal(res.value.variantId, null);
  assert.equal(r.checkReceipt({ ...ok, quantity: '12.505' }, { precision: 2, opening: false }).reason, 'QUANTITY_PRECISION');
  assert.equal(r.checkReceipt({ ...ok, quantity: '0' }, { precision: 2, opening: false }).reason, 'QUANTITY_NOT_VALID');
  assert.equal(r.checkReceipt({ ...ok, quantity: '-3' }, { precision: 2, opening: false }).reason, 'QUANTITY_NOT_VALID');
  assert.equal(r.checkReceipt({ ...ok, reason: 'ab' }, { precision: 2, opening: false }).reason, 'REASON_LENGTH');
  assert.equal(r.checkReceipt({ ...ok, source: 'OPENING_BALANCE' }, { precision: 2, opening: false }).reason, 'SOURCE_NOT_ALLOWED_HERE');
  assert.equal(r.checkReceipt({ ...ok, source: 'ADJUSTMENT_REVERSAL' }, { precision: 2, opening: false }).reason, 'REFERENCE_REQUIRED');
  assert.equal(r.checkReceipt(ok, { precision: 2, opening: true }).reason, 'SOURCE_MUST_BE_OPENING_BALANCE');
  assert.equal(r.checkReceipt({ ...ok, source: 'OPENING_BALANCE' }, { precision: 2, opening: true }).ok, true);
  assert.equal(r.checkReceipt({ ...ok, productId: 'x' }, { precision: 2, opening: false }).reason, 'ID_NOT_VALID');
});

test('an adjustment is a signed non-zero quantity with a reason and bounded evidence', () => {
  const ok = { productId: id(1), quantityDelta: '-2', reason: 'Dead on arrival' };
  assert.equal(r.checkAdjustment(ok, { precision: 0 }).value.quantityDelta, '-2');
  assert.equal(r.checkAdjustment({ ...ok, quantityDelta: '+2' }, { precision: 0 }).reason, 'QUANTITY_NOT_VALID');
  assert.equal(r.checkAdjustment({ ...ok, quantityDelta: '0' }, { precision: 0 }).reason, 'QUANTITY_NOT_VALID');
  assert.equal(r.checkAdjustment({ ...ok, quantityDelta: '-0.5' }, { precision: 0 }).reason, 'QUANTITY_PRECISION');
  assert.equal(r.checkAdjustment({ ...ok, evidenceAssetIds: [id(2), id(2)] }, { precision: 0 }).reason, 'EVIDENCE_NOT_VALID');
  assert.equal(
    r.checkAdjustment({ ...ok, evidenceAssetIds: Array.from({ length: 6 }, (_, i) => id(i + 2)) }, { precision: 0 }).reason,
    'EVIDENCE_NOT_VALID',
  );
  assert.deepEqual(r.checkAdjustment({ ...ok, evidenceAssetIds: [id(2)] }, { precision: 0 }).value.evidenceAssetIds, [id(2)]);
});

test('the location needs a name, an address and an explicit confirmation flag', () => {
  assert.equal(r.checkLocation({ name: 'Farm', address: '12 Test Road', validated: true }).ok, true);
  assert.equal(r.checkLocation({ name: '', address: '12 Test Road', validated: true }).reason, 'NAME_LENGTH');
  assert.equal(r.checkLocation({ name: 'Farm', address: 'x', validated: true }).reason, 'ADDRESS_LENGTH');
  assert.equal(r.checkLocation({ name: 'Farm', address: '12 Test Road' }).reason, 'VALIDATED_REQUIRED');
});

test('stock count: zero is a valid counted quantity, other quantities follow the unit precision', () => {
  assert.equal(r.countedMicro('0', 0).micro, 0n);
  assert.equal(r.countedMicro('0.000', 3).micro, 0n);
  assert.equal(r.countedMicro('2.5', 3).micro, 2_500_000n);
  assert.equal(r.countedMicro('2.5', 0).reason, 'QUANTITY_PRECISION');
  assert.equal(r.countedMicro('-1', 0).ok, false);
  assert.equal(r.countedMicro('abc', 0).ok, false);
});

test('stock count shape: time not in the future, 1 to 200 distinct lines, ids and text checked', () => {
  const now = new Date('2026-12-09T12:00:00Z');
  const ok = { countedAt: '2026-12-09T10:00:00Z', lines: [{ productId: id(7), countedQuantity: '5', unitCode: 'PCS' }] };
  assert.equal(r.checkStockCountShape(ok, now).ok, true);
  assert.equal(r.checkStockCountShape({ ...ok, countedAt: '2026-12-10T10:00:00Z' }, now).reason, 'COUNT_TIME_IN_FUTURE');
  assert.equal(r.checkStockCountShape({ ...ok, countedAt: 'yesterday' }, now).reason, 'DATE_TIME_NOT_VALID');
  assert.equal(r.checkStockCountShape({ ...ok, lines: [] }, now).reason, 'LINES_REQUIRED');
  assert.equal(r.checkStockCountShape({ ...ok, lines: [ok.lines[0], ok.lines[0]] }, now).reason, 'DUPLICATE_LINE');
  assert.equal(r.checkStockCountShape({ ...ok, lines: [{ ...ok.lines[0], productId: 'x' }] }, now).field, 'lines[0].productId');
  assert.equal(r.checkStockCountShape({ ...ok, lines: [{ ...ok.lines[0], countedQuantity: 5 }] }, now).reason, 'QUANTITY_NOT_VALID');
  assert.equal(r.checkStockCountShape({ ...ok, lines: [{ ...ok.lines[0], unitCode: '' }] }, now).reason, 'UNIT_REQUIRED');
  const many = Array.from({ length: 201 }, (_v, n) => ({
    productId: n.toString(16).padStart(24, '0'),
    countedQuantity: '1',
    unitCode: 'PCS',
  }));
  assert.equal(r.checkStockCountShape({ ...ok, lines: many }, now).reason, 'TOO_MANY_LINES');
});
