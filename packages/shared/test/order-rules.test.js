import { test } from 'node:test';
import assert from 'node:assert/strict';
import { orderRules as r } from '../src/index.js';

const id = (n) => String(n).padStart(24, '0');
const basket = (over = {}) => ({
  addressId: id(1),
  selectedCustomerType: 'TRADER',
  lines: [{ productId: id(2), quantity: '2', unitCode: 'KG' }],
  ...over,
});

test('a basket needs an address, a type and distinct lines; an empty cart is fine but an empty quote is not', () => {
  assert.equal(r.checkBasket(basket(), { allowEmpty: false }).ok, true);
  assert.equal(r.checkBasket(basket({ lines: [] }), { allowEmpty: true }).ok, true);
  assert.equal(r.checkBasket(basket({ lines: [] }), { allowEmpty: false }).reason, 'LINES_REQUIRED');
  assert.equal(r.checkBasket(basket({ addressId: 'x' }), { allowEmpty: true }).field, 'addressId');
  assert.equal(r.checkBasket(basket({ selectedCustomerType: 'KING' }), { allowEmpty: true }).reason, 'CUSTOMER_TYPE_NOT_VALID');
  const dup = [
    { productId: id(2), quantity: '1', unitCode: 'KG' },
    { productId: id(2), quantity: '2', unitCode: 'KG' },
  ];
  assert.equal(r.checkBasket(basket({ lines: dup }), { allowEmpty: true }).reason, 'DUPLICATE_LINE');
  const variants = [
    { productId: id(2), variantId: id(3), quantity: '1', unitCode: 'KG' },
    { productId: id(2), variantId: id(4), quantity: '1', unitCode: 'KG' },
  ];
  assert.equal(r.checkBasket(basket({ lines: variants }), { allowEmpty: true }).ok, true);
  const many = Array.from({ length: 51 }, (_, i) => ({ productId: id(i + 10), quantity: '1', unitCode: 'KG' }));
  assert.equal(r.checkBasket(basket({ lines: many }), { allowEmpty: true }).reason, 'TOO_MANY_LINES');
  assert.equal(
    r.checkBasket(basket({ lines: [{ productId: id(2), quantity: 2, unitCode: 'KG' }] }), { allowEmpty: true }).reason,
    'QUANTITY_NOT_VALID',
  );
});

test('coupons and a billing address are refused until they are built', () => {
  assert.equal(r.checkBasket(basket({ couponCodes: ['X'] }), { allowEmpty: true }).reason, 'CODE_FORMAT');
  assert.equal(r.checkBasket(basket({ couponCodes: ['SAVE10', 'save10'] }), { allowEmpty: true }).reason, 'DUPLICATE_CODE');
  assert.equal(
    r.checkBasket(basket({ couponCodes: ['AAA', 'BBB', 'CCC', 'DDD', 'EEE', 'FFF'] }), { allowEmpty: true }).reason,
    'TOO_MANY_CODES',
  );
  assert.deepEqual(r.checkBasket(basket({ couponCodes: [' save10 '] }), { allowEmpty: true }).value.couponCodes, ['SAVE10']);
  assert.equal(r.checkBasket(basket({ couponCodes: [] }), { allowEmpty: true }).ok, true);
  assert.equal(r.checkBasket(basket({ billingAddress: {} }), { allowEmpty: true }).reason, 'BILLING_ADDRESS_NOT_SUPPORTED');
});

test('the GST inside an inclusive amount is rounded half up and a zero rate gives zero', () => {
  assert.equal(r.gstIncludedPaise(11800, 1800), 1800);
  assert.equal(r.gstIncludedPaise(10000, 500), 476); // 10000*500/10500 = 476.19
  assert.equal(r.gstIncludedPaise(105, 500), 5);
  assert.equal(r.gstIncludedPaise(100, 0), 0);
  assert.equal(r.gstIncludedPaise(0, 1800), 0);
  assert.throws(() => r.gstIncludedPaise(-1, 500), TypeError);
  assert.throws(() => r.gstIncludedPaise(1.5, 500), TypeError);
});

test('totals add the lines; priced line lists compare without regard to order', () => {
  const a = { productId: id(1), variantId: null, quantityMicro: 1_000_000n, unitPricePaise: 100, lineTotalPaise: 100, gstIncludedPaise: 5 };
  const b = { productId: id(2), variantId: null, quantityMicro: 2_000_000n, unitPricePaise: 50, lineTotalPaise: 100, gstIncludedPaise: 5 };
  assert.deepEqual(r.totalsOf([a, b]), { subtotalPaise: 200, discountPaise: 0, gstIncludedPaise: 10, totalPaise: 200 });
  assert.equal(r.samePricedLines([a, b], [b, a]), true);
  assert.equal(r.samePricedLines([a, b], [a, { ...b, unitPricePaise: 51 }]), false);
  assert.equal(r.samePricedLines([a], [a, b]), false);
});

test('P1-749 a date asked for in advance: only when switched on, within the window, open, and in time for today (D-0326)', () => {
  const at = { today: '2027-01-05', time: '09:00', advance: { enabled: true, maxDaysAhead: 7 }, closedDates: ['2027-01-07'] };
  const reason = (value, over = {}) => r.checkRequestedDate(value, { ...at, ...over }).reason;
  assert.deepEqual(r.checkRequestedDate(null, { ...at, advance: undefined }), { ok: true, value: null });
  assert.equal(reason('2027-01-06', { advance: undefined }), 'ADVANCE_ORDERS_OFF');
  assert.equal(reason('2027-01-06', { advance: { enabled: false, maxDaysAhead: 7 } }), 'ADVANCE_ORDERS_OFF');
  assert.equal(reason('6 January'), 'DATE_NOT_VALID');
  assert.equal(reason('2027-02-30'), 'DATE_NOT_VALID');
  assert.equal(reason('2027-01-04'), 'DATE_IN_PAST');
  assert.equal(reason('2027-01-07'), 'DATE_CLOSED');
  assert.equal(reason('2027-01-13'), 'DATE_TOO_FAR');
  assert.equal(r.checkRequestedDate('2027-01-12', at).ok, true);
  assert.equal(r.checkRequestedDate('2027-01-05', at).ok, true);
  assert.equal(reason('2027-01-05', { sameDayCutoff: '08:59' }), 'DATE_AFTER_CUTOFF');
  assert.equal(r.checkRequestedDate('2027-01-05', { ...at, sameDayCutoff: '09:00' }).ok, true);
  assert.equal(r.checkRequestedDate('2027-01-06', { ...at, sameDayCutoff: '08:00' }).ok, true);
});
