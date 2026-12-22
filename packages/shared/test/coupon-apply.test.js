import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCoupons, stackingConflicts, inScope } from '../src/orders/coupon-apply.js';
import { totalsOf } from '../src/orders/order-rules.js';

const line = (productId, total, rate = 500) => ({
  productId,
  lineTotalPaise: total,
  gstRateBps: rate,
  gstIncludedPaise: Math.round((total * rate) / (10000 + rate)),
});
const snap = (o) => ({
  couponId: 'c1',
  code: 'C1',
  discountType: 'PERCENTAGE',
  discountValue: 1000,
  productIds: [],
  maxDiscountPaise: 100000,
  stackingPolicy: 'STACKABLE',
  ...o,
});

test('percentage on all lines, shared exactly, GST on what is left', () => {
  const r = applyCoupons([line('a', 10000), line('b', 5001)], [snap({})]);
  assert.equal(r.discountPaise, 1500); // 10% of 15001 = 1500.1 -> 1500
  assert.equal(r.lines[0].discountPaise + r.lines[1].discountPaise, 1500);
  assert.deepEqual(r.applied, [{ couponId: 'c1', code: 'C1', discountPaise: 1500 }]);
  const t = totalsOf(r.lines);
  assert.equal(t.subtotalPaise, 15001);
  assert.equal(t.totalPaise, 15001 - 1500);
  assert.ok(r.lines[0].gstIncludedPaise < line('a', 10000).gstIncludedPaise);
});

test('half up rounding', () => {
  assert.equal(applyCoupons([line('a', 105)], [snap({ discountValue: 1000 })]).discountPaise, 11); // 10.5 -> 11
  assert.equal(applyCoupons([line('a', 104)], [snap({ discountValue: 1000 })]).discountPaise, 10);
});

test('maximum discount caps the amount', () => {
  const r = applyCoupons([line('a', 100000)], [snap({ maxDiscountPaise: 2500 })]);
  assert.equal(r.discountPaise, 2500);
});

test('fixed amount never exceeds what is left', () => {
  assert.equal(applyCoupons([line('a', 300)], [snap({ discountType: 'FIXED_AMOUNT', discountValue: 5000 })]).discountPaise, 300);
  assert.equal(applyCoupons([line('a', 9000)], [snap({ discountType: 'FIXED_AMOUNT', discountValue: 5000 })]).discountPaise, 5000);
});

test('product scope: only listed products are discounted; none listed means all', () => {
  const lines = [line('a', 10000), line('b', 10000)];
  const r = applyCoupons(lines, [snap({ discountType: 'PRODUCT_SPECIFIC', productIds: ['b'] })]);
  assert.equal(r.lines[0].discountPaise, 0);
  assert.equal(r.lines[1].discountPaise, 1000);
  assert.equal(inScope(snap({ productIds: [] }), lines[0]), true);
  assert.equal(inScope(snap({ productIds: ['b'] }), lines[0]), false);
});

test('a coupon that covers no line is reported and changes nothing', () => {
  const r = applyCoupons([line('a', 10000)], [snap({ productIds: ['zzz'] })]);
  assert.equal(r.discountPaise, 0);
  assert.deepEqual(r.unused, [{ code: 'C1', reason: 'NO_ELIGIBLE_LINES' }]);
});

test('stacking: later coupons work on what is left; the order given matters', () => {
  const a = snap({ couponId: 'a', code: 'A', discountType: 'FIXED_AMOUNT', discountValue: 5000 });
  const b = snap({ couponId: 'b', code: 'B', discountValue: 1000 });
  const ab = applyCoupons([line('x', 10000)], [a, b]);
  assert.equal(ab.discountPaise, 5000 + 500);
  const ba = applyCoupons([line('x', 10000)], [b, a]);
  assert.equal(ba.discountPaise, 1000 + 5000);
});

test('stacked amounts never take more than the line is worth', () => {
  const a = snap({ couponId: 'a', code: 'A', discountType: 'FIXED_AMOUNT', discountValue: 9000 });
  const b = snap({ couponId: 'b', code: 'B', discountType: 'FIXED_AMOUNT', discountValue: 9000 });
  const r = applyCoupons([line('x', 10000)], [a, b]);
  assert.equal(r.discountPaise, 10000);
  assert.equal(totalsOf(r.lines).totalPaise, 0);
});

