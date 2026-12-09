import { test } from 'node:test';
import assert from 'node:assert/strict';
import { priceRuleRules as r } from '../src/index.js';

const id = (n) => String(n).padStart(24, '0');
const base = () => ({
  productId: id(1),
  customerType: 'TRADER',
  pinCodeId: id(2),
  pricingClassId: id(3),
  unitCode: 'KG',
  effectiveFrom: '2027-01-01T00:00:00.000Z',
});
const ok = (b) => r.checkPriceRule(b);

test('a rule needs one price source, in whole paise above zero, with GST included', () => {
  assert.equal(ok(base()).field, 'unitPricePaise');
  assert.equal(ok({ ...base(), unitPricePaise: 0 }).reason, 'PRICE_RANGE');
  assert.equal(ok({ ...base(), unitPricePaise: 10.5 }).reason, 'PRICE_RANGE');
  assert.equal(ok({ ...base(), unitPricePaise: 100, perGramPricePaise: 1 }).reason, 'PER_GRAM_PRICING_NOT_BUILT');
  assert.equal(
    ok({ ...base(), unitPricePaise: 100, quantitySlabs: [{ minimumQuantity: '1', unitPricePaise: 100 }] }).reason,
    'FLAT_PRICE_OR_SLABS',
  );
  const good = ok({ ...base(), unitPricePaise: 12000 });
  assert.equal(good.ok, true);
  assert.equal(good.value.variantId, null);
  assert.deepEqual(good.value.quantitySlabs, []);
});

test('slabs touch end to start, only the last may be open, and nothing is rounded', () => {
  const s = (a, b, p) => ({ minimumQuantity: a, ...(b ? { maximumQuantity: b } : {}), unitPricePaise: p });
  assert.equal(ok({ ...base(), quantitySlabs: [s('1', '10', 100), s('10', '50', 90), s('50', null, 80)] }).ok, true);
  assert.equal(ok({ ...base(), quantitySlabs: [s('1', '10', 100), s('11', null, 90)] }).reason, 'SLABS_MUST_TOUCH');
  assert.equal(ok({ ...base(), quantitySlabs: [s('1', null, 100), s('10', null, 90)] }).reason, 'ONLY_LAST_SLAB_OPEN');
  assert.equal(ok({ ...base(), quantitySlabs: [s('5', '5', 100)] }).reason, 'MAX_NOT_ABOVE_MIN');
  assert.equal(ok({ ...base(), quantitySlabs: [s('0', '5', 100)] }).reason, 'QUANTITY_NOT_VALID');
  assert.equal(ok({ ...base(), quantitySlabs: [s('1.5', '2.50', 100), s('2.5', null, 90)] }).ok, true);
  assert.equal(ok({ ...base(), quantitySlabs: [] }).reason, 'SLAB_COUNT');
});

test('dates, ids and customer type are checked', () => {
  assert.equal(ok({ ...base(), unitPricePaise: 5, effectiveFrom: 'tomorrow' }).reason, 'DATE_NOT_VALID');
  assert.equal(ok({ ...base(), unitPricePaise: 5, effectiveTo: '2026-01-01T00:00:00Z' }).reason, 'END_NOT_AFTER_START');
  assert.equal(ok({ ...base(), unitPricePaise: 5, productId: 'x' }).reason, 'ID_NOT_VALID');
  assert.equal(ok({ ...base(), unitPricePaise: 5, customerType: 'WHOLESALE' }).reason, 'CUSTOMER_TYPE_NOT_VALID');
  const { pricingClassId: _c, ...noClass } = base();
  void _c;
  assert.equal(ok({ ...noClass, unitPricePaise: 5 }).value.pricingClassId, null, 'a class is optional');
  assert.equal(ok({ ...base(), unitPricePaise: 5, pricingClassId: 'x' }).reason, 'ID_NOT_VALID');
});

test('windows overlap only when they share time, and an open end reaches forever', () => {
  const d = (n) => new Date(Date.UTC(2027, 0, n));
  assert.equal(r.windowsOverlap(d(1), d(10), d(10), null), false);
  assert.equal(r.windowsOverlap(d(1), d(11), d(10), null), true);
  assert.equal(r.windowsOverlap(d(1), null, d(20), d(30)), true);
  assert.equal(r.windowsOverlap(d(5), d(6), d(1), d(5)), false);
});

test('status comes from the clock and a published rule may change only its end', () => {
  const d = (n) => new Date(Date.UTC(2027, 0, n));
  const pub = { state: 'PUBLISHED', effectiveFrom: d(10), effectiveTo: d(20) };
  assert.equal(r.statusOf(pub, d(5)), 'SCHEDULED');
  assert.equal(r.statusOf(pub, d(10)), 'ACTIVE');
  assert.equal(r.statusOf(pub, d(20)), 'EXPIRED');
  assert.equal(r.statusOf({ state: 'DRAFT' }, d(5)), 'DRAFT');
  const stored = {
    productId: id(1),
    variantId: null,
    customerType: 'TRADER',
    pinCodeId: id(2),
    pricingClassId: id(3),
    unitCode: 'KG',
    unitPricePaise: 5,
    quantitySlabs: [],
    effectiveFrom: d(10),
  };
  const next = ok({ ...base(), unitPricePaise: 5, effectiveFrom: d(10).toISOString() }).value;
  assert.equal(r.onlyEndChanged(stored, next), true);
  assert.equal(r.onlyEndChanged(stored, { ...next, unitPricePaise: 6 }), false);
});
