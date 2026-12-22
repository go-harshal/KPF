// An offer aimed at a product category covers every product of that category, with any listed products (PRD 15.1; D-0283).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { couponApply } from '@kpf/shared';
import { checkCouponFields, eligibilityReasons, publishBlockers } from '../src/services/coupon-rules.js';
import { pureSnapshot, snapshotOf } from '../src/services/coupon-pricing-service.js';

const line = (productId, categoryId) => ({ productId, categoryId, lineTotalPaise: 10000, gstRateBps: 0, gstIncludedPaise: 0 });
const coupon = (extra) => ({
  _id: new ObjectId(),
  code: 'CAT10',
  discountType: 'PERCENTAGE',
  discountValue: 1000,
  stackingPolicy: 'STACKABLE',
  ...extra,
});
const apply = (c, lines) => couponApply.applyCoupons(lines, [pureSnapshot(snapshotOf(c))]);

test('the discount covers the ticked category and the listed products, and nothing else', () => {
  const eggs = new ObjectId();
  const listed = new ObjectId();
  const lines = [line('a', String(eggs)), line(String(listed), 'other'), line('c', 'other')];
  const out = apply(coupon({ categoryIds: [eggs], productIds: [listed] }), lines);
  assert.deepEqual(
    out.lines.map((l) => l.discountPaise),
    [1000, 1000, 0],
  );
});

test('a category with nothing in the basket discounts nothing, it does not fall back to the whole basket', () => {
  const out = apply(coupon({ categoryIds: [new ObjectId()] }), [line('a', 'x'), line('b', null)]);
  assert.equal(out.discountPaise, 0);
  assert.equal(out.unused[0].reason, 'NO_ELIGIBLE_LINES');
});

test('with no product and no category every line is covered, as before, and an old order snapshot still works', () => {
  assert.equal(apply(coupon({}), [line('a', 'x'), line('b', null)]).discountPaise, 2000);
  const old = { couponId: 'c', code: 'OLD', discountType: 'PERCENTAGE', discountValue: 1000, productIds: [], stackingPolicy: 'STACKABLE' };
  assert.equal(couponApply.applyCoupons([line('a', 'x')], [pureSnapshot(old)]).discountPaise, 1000);
});

test('a product offer can be published with a category only; bad or repeated category ids are refused', () => {
  const id = String(new ObjectId());
  assert.equal(checkCouponFields({ categoryIds: [id] }).ok, true);
  assert.equal(checkCouponFields({ categoryIds: ['nope'] }).field, 'categoryIds[0]');
  assert.equal(checkCouponFields({ categoryIds: [id, id] }).field, 'categoryIds[1]');
  const blockers = (c) => publishBlockers({ discountType: 'PRODUCT_SPECIFIC', productIds: [], targeting: {}, ...c }, new Date());
  assert.ok(blockers({ categoryIds: [] }).some((b) => b.message === 'PRODUCTS_REQUIRED'));
  assert.ok(!blockers({ categoryIds: [new ObjectId()] }).some((b) => b.message === 'PRODUCTS_REQUIRED'));
});

test('an offer for a district reaches its customers; PIN codes and districts are one area choice (D-0284)', () => {
  const district = new ObjectId();
  const pin = new ObjectId();
  const c = {
    status: 'PUBLISHED',
    discountType: 'PERCENTAGE',
    usageLimit: 5,
    perCustomerLimit: 5,
    targeting: { districtIds: [district], pinCodeIds: [pin] },
  };
  const reasons = (ctx) => eligibilityReasons(c, { assigned: false, ...ctx }, new Date());
  assert.deepEqual(reasons({ districtId: district, pinCodeId: new ObjectId() }), []);
  assert.deepEqual(reasons({ districtId: new ObjectId(), pinCodeId: pin }), []);
  assert.deepEqual(reasons({ districtId: new ObjectId(), pinCodeId: new ObjectId() }), ['PIN_NOT_TARGETED']);
  assert.deepEqual(reasons({ districtId: null, pinCodeId: null }), ['PIN_NOT_TARGETED']);
  assert.deepEqual(reasons({ assigned: true }), []);
});
