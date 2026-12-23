import {
  addQuantity,
  addressLines,
  canonicalQuantity,
  cartBody,
  cartFailure,
  checkoutBlock,
  cleanCode,
  couponProblems,
  couponReasonKey,
  fromMicro,
  lineKey,
  linesForSave,
  progressIndex,
  startingAddress,
  startingType,
  statusKey,
  stepQuantity,
  toMicro,
  unappliedCodes,
  withLine,
  withoutLine,
  withQuantity,
} from '../src/cart/rules.js';
import { advanceDays } from '../src/cart/rules.js';
import { messages } from '../src/i18n/strings.js';

const BIRD = { productId: 'p2', variantId: 'v2', quantity: '2', unitCode: 'BIRD' };
const EGGS = { productId: 'p1', quantity: '1', unitCode: 'TRAY' };

test('a typed quantity becomes the text the server accepts: no leading zeros, a point, at most six decimals', () => {
  expect(canonicalQuantity('2')).toBe('2');
  expect(canonicalQuantity(' 007 ')).toBe('7');
  expect(canonicalQuantity('00.5')).toBe('0.5');
  expect(canonicalQuantity('2,5')).toBe('2.5');
  expect(canonicalQuantity('1.500')).toBe('1.500');
  expect(canonicalQuantity('0')).toBeNull();
  expect(canonicalQuantity('0.000000')).toBeNull();
  expect(canonicalQuantity('-1')).toBeNull();
  expect(canonicalQuantity('1.1234567')).toBeNull();
  expect(canonicalQuantity('1e3')).toBeNull();
  expect(canonicalQuantity('')).toBeNull();
  expect(canonicalQuantity(undefined)).toBeNull();
  expect(canonicalQuantity('1234567890')).toBeNull();
});

test('quantities are added and stepped as whole millionths, never as floating point', () => {
  expect(toMicro('2.5')).toBe(2500000);
  expect(fromMicro(2500000)).toBe('2.5');
  expect(fromMicro(3000000)).toBe('3');
  expect(addQuantity('0.1', '0.2')).toBe('0.3');
  expect(addQuantity('2', '2.5')).toBe('4.5');
  expect(addQuantity('999999999', '1')).toBeNull();
  expect(addQuantity('x', '1')).toBeNull();
  expect(stepQuantity('2', 1)).toBe('3');
  expect(stepQuantity('2.5', -1)).toBe('1.5');
  expect(stepQuantity('1', -1)).toBeNull();
  expect(stepQuantity('0.5', -1)).toBeNull();
  expect(stepQuantity('999999999', 1)).toBeNull();
});

test('what is sent to the server is only what the person chose: no names, prices or stock words', () => {
  const lines = [{ ...BIRD, productName: { en: 'x' }, unitPricePaise: 5, lineTotalPaise: 10, availability: 'AVAILABLE', variantName: { en: 'y' } }, EGGS];
  expect(linesForSave(lines)).toEqual([BIRD, EGGS]);
  expect(lineKey(BIRD)).toBe('p2:v2');
  expect(lineKey(EGGS)).toBe('p1:');
});

test('adding a line that is already there adds the quantities; a new one is appended; the fifty-line limit holds', () => {
  expect(withLine([BIRD], { ...BIRD, quantity: '1.5' })).toEqual({ ok: true, lines: [{ ...BIRD, quantity: '3.5' }] });
  expect(withLine([BIRD], EGGS)).toEqual({ ok: true, lines: [BIRD, EGGS] });
  expect(withLine([BIRD], { ...BIRD, variantId: 'v1' }).lines).toHaveLength(2); // another option is another line
  expect(withLine([{ ...BIRD, quantity: '999999999' }], { ...BIRD, quantity: '1' })).toEqual({ ok: false, reason: 'QUANTITY_TOO_LARGE' });
  const fifty = Array.from({ length: 50 }, (_, i) => ({ productId: `q${i}`, quantity: '1', unitCode: 'KG' }));
  expect(withLine(fifty, EGGS)).toEqual({ ok: false, reason: 'TOO_MANY_LINES' });
  expect(withLine(fifty, fifty[3]).ok).toBe(true);
  expect(withQuantity([BIRD, EGGS], 'p1:', '4')).toEqual([BIRD, { ...EGGS, quantity: '4' }]);
  expect(withoutLine([BIRD, EGGS], 'p2:v2')).toEqual([EGGS]);
});

test('the save body carries the address, the type, the lines, the codes and the version the person saw', () => {
  expect(cartBody({ cart: { priceVersion: 4 }, addressId: 'a1', customerType: 'TRADER', lines: [BIRD], couponCodes: ['SAVE5'] })).toEqual({
    addressId: 'a1',
    selectedCustomerType: 'TRADER',
    lines: [BIRD],
    couponCodes: ['SAVE5'],
    expectedVersion: 4,
  });
  const first = cartBody({ cart: null, addressId: 'a1', customerType: 'TRADER', lines: [BIRD] });
  expect(first.couponCodes).toEqual([]);
  expect('expectedVersion' in first).toBe(false);
});

