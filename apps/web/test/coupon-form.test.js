import test from 'node:test';
import assert from 'node:assert/strict';
import { checkCouponForm, couponField, couponServerProblems, couponToForm, couponWithNewEnd, emptyCoupon } from '../lib/coupon-form.js';
import { audienceText, limitsText, statusText, validityText, valueText } from '../lib/coupon-display.js';
import { messages } from '../lib/i18n.js';

const id = (c) => c.repeat(24);
const plain = (over = {}) => ({
  ...emptyCoupon(),
  nameEn: 'Welcome',
  nameHi: 'स्वागत',
  discountType: 'PERCENTAGE',
  ...over,
});
const problemsOf = (form, stored = null) => {
  const r = checkCouponForm(form, stored);
  assert.equal(r.ok, false);
  return r.problems.map((p) => `${p.field}:${p.reason}`);
};

test('a draft may be incomplete: only the name in both languages and the type are needed, and nothing is invented', () => {
  const r = checkCouponForm(plain());
  assert.equal(r.ok, true);
  assert.deepEqual(r.body, {
    name: { en: 'Welcome', hi: 'स्वागत' },
    discountType: 'PERCENTAGE',
    targeting: { customerTypes: [], customerIds: [], pinCodeIds: [], districtIds: [], newUsersOnly: false },
    productIds: [],
    categoryIds: [],
  });
  assert.deepEqual(problemsOf(emptyCoupon()), ['nameEn:NAME_BOTH_LANGUAGES', 'nameHi:NAME_BOTH_LANGUAGES', 'discountType:TYPE_REQUIRED']);
  assert.deepEqual(problemsOf(plain({ nameHi: '  ' })), ['nameHi:NAME_BOTH_LANGUAGES']);
  assert.deepEqual(problemsOf(plain({ discountType: 'DELIVERY_DISCOUNT' })), ['discountType:TYPE_REQUIRED']);
});

test('a percent is sent as basis points and money as paise; nothing is rounded; zero and typing slips are refused', () => {
  assert.equal(checkCouponForm(plain({ value: '10' })).body.discountValue, 1000);
  assert.equal(checkCouponForm(plain({ value: '12.5' })).body.discountValue, 1250);
  assert.equal(checkCouponForm(plain({ value: '100' })).body.discountValue, 10000);
  assert.deepEqual(problemsOf(plain({ value: '100.01' })), ['value:RATE_RANGE']);
  assert.deepEqual(problemsOf(plain({ value: '10.555' })), ['value:PERCENT_FORMAT']);
  assert.deepEqual(problemsOf(plain({ value: '0' })), ['value:VALUE_NOT_VALID']);
  assert.deepEqual(problemsOf(plain({ value: 'ten' })), ['value:PERCENT_FORMAT']);
  const fixed = plain({ discountType: 'FIXED_AMOUNT', value: '50' });
  assert.equal(checkCouponForm(fixed).body.discountValue, 5000);
  assert.equal(checkCouponForm({ ...fixed, value: '50.5' }).body.discountValue, 5050);
  assert.deepEqual(problemsOf({ ...fixed, value: '50.555' }), ['value:RUPEES_FORMAT']);
  assert.deepEqual(problemsOf({ ...fixed, value: '0' }), ['value:VALUE_NOT_VALID']);
  assert.equal(checkCouponForm(plain({ discountType: 'PRODUCT_SPECIFIC', value: '5' })).body.discountValue, 500);
});

test('the code is made upper case and checked; a blank code is left out', () => {
  assert.equal(checkCouponForm(plain({ code: ' welcome-10 ' })).body.code, 'WELCOME-10');
  assert.equal('code' in checkCouponForm(plain()).body, false);
  assert.deepEqual(problemsOf(plain({ code: 'ab' })), ['code:CODE_FORMAT']);
  assert.deepEqual(problemsOf(plain({ code: 'has space' })), ['code:CODE_FORMAT']);
  assert.deepEqual(problemsOf(plain({ code: 'x'.repeat(31) })), ['code:CODE_FORMAT']);
});