test('exclusive coupons cannot be combined', () => {
  const a = snap({ code: 'A', stackingPolicy: 'EXCLUSIVE' });
  const b = snap({ code: 'B' });
  assert.deepEqual(stackingConflicts([a]), []);
  assert.deepEqual(stackingConflicts([a, b]), ['A']);
  assert.deepEqual(stackingConflicts([b, snap({ code: 'C' })]), []);
});

test('the shared discount adds up exactly for awkward amounts', () => {
  const lines = [line('a', 3333), line('b', 3333), line('c', 3334)];
  const r = applyCoupons(lines, [snap({ discountType: 'FIXED_AMOUNT', discountValue: 1000 })]);
  assert.equal(
    r.lines.reduce((s, l) => s + l.discountPaise, 0),
    1000,
  );
});

test('an unsupported type is refused loudly', () => {
  assert.throws(() => applyCoupons([line('a', 100)], [snap({ discountType: 'DELIVERY_DISCOUNT' })]), TypeError);
});

// ---- bundle and free item (D-0295) ------------------------------------------------------------------------------------------
const qty = (productId, total, units) => ({ ...line(productId, total), quantityMicro: BigInt(Math.round(units * 1_000_000)) });
const bundle = (o) => snap({ discountType: 'BUNDLE', discountValue: 1000, productIds: ['a', 'b'], ...o });
const freeItem = (o) =>
  snap({ discountType: 'FREE_ITEM', discountValue: 0, productIds: ['b'], requiredProductIds: ['a'], freeQuantity: 2, ...o });

test('a bundle takes its percentage off the listed products only when every one of them is on the basket', () => {
  const r = applyCoupons([qty('a', 10000, 1), qty('b', 5000, 1), qty('c', 7000, 1)], [bundle()]);
  assert.equal(r.discountPaise, 1500);
  assert.equal(r.lines[2].discountPaise, 0, 'a product outside the bundle pays full price');
  const missing = applyCoupons([qty('a', 10000, 9)], [bundle()]);
  assert.equal(missing.discountPaise, 0);
  assert.deepEqual(missing.unused, [{ code: 'C1', reason: 'ITEMS_MISSING' }]);
});

test('a free item takes off the price of at most that many units, only with the required product', () => {
  const r = applyCoupons([qty('a', 10000, 1), qty('b', 5000, 5)], [freeItem()]);
  assert.equal(r.discountPaise, 2000, 'two of five units at 1000 each');
  assert.equal(r.lines[0].discountPaise, 0);
  assert.equal(r.lines[1].discountPaise, 2000);
  assert.equal(applyCoupons([qty('a', 10000, 1), qty('b', 1000, 1)], [freeItem()]).discountPaise, 1000, 'only what is on the basket');
  const alone = applyCoupons([qty('b', 5000, 5)], [freeItem()]);
  assert.deepEqual(alone.unused, [{ code: 'C1', reason: 'ITEMS_MISSING' }]);
  assert.deepEqual(applyCoupons([qty('a', 10000, 1)], [freeItem()]).unused, [{ code: 'C1', reason: 'NO_ELIGIBLE_LINES' }]);
});

test('with two lines of the free product the cheaper units are given first, part quantities round half up, and the cap holds', () => {
  const r = applyCoupons([qty('a', 100, 1), qty('b', 3000, 1), qty('b', 1500, 1.5)], [freeItem()]);
  assert.equal(r.lines[2].discountPaise, 1500, 'the cheaper line first: all 1.5 units');
  assert.equal(r.lines[1].discountPaise, 1500, 'then half a unit of the dearer line');
  const capped = applyCoupons([qty('a', 100, 1), qty('b', 5000, 5)], [freeItem({ maxDiscountPaise: 700 })]);
  assert.equal(capped.discountPaise, 700);
  assert.equal(capped.lines[1].discountPaise, 700);
});