test('checkout is blocked by an empty cart or a line with no price, never by stock', () => {
  expect(checkoutBlock(null)).toBe('empty');
  expect(checkoutBlock({ lines: [] })).toBe('empty');
  expect(checkoutBlock({ lines: [{ ...BIRD, unitPricePaise: 100, lineTotalPaise: 200 }, EGGS] })).toBe('noPrice');
  expect(checkoutBlock({ lines: [{ ...BIRD, unitPricePaise: 100, lineTotalPaise: 200, availability: 'UNAVAILABLE' }] })).toBeNull();
});

test('a cart with lines keeps its type; an empty one starts with the type being shopped, or the only approved one', () => {
  const cart = { lines: [BIRD], selectedCustomerType: 'RESTAURANT' };
  expect(startingType(['TRADER', 'RESTAURANT'], 'TRADER', cart)).toBe('RESTAURANT');
  expect(startingType(['TRADER'], 'TRADER', cart)).toBeNull(); // no longer approved
  expect(startingType(['TRADER', 'RESTAURANT'], 'TRADER', { lines: [] })).toBe('TRADER');
  expect(startingType(['TRADER'], undefined, null)).toBe('TRADER');
  expect(startingType(['TRADER', 'RESTAURANT'], undefined, null)).toBeNull();
  expect(startingType(['TRADER', 'RESTAURANT'], 'CUSTOMER', null)).toBeNull();
  expect(startingType(undefined, 'TRADER', null)).toBeNull();
});

test('a new cart starts at the default address, else the first one in use; an address is shown as two lines', () => {
  expect(startingAddress([{ id: 'a1', isActive: true }, { id: 'a2', isActive: true, isDefault: true }])).toBe('a2');
  expect(startingAddress([{ id: 'a1', isActive: false }, { id: 'a3', isActive: true }])).toBe('a3');
  expect(startingAddress([])).toBeNull();
  expect(startingAddress(undefined)).toBeNull();
  expect(addressLines({ businessName: 'Asha Foods', addressLine1: 'Shop 4', villageCity: 'Dewas', pinCode: '455001' })).toEqual(['Asha Foods, Shop 4', 'Dewas · 455001']);
  expect(addressLines(null)).toEqual([]);
});

test('a refusal becomes one text key; coupon problems are read from the path and the comma-separated reasons', () => {
  expect(cartFailure(0)).toBe('network');
  expect(cartFailure(412, 'VERSION_MISMATCH')).toBe('changed');
  expect(cartFailure(409, 'PRICE_NOT_AVAILABLE')).toBe('noPrice');
  expect(cartFailure(409, 'QUOTE_STALE')).toBe('quoteStale');
  expect(cartFailure(409, 'QUOTE_EXPIRED')).toBe('quoteStale');
  expect(cartFailure(409, 'QUOTE_ALREADY_USED')).toBe('quoteUsed');
  expect(cartFailure(409, 'COUPON_CAP_REACHED')).toBe('couponGone');
  expect(cartFailure(403)).toBe('notAllowed');
  expect(cartFailure(500)).toBe('failed');
  expect(cartFailure(422, 'VALIDATION_ERROR', [{ path: 'lines[0].quantity', message: 'QUANTITY_PRECISION' }])).toBe('precision');
  expect(cartFailure(422, 'VALIDATION_ERROR', [{ path: 'lines[0]', message: 'PRODUCT_NOT_AVAILABLE' }])).toBe('productGone');
  expect(cartFailure(422, 'VALIDATION_ERROR', [{ path: 'addressId', message: 'ADDRESS_NOT_FOUND' }])).toBe('address');
  expect(cartFailure(422, 'VALIDATION_ERROR', [{ path: 'acceptedTermsVersion', message: 'TERMS_VERSION_NOT_VALID' }])).toBe('terms');
  const coupon = [{ path: 'couponCodes[1]', message: 'EXPIRED,PER_CUSTOMER_CAP_REACHED' }];
  expect(cartFailure(422, 'VALIDATION_ERROR', coupon)).toBe('coupon');
  expect(couponProblems(coupon)).toEqual([{ index: 1, reasons: ['EXPIRED', 'PER_CUSTOMER_CAP_REACHED'] }]);
  expect(couponProblems([{ path: 'codes[0]', message: 'COUPON_NOT_FOUND' }])).toEqual([{ index: 0, reasons: ['COUPON_NOT_FOUND'] }]);
  expect(couponProblems([{ path: 'lines[0]', message: 'X' }])).toEqual([]);
  expect(cartFailure(422, 'VALIDATION_ERROR', [])).toBe('invalid');
});