test('times are read as India time; the end must be after the start; limits are whole numbers; caps are rupees', () => {
  const r = checkCouponForm(
    plain({
      from: '2026-12-20T09:30',
      until: '2027-01-20T09:30',
      usageLimit: '100',
      perCustomerLimit: '1',
      maxDiscount: '200',
      stackingPolicy: 'EXCLUSIVE',
    }),
  );
  assert.equal(r.ok, true);
  assert.equal(r.body.validFrom, '2026-12-20T09:30:00+05:30');
  assert.equal(r.body.validUntil, '2027-01-20T09:30:00+05:30');
  assert.equal(r.body.usageLimit, 100);
  assert.equal(r.body.perCustomerLimit, 1);
  assert.equal(r.body.maxDiscountPaise, 20000);
  assert.equal(r.body.stackingPolicy, 'EXCLUSIVE');
  assert.deepEqual(problemsOf(plain({ from: '2026-12-20T09:30', until: '2026-12-20T09:30' })), ['until:END_BEFORE_START']);
  assert.deepEqual(problemsOf(plain({ from: 'soon' })), ['from:DATE_NOT_VALID']);
  assert.deepEqual(problemsOf(plain({ usageLimit: '0' })), ['usageLimit:LIMIT_FORMAT']);
  assert.deepEqual(problemsOf(plain({ perCustomerLimit: '1.5' })), ['perCustomerLimit:LIMIT_FORMAT']);
  assert.deepEqual(problemsOf(plain({ usageLimit: '1234567890' })), ['usageLimit:LIMIT_FORMAT']);
  assert.deepEqual(problemsOf(plain({ maxDiscount: '0' })), ['maxDiscount:VALUE_NOT_VALID']);
  assert.deepEqual(problemsOf(plain({ maxDiscount: '1.234' })), ['maxDiscount:RUPEES_FORMAT']);
  assert.deepEqual(problemsOf(plain({ stackingPolicy: 'ALWAYS' })), ['stackingPolicy:STACKING_POLICY_NOT_VALID']);
});

test('the audience and the products go out as lists; a bad id is refused in its own box', () => {
  const r = checkCouponForm(
    plain({
      customerTypes: ['TRADER', 'SHOP_OWNER'],
      pinCodeIds: [id('a')],
      districtIds: [],
      customerIds: [id('b'), id('c')],
      newUsersOnly: true,
      productIds: [id('d')],
      categoryIds: [],
    }),
  );
  assert.deepEqual(r.body.targeting, {
    customerTypes: ['TRADER', 'SHOP_OWNER'],
    customerIds: [id('b'), id('c')],
    pinCodeIds: [id('a')],
    districtIds: [],
    newUsersOnly: true,
  });
  assert.deepEqual(r.body.productIds, [id('d')]);
  assert.deepEqual(problemsOf(plain({ pinCodeIds: ['p1'] })), ['pinCodeIds:ID_NOT_VALID']);
  assert.deepEqual(problemsOf(plain({ customerIds: ['u1'] })), ['customerIds:ID_NOT_VALID']);
  assert.deepEqual(problemsOf(plain({ productIds: ['x'] })), ['productIds:ID_NOT_VALID']);
});

