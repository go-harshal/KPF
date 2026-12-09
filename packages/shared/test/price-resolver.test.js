import { test } from 'node:test';
import assert from 'node:assert/strict';
import { priceResolver as r } from '../src/index.js';

const d = (n) => new Date(Date.UTC(2027, 0, n));
const rule = (over) => ({
  variantId: null,
  pricingClassId: null,
  unitPricePaise: 100,
  quantitySlabs: [],
  effectiveFrom: d(1),
  effectiveTo: null,
  ...over,
});
const q = (t) => r.quantityMicro(t, 3).micro;

test('quantity is exact decimal text within the unit precision', () => {
  assert.equal(r.quantityMicro('2.5', 3).micro, 2_500_000n);
  assert.equal(r.quantityMicro('2.5', 0).reason, 'QUANTITY_PRECISION');
  assert.equal(r.quantityMicro('2.5000', 1).ok, true, 'trailing zeros are not precision');
  for (const bad of ['0', '0.0', '-1', '1e3', '', 'abc', 5, '1.1234567']) assert.equal(r.quantityMicro(bad, 6).ok, false, String(bad));
});

test('a variant rule beats a product rule, and a class rule beats a no-class rule, in that order', () => {
  const rules = [
    rule({ unitPricePaise: 1 }),
    rule({ pricingClassId: 'C', unitPricePaise: 2 }),
    rule({ variantId: 'V', unitPricePaise: 3 }),
    rule({ variantId: 'V', pricingClassId: 'C', unitPricePaise: 4 }),
  ];
  const at = (variantId, classId) => r.resolvePrice({ rules, variantId, classId, qty: q('1'), now: d(5) })?.unitPricePaise;
  assert.equal(at('V', 'C'), 4);
  assert.equal(at('V', null), 3);
  assert.equal(at('V', 'OTHER'), 3, 'a class with no rule falls to the no-class rule of the variant');
  assert.equal(at(null, 'C'), 2);
  assert.equal(at(null, null), 1);
  assert.equal(at('W', 'C'), 2, 'a variant with no rule uses the product rule');
});

test('there is no fallback price: nothing matches, a window not open, or a quantity outside every slab all give null', () => {
  assert.equal(r.resolvePrice({ rules: [], qty: q('1'), now: d(5) }), null);
  assert.equal(r.resolvePrice({ rules: [rule({ effectiveFrom: d(10) })], qty: q('1'), now: d(5) }), null);
  assert.equal(r.resolvePrice({ rules: [rule({ effectiveTo: d(5) })], qty: q('1'), now: d(5) }), null, 'the end is exclusive');
  const slabbed = rule({
    unitPricePaise: null,
    quantitySlabs: [
      { minimumQuantity: '5', maximumQuantity: '10', unitPricePaise: 90 },
      { minimumQuantity: '10', maximumQuantity: null, unitPricePaise: 80 },
    ],
  });
  const at = (t) => r.resolvePrice({ rules: [slabbed], qty: q(t), now: d(5) })?.unitPricePaise ?? null;
  assert.equal(at('4.999'), null);
  assert.equal(at('5'), 90);
  assert.equal(at('9.999'), 90);
  assert.equal(at('10'), 80);
  assert.equal(at('1000'), 80);
});

test('a class rule with no price for the quantity does not fall back to another rule', () => {
  const rules = [
    rule({
      pricingClassId: 'C',
      unitPricePaise: null,
      quantitySlabs: [{ minimumQuantity: '10', maximumQuantity: null, unitPricePaise: 5 }],
    }),
    rule({ unitPricePaise: 99 }),
  ];
  assert.equal(r.resolvePrice({ rules, classId: 'C', qty: q('1'), now: d(5) }), null);
});

test('the line total is whole paise, rounded half up, with no floating point', () => {
  assert.equal(r.lineTotalPaise(15000, q('2')), 30000);
  assert.equal(r.lineTotalPaise(15000, q('0.5')), 7500);
  assert.equal(r.lineTotalPaise(333, q('0.5')), 167, '166.5 rounds up');
  assert.equal(r.lineTotalPaise(1, q('0.499')), 0);
  assert.equal(r.lineTotalPaise(100_000_000, q('999999999999')), null, 'a total beyond safe whole numbers is refused, not rounded');
});