test('every coupon reason, and every refusal key, has a text in English and Hindi', () => {
  const reasons = [
    'COUPON_NOT_FOUND', 'COUPON_NOT_AVAILABLE', 'NOT_STARTED', 'EXPIRED', 'TOTAL_CAP_REACHED', 'PER_CUSTOMER_CAP_REACHED',
    'CUSTOMER_TYPE_NOT_TARGETED', 'CUSTOMER_NOT_TARGETED', 'PIN_NOT_TARGETED', 'NEW_CUSTOMERS_ONLY', 'STACKING_CONFLICT',
    'NO_ELIGIBLE_LINES', 'NOTHING_TO_DISCOUNT', 'TYPE_NOT_SUPPORTED_YET', 'CODE_FORMAT', 'DUPLICATE_CODE', 'TOO_MANY_CODES',
  ];
  for (const r of reasons) {
    expect(couponReasonKey(r)).toBe(`cpn_${r}`);
    expect(messages.en[`cpn_${r}`]).toBeTruthy();
    expect(messages.hi[`cpn_${r}`]).toBeTruthy();
  }
  expect(couponReasonKey('SOMETHING_NEW')).toBe('cpn_UNKNOWN');
  expect(messages.en.cpn_UNKNOWN).toBeTruthy();
  const keys = ['network', 'changed', 'noPrice', 'quoteStale', 'quoteUsed', 'couponGone', 'notAllowed', 'gone', 'failed', 'precision', 'quantity', 'tooLarge', 'productGone', 'optionGone', 'tooMany', 'address', 'typeNotAllowed', 'terms', 'invalid', 'coupon'];
  for (const k of keys) {
    expect(messages.en[`cart_err_${k}`]).toBeTruthy();
    expect(messages.hi[`cart_err_${k}`]).toBeTruthy();
  }
});

test('a coupon code is cleaned the way the server cleans it, and a code the answer does not list is reported as not applied', () => {
  expect(cleanCode(' save5 ')).toBe('SAVE5');
  expect(cleanCode('ab')).toBeNull();
  expect(cleanCode('has space')).toBeNull();
  expect(cleanCode('x'.repeat(31))).toBeNull();
  expect(unappliedCodes(['SAVE5', 'NEW10'], { couponCodes: ['SAVE5'] })).toEqual(['NEW10']);
  expect(unappliedCodes(['SAVE5'], { couponCodes: ['SAVE5'] })).toEqual([]);
  expect(unappliedCodes(undefined, { couponCodes: [] })).toEqual([]);
});

test('order statuses: how far along, and one text per status the customer can see', () => {
  expect(progressIndex('PLACED')).toBe(0);
  expect(progressIndex('PENDING_APPROVAL')).toBe(0);
  expect(progressIndex('PROCESSING')).toBe(3);
  expect(progressIndex('COMPLETED')).toBe(6);
  expect(progressIndex('REJECTED')).toBe(-1);
  expect(progressIndex('ON_HOLD')).toBe(-1);
  expect(statusKey('STOCK_EXCEPTION')).toBe('ost_ON_HOLD');
  expect(statusKey('SOMETHING_NEW')).toBe('ost_UNKNOWN');
  for (const s of ['PLACED', 'PENDING_APPROVAL', 'CONFIRMED', 'PAYMENT_PENDING', 'PROCESSING', 'READY_FOR_PICKUP', 'COLLECTED', 'COMPLETED', 'ON_HOLD', 'STOCK_EXCEPTION', 'REJECTED', 'CANCELLED', 'SOMETHING_NEW']) {
    expect(messages.en[statusKey(s)]).toBeTruthy();
    expect(messages.hi[statusKey(s)]).toBeTruthy();
  }
});

test('P1-748 the days a customer may ask for: India today to the end of the window, without closed days or a late today', () => {
  const pickup = { advance: { maxDaysAhead: 3 }, closedOn: ['2027-01-07'], sameDayCutoff: '14:00' };
  const at = iso => Date.parse(iso);
  // 08:00 in India on 5 January
  expect(advanceDays(pickup, at('2027-01-05T02:30:00Z'))).toEqual(['2027-01-05', '2027-01-06', '2027-01-08']);
  // 14:01 in India: today is gone
  expect(advanceDays(pickup, at('2027-01-05T08:31:00Z'))).toEqual(['2027-01-06', '2027-01-08']);
  // late at night in London is already tomorrow in India
  expect(advanceDays({ advance: { maxDaysAhead: 1 } }, at('2027-01-31T20:00:00Z'))).toEqual(['2027-02-01', '2027-02-02']);
  expect(advanceDays({ hours: {} }, at('2027-01-05T02:30:00Z'))).toEqual([]);
});