test('a stored coupon round-trips unchanged, and a saved value cannot be emptied by leaving its box blank', () => {
  const stored = {
    id: id('a'),
    name: { en: 'Welcome', hi: 'स्वागत' },
    code: 'WELCOME',
    discountType: 'PERCENTAGE',
    discountValue: 1250,
    targeting: { customerTypes: ['TRADER'], customerIds: [id('b')], pinCodeIds: [id('c')], districtIds: [], newUsersOnly: false },
    validFrom: '2026-12-20T04:00:00.000Z',
    validUntil: '2027-01-20T04:00:00.000Z',
    status: 'DRAFT',
    usageLimit: 100,
    perCustomerLimit: 2,
    maxDiscountPaise: 20050,
    productIds: [id('d')],
    categoryIds: [],
    stackingPolicy: 'STACKABLE',
    redeemedCount: 0,
    version: 3,
  };
  const form = couponToForm(stored);
  assert.equal(form.value, '12.5');
  assert.equal(form.maxDiscount, '200.50');
  assert.equal(form.from, '2026-12-20T09:30');
  const r = checkCouponForm(form, stored);
  assert.equal(r.ok, true);
  assert.deepEqual(r.body, {
    name: stored.name,
    code: 'WELCOME',
    discountType: 'PERCENTAGE',
    discountValue: 1250,
    targeting: stored.targeting,
    productIds: stored.productIds,
    categoryIds: [],
    validFrom: '2026-12-20T09:30:00+05:30',
    validUntil: '2027-01-20T09:30:00+05:30',
    usageLimit: 100,
    perCustomerLimit: 2,
    maxDiscountPaise: 20050,
    stackingPolicy: 'STACKABLE',
  });
  assert.deepEqual(problemsOf({ ...form, usageLimit: '' }, stored), ['usageLimit:CANNOT_CLEAR']);
  assert.deepEqual(problemsOf({ ...form, code: '', until: '' }, stored), ['code:CANNOT_CLEAR', 'until:CANNOT_CLEAR']);
  // a new coupon has nothing stored, so a blank is simply "not set"
  assert.equal(checkCouponForm({ ...form, usageLimit: '' }).ok, true);
});

test('changing the end of a published coupon sends everything else back exactly as it was read', () => {
  const stored = {
    name: { en: 'Welcome', hi: 'स्वागत' },
    code: 'WELCOME',
    discountType: 'FIXED_AMOUNT',
    discountValue: 5000,
    targeting: { customerTypes: ['TRADER'], customerIds: [], pinCodeIds: [], districtIds: [], newUsersOnly: false },
    validFrom: '2026-12-20T04:00:00.000Z',
    validUntil: '2027-01-20T04:00:00.000Z',
    status: 'PUBLISHED',
    usageLimit: 100,
    perCustomerLimit: 1,
    maxDiscountPaise: 5000,
    productIds: [],
    categoryIds: [],
    stackingPolicy: 'EXCLUSIVE',
    redeemedCount: 4,
    version: 5,
    createdByRole: 'SUPER_ADMIN',
  };
  assert.deepEqual(couponWithNewEnd(stored, '2027-02-01T18:00'), {
    name: stored.name,
    discountType: 'FIXED_AMOUNT',
    targeting: stored.targeting,
    productIds: [],
    categoryIds: [],
    validUntil: '2027-02-01T18:00:00+05:30',
    code: 'WELCOME',
    discountValue: 5000,
    validFrom: stored.validFrom,
    usageLimit: 100,
    perCustomerLimit: 1,
    maxDiscountPaise: 5000,
    stackingPolicy: 'EXCLUSIVE',
  });
});

test('the API refusals are mapped onto the boxes', () => {
  assert.equal(couponField('name'), 'nameEn');
  assert.equal(couponField('discountValue'), 'value');
  assert.equal(couponField('targeting.customerIds[2]'), 'customerIds');
  assert.equal(couponField('targeting.pinCodeIds'), 'pinCodeIds');
  assert.equal(couponField('productIds[0]'), 'productIds');
  assert.equal(couponField('maxDiscountPaise'), 'maxDiscount');
  assert.equal(couponField('validUntil'), 'until');
  assert.equal(couponField('minimumQuantity'), 'form');
  assert.equal(couponField('somethingNew'), 'form');
  assert.deepEqual(couponServerProblems([{ path: 'usageLimit', message: 'TOTAL_CAP_REQUIRED' }]), [
    { field: 'usageLimit', reason: 'TOTAL_CAP_REQUIRED' },
  ]);
});

test('an offer is written in words in both languages; every word has a Hindi twin with the same places', () => {
  const t = messages.en;
  const c = {
    discountType: 'PERCENTAGE',
    discountValue: 1250,
    targeting: { customerTypes: ['TRADER', 'RESTAURANT'], pinCodeIds: [id('a')], customerIds: [id('b'), id('c')], newUsersOnly: true },
    validFrom: '2026-12-20T04:00:00.000Z',
    validUntil: '2027-01-20T04:00:00.000Z',
    usageLimit: 100,
    redeemedCount: 3,
    perCustomerLimit: 1,
    maxDiscountPaise: 20000,
    stackingPolicy: 'EXCLUSIVE',
    status: 'PUBLISHED',
  };
  assert.equal(valueText(t, c, 'en'), '12.5% off');
  assert.equal(valueText(t, { discountType: 'FIXED_AMOUNT', discountValue: 5000 }, 'en'), '₹50.00 off');
  assert.equal(valueText(t, { discountType: 'PRODUCT_SPECIFIC', discountValue: 500 }, 'en'), '5% off the listed products');
  assert.equal(valueText(t, { discountType: 'PERCENTAGE' }, 'en'), t.off_value_none);
  assert.equal(audienceText(t, c), 'Trader, Restaurant; PIN codes: 1; Named customers: 2; new customers only');
  assert.equal(audienceText(t, { targeting: {} }), t.off_aud_none);
  assert.match(validityText(t, c, 'en'), /2026.* to .*2027/);
  assert.equal(validityText(t, {}, 'en'), t.off_window_none);
  assert.equal(limitsText(t, c, 'en'), 'Used 3 of 100; 1 per customer; at most ₹200.00 off; Only coupon on the basket');
  assert.equal(statusText(t, c, Date.parse('2026-12-25T00:00:00Z')), 'Live');
  assert.equal(statusText(t, c, Date.parse('2026-12-01T00:00:00Z')), 'Scheduled');
  assert.equal(statusText(t, { status: 'DRAFT' }), 'Draft');
  for (const key of Object.keys(messages.en).filter((k) => k.startsWith('off_') || k.startsWith('offf_') || k.startsWith('offa_')))
    assert.ok(messages.hi[key], key);
  for (const key of Object.keys(messages.en).filter((k) => /^off/.test(k) && /\{\w+\}/.test(messages.en[k])))
    assert.deepEqual(
      [...messages.hi[key].matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(),
      [...messages.en[key].matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort(),
      key,
    );
});

test('a free-item offer sends its required products and free quantity, no value and no category (D-0295)', () => {
  const a = 'a'.repeat(24);
  const b = 'b'.repeat(24);
  const form = {
    ...emptyCoupon(),
    nameEn: 'Free eggs',
    nameHi: 'मुफ़्त अंडे',
    discountType: 'FREE_ITEM',
    value: '10',
    productIds: [a],
    requiredProductIds: [b],
    categoryIds: [a],
    freeQuantity: '6',
  };
  const out = checkCouponForm(form);
  assert.equal(out.ok, true, JSON.stringify(out.problems));
  assert.deepEqual(
    [out.body.requiredProductIds, out.body.freeQuantity, out.body.categoryIds, out.body.discountValue],
    [[b], 6, [], undefined],
  );
  assert.equal(checkCouponForm({ ...form, freeQuantity: '1001' }).ok, false);
  assert.equal(couponToForm({ ...out.body }).freeQuantity, '6');
  const bundle = checkCouponForm({ ...form, discountType: 'BUNDLE', value: '10', productIds: [a, b] });
  assert.equal(bundle.body.discountValue, 1000);
  assert.equal(bundle.body.freeQuantity, undefined);
});
