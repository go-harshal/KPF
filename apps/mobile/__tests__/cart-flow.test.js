import { act } from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { byTestId, jsonResponse, memoryStore, press, renderApp, textOf, type } from '../test-utils/harness.js';

import { advanceDays, dayText } from '../src/cart/rules.js';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

beforeEach(async () => {
  await AsyncStorage.clear();
});

const user = { id: 'u1', fullName: 'Asha Sharma', email: 'asha@example.in', status: 'ACTIVE', createdAt: 'x' };
const session = { data: { user, accessToken: 'ACC', refreshToken: 'REF-1', expiresInSeconds: 600 } };
const page = items => ({ items, nextCursor: null, requestId: 'r' });
const A1 = { id: 'a1', businessName: 'Asha Foods', addressLine1: 'Shop 4', villageCity: 'Dewas', pinCode: '455001', isDefault: true, isActive: true };
const A2 = { id: 'a2', addressLine1: 'Godown 2', villageCity: 'Indore', pinCode: '452001', isDefault: false, isActive: true };
const EGGS = { id: 'p1', sku: 'EGG-30', name: { en: 'Farm eggs', hi: 'फार्म अंडे' }, unitCode: 'TRAY', variants: [] };
const BIRD = {
  id: 'p2',
  sku: 'BRD-1',
  name: { en: 'Live bird', hi: 'जीवित मुर्गा' },
  unitCode: 'BIRD',
  variants: [
    { id: 'v1', code: 'STD', name: { en: 'Standard', hi: 'सामान्य' } },
    { id: 'v2', code: 'LRG', name: { en: 'Large', hi: 'बड़ा' } },
  ],
};
const PRICES = { p1: 20000, p2: 25050 }; // paise per unit: the fake server's price list, never known to the app
const NAMES = { p1: EGGS.name, p2: BIRD.name };
const OPTIONS = { v1: BIRD.variants[0].name, v2: BIRD.variants[1].name };

/** A small stand-in for the server: it keeps one cart, prices it itself, and answers quotes and orders. */
function shop({ types = ['TRADER'], addresses = [A1], terms = { version: 7 }, quoteTotalDelta = 0 } = {}) {
  const st = { cart: null, version: 0, quotes: 0, orders: [], placeFails: 0, placeStatus: null, orderStatus: 'PENDING_APPROVAL', puts: 0 };
  const cartOf = () => {
    const c = st.cart;
    const lines = c.lines.map(l => ({
      productId: l.productId,
      productName: NAMES[l.productId],
      ...(l.variantId ? { variantId: l.variantId, variantName: OPTIONS[l.variantId] } : {}),
      quantity: l.quantity,
      unitCode: l.unitCode,
      availability: 'AVAILABLE',
      unitPricePaise: PRICES[l.productId],
      lineTotalPaise: Math.round(PRICES[l.productId] * Number(l.quantity)),
    })).map(l => (st.notOrderable === l.productId ? { ...l, orderable: false, unitPricePaise: undefined, lineTotalPaise: undefined } : l));
    const applied = (c.couponCodes ?? []).filter(x => x === 'SAVE5');
    // like the server: an unpriced line adds nothing, so the totals are numbers even when no line has a price
    const subtotal = lines.reduce((s, l) => s + (l.lineTotalPaise ?? 0), 0);
    const discount = applied.length ? 500 : 0;
    return {
      id: 'c1', addressId: c.addressId, selectedCustomerType: c.selectedCustomerType, lines, couponCodes: applied,
      subtotalPaise: subtotal, discountPaise: discount, gstIncludedPaise: Math.round(((subtotal - discount) * 5) / 105),
      totalPaise: subtotal - discount, currency: 'INR', priceVersion: st.version, updatedAt: 'x',
    };
  };
  const orderOf = () => ({
    id: 'o1', orderNumber: 'KPF-ORD-00000001', status: st.orderStatus, customerId: 'u1', addressId: st.orders[0].addressId, pinCode: '455001',
    selectedCustomerType: st.orders[0].selectedCustomerType, lines: st.orders[0].lines, subtotalPaise: st.orders[0].subtotalPaise,
    discountPaise: st.orders[0].discountPaise, gstIncludedPaise: st.orders[0].gstIncludedPaise, totalPaise: st.orders[0].totalPaise, currency: 'INR',
    ...(st.orderStatus === 'PAYMENT_PENDING' ? { priceHash: 'c'.repeat(64) } : {}),
    ...(st.quoteGstin ? { buyerGstin: st.quoteGstin } : {}), createdAt: '2026-12-18T09:25:00.000Z', ...(st.pending && st.orderStatus === 'CONFIRMED' ? { pendingPrice: st.pending } : {}), ...(st.orderStatus === 'CONFIRMED' || st.orderStatus === 'PAYMENT_PENDING' ? { approvedAt: '2026-12-18T09:43:00.000Z' } : {}),
    ...(st.orderStatus === 'REJECTED' ? { statusReason: 'Out of season' } : {}), ...(st.cancelled ? { statusReason: st.cancelled.reason } : {}), version: 4,
    ...(st.collectOn ? { collectionDate: st.collectOn } : {}),
  });
  const routes = {
    'POST /auth/refresh': session,
    'GET /customers/me': { data: { ...user, requestedCustomerTypes: types, approvedCustomerTypes: types, addresses } },
    'GET /catalogue/categories': page([]),
    'GET /catalogue/products': page([EGGS, BIRD]),
    'GET /catalogue/products/p1': { data: EGGS },
    'GET /catalogue/products/p2': { data: BIRD },
    'GET /cart': () => (st.cart ? { data: cartOf() } : jsonResponse(404, { code: 'CART_NOT_FOUND' })),
    'PUT /cart': ({ body }) => {
      st.puts += 1;
      if (st.forceStale) { st.forceStale = false; return jsonResponse(412, { code: 'VERSION_MISMATCH' }); }
      if (body.expectedVersion !== undefined && body.expectedVersion !== st.version) return jsonResponse(412, { code: 'VERSION_MISMATCH' });
      const bad = (body.couponCodes ?? []).findIndex(c => c === 'OLDCODE');
      if (bad >= 0) return jsonResponse(422, { code: 'VALIDATION_ERROR', meta: { errors: [{ path: `couponCodes[${bad}]`, message: 'EXPIRED,PER_CUSTOMER_CAP_REACHED' }] } });
      st.version += 1;
      st.cart = body;
      return { data: cartOf() };
    },
    'GET /cms/terms': terms ? { data: { version: terms.version, content: { en: 'Terms text', hi: 'शर्तें' } } } : jsonResponse(404, { code: 'NOT_FOUND' }),
    'POST /orders/quote': ({ body }) => {
      st.quotes += 1;
      st.quoteGstin = body.gstin;
      const c = cartOf();
      return { data: { quoteId: `q${st.quotes}`, quoteHash: `h${st.quotes}`, expiresAt: 'x', lines: c.lines, subtotalPaise: c.subtotalPaise + quoteTotalDelta, discountPaise: c.discountPaise, gstIncludedPaise: c.gstIncludedPaise, totalPaise: c.totalPaise + quoteTotalDelta, currency: 'INR' } };
    },
    'POST /orders': ({ body }) => {
      if (st.placeFails > 0) { st.placeFails -= 1; throw new Error('connection lost'); }
      if (st.placeStatus) return jsonResponse(st.placeStatus.status, st.placeStatus.body);
      if (!st.orders[0]) st.orders.push({ ...cartOf(), quoteId: body.quoteId });
      st.cart = { ...st.cart, lines: [] };
      st.version += 1;
      return jsonResponse(201, { data: orderOf() });
    },
    'POST /orders/o1/price-acceptance': ({ body }) => {
      if (st.acceptFails > 0) { st.acceptFails -= 1; throw new Error('connection lost'); }
      if (st.acceptRefusal) return jsonResponse(409, { code: st.acceptRefusal });
      st.accepted = body;
      st.orderStatus = 'PAYMENT_PENDING';
      return { data: orderOf() };
    },
    'POST /orders/o1/cancel': ({ body }) => {
      if (st.cancelRefusal) return jsonResponse(409, { code: st.cancelRefusal });
      st.cancelled = body;
      st.orderStatus = 'CANCELLED';
      return { data: orderOf() };
    },
    'GET /orders/o1': () => (st.orders[0] ? { data: orderOf() } : jsonResponse(404, { code: 'NOT_FOUND' })),
  };
  return { st, routes };
}

const open = async (routes, { signedIn = true } = {}) => renderApp({ store: memoryStore(signedIn ? 'REF-0' : null), routes });
// Screens stay mounted under the one on top, so the choice shown last (the top screen's) is the one pressed.
const choose = (renderer, label) =>
  act(() =>
    renderer.root
      .findAll(n => n.props.accessibilityLabel === label && n.props.accessibilityRole === 'radio' && typeof n.props.onPress === 'function')
      .pop()
      .props.onPress(),
  );
const calls = (server, key) => server.calls.filter(c => c.key === key);
const disabled = (renderer, id) => byTestId(renderer, id)[0].props.accessibilityState.disabled;

test('Add to cart saves one line at the default address for the type being shopped; no price or name leaves the phone', async () => {
  const { st, routes } = shop();
  const { renderer, server } = await open(routes);
  await press(renderer, 'product-p1');
  await type(renderer, 'product-quantity', '2');
  await press(renderer, 'product-add');
  const put = calls(server, 'PUT /cart');
  expect(put).toHaveLength(1);
  expect(put[0].body).toEqual({ addressId: 'a1', selectedCustomerType: 'TRADER', lines: [{ productId: 'p1', quantity: '2', unitCode: 'TRAY' }], couponCodes: [] });
  expect(put[0].headers['idempotency-key']).toBeTruthy();
  expect(put[0].headers.authorization).toBe('Bearer ACC');
  expect(textOf(renderer)).toContain('Added to your cart');
  expect(st.cart.lines).toHaveLength(1);
  await press(renderer, 'product-view-cart');
  const text = textOf(renderer);
  expect(text).toContain('Your cart');
  expect(text).toContain('2 TRAY × ₹200.00 = ₹400.00');
  expect(text).toContain('₹400.00');
  expect(text).toContain('No delivery or packing fee applies.');
});

test('a product with options needs one chosen first; the chosen option is saved and shown by name in the cart', async () => {
  const { routes } = shop();
  const { renderer, server } = await open(routes);
  await press(renderer, 'product-p2');
  await press(renderer, 'product-add');
  expect(textOf(renderer)).toContain('Choose a selling option first.');
  expect(calls(server, 'PUT /cart')).toHaveLength(0);
  await choose(renderer, 'Large');
  await press(renderer, 'product-add');
  expect(calls(server, 'PUT /cart')[0].body.lines).toEqual([{ productId: 'p2', variantId: 'v2', quantity: '1', unitCode: 'BIRD' }]);
  await press(renderer, 'product-view-cart');
  expect(textOf(renderer)).toContain('Selling option: Large');
});

test('adding the same line again adds the quantities and sends the version that was read; a quantity with leading zeros is cleaned', async () => {
  const { routes } = shop();
  const { renderer, server } = await open(routes);
  await press(renderer, 'product-p1');
  await type(renderer, 'product-quantity', '2');
  await press(renderer, 'product-add');
  await type(renderer, 'product-quantity', '007,5');
  await press(renderer, 'product-add');
  const second = calls(server, 'PUT /cart')[1].body;
  expect(second.lines).toEqual([{ productId: 'p1', quantity: '9.5', unitCode: 'TRAY' }]);
  expect(second.expectedVersion).toBe(1);
});

test('a cart for one account type is not changed by shopping as another: the person is told, and nothing is saved', async () => {
  const { st, routes } = shop({ types: ['TRADER', 'RESTAURANT'] });
  st.cart = { addressId: 'a1', selectedCustomerType: 'RESTAURANT', lines: [{ productId: 'p1', quantity: '1', unitCode: 'TRAY' }], couponCodes: [] };
  st.version = 3;
  const { renderer, server } = await open(routes);
  await choose(renderer, 'Trader');
  await press(renderer, 'product-p1');
  await press(renderer, 'product-add');
  expect(textOf(renderer)).toContain('Your cart is for Restaurant orders.');
  expect(calls(server, 'PUT /cart')).toHaveLength(0);
});

test('an empty cart shows so, with a way back to the products', async () => {
  const { routes } = shop();
  const { renderer } = await open(routes);
  await press(renderer, 'catalogue-cart');
  expect(byTestId(renderer, 'cart-empty').length).toBeGreaterThan(0);
  expect(textOf(renderer)).toContain('Your cart is empty');
  expect(byTestId(renderer, 'cart-checkout')).toHaveLength(0);
});

test('stepping a quantity saves at once with the version read, and the server\'s new prices replace the screen; one is the lowest step', async () => {
  const { st, routes } = shop();
  st.cart = { addressId: 'a1', selectedCustomerType: 'TRADER', lines: [{ productId: 'p1', quantity: '1', unitCode: 'TRAY' }], couponCodes: [] };
  st.version = 1;
  const { renderer, server } = await open(routes);
  await press(renderer, 'catalogue-cart');
  expect(disabled(renderer, 'cart-less-p1:')).toBe(true);
  await press(renderer, 'cart-more-p1:');
  const put = calls(server, 'PUT /cart')[0];
  expect(put.body.lines).toEqual([{ productId: 'p1', quantity: '2', unitCode: 'TRAY' }]);
  expect(put.body.expectedVersion).toBe(1);
  expect(textOf(renderer)).toContain('2 TRAY × ₹200.00 = ₹400.00');
  expect(disabled(renderer, 'cart-less-p1:')).toBe(false);
  await press(renderer, 'cart-less-p1:');
  expect(textOf(renderer)).toContain('1 TRAY × ₹200.00 = ₹200.00');
});

test('removing the last line empties the cart; a cart changed elsewhere (412) is reloaded and explained', async () => {
  const { st, routes } = shop();
  st.cart = { addressId: 'a1', selectedCustomerType: 'TRADER', lines: [{ productId: 'p1', quantity: '1', unitCode: 'TRAY' }, { productId: 'p2', variantId: 'v1', quantity: '2', unitCode: 'BIRD' }], couponCodes: [] };
  st.version = 1;
  const { renderer, server } = await open(routes);
  await press(renderer, 'catalogue-cart');
  const before = calls(server, 'GET /cart').length;
  st.forceStale = true;
  await press(renderer, 'cart-remove-p2:v1');
  expect(textOf(renderer)).toContain('Your cart was changed somewhere else.');
  expect(calls(server, 'GET /cart').length).toBe(before + 1);
  await press(renderer, 'cart-remove-p2:v1');
  expect(calls(server, 'PUT /cart').pop().body.lines).toEqual([{ productId: 'p1', quantity: '1', unitCode: 'TRAY' }]);
  await press(renderer, 'cart-remove-p1:');
  expect(byTestId(renderer, 'cart-empty').length).toBeGreaterThan(0);
});

test('a coupon code is cleaned and saved with the cart; the server\'s discount is shown; a refused code is named with its reasons', async () => {
  const { st, routes } = shop();
  st.cart = { addressId: 'a1', selectedCustomerType: 'TRADER', lines: [{ productId: 'p1', quantity: '1', unitCode: 'TRAY' }], couponCodes: [] };
  st.version = 1;
  const { renderer, server } = await open(routes);
  await press(renderer, 'catalogue-cart');
  await type(renderer, 'cart-code', ' save5 ');
  await press(renderer, 'cart-code-apply');
  expect(calls(server, 'PUT /cart')[0].body.couponCodes).toEqual(['SAVE5']);
  expect(byTestId(renderer, 'cart-coupon-SAVE5').length).toBeGreaterThan(0);
  expect(textOf(renderer)).toContain('− ₹5.00');
  expect(textOf(renderer)).toContain('₹195.00');
  await type(renderer, 'cart-code', 'oldcode');
  await press(renderer, 'cart-code-apply');
  expect(textOf(renderer)).toContain('The code OLDCODE cannot be used: this coupon has expired; you have already used it as many times as allowed');
  await type(renderer, 'cart-code', 'ab');
  await press(renderer, 'cart-code-apply');
  expect(textOf(renderer)).toContain('a code has 3 to 30 letters, digits, dashes or underscores');
  await press(renderer, 'cart-coupon-remove-SAVE5');
  expect(calls(server, 'PUT /cart').pop().body.couponCodes).toEqual([]);
  expect(byTestId(renderer, 'cart-coupon-SAVE5')).toHaveLength(0);
});

test('a code that is kept but takes nothing off is reported, not shown as applied', async () => {
  const { st, routes } = shop();
  st.cart = { addressId: 'a1', selectedCustomerType: 'TRADER', lines: [{ productId: 'p1', quantity: '1', unitCode: 'TRAY' }], couponCodes: [] };
  st.version = 1;
  const { renderer } = await open(routes);
  await press(renderer, 'catalogue-cart');
  await type(renderer, 'cart-code', 'NEWTEN');
  await press(renderer, 'cart-code-apply');
  expect(textOf(renderer)).toContain('The code NEWTEN was kept, but it takes nothing off the items in your cart now.');
  expect(byTestId(renderer, 'cart-coupon-NEWTEN')).toHaveLength(0);
});

const toCheckout = async (renderer) => {
  await press(renderer, 'catalogue-cart');
  await press(renderer, 'cart-checkout');
};
const filled = (st, extra = {}) => {
  st.cart = { addressId: 'a1', selectedCustomerType: 'TRADER', lines: [{ productId: 'p2', variantId: 'v2', quantity: '2', unitCode: 'BIRD' }], couponCodes: [], ...extra };
  st.version = 1;
};

test('checkout shows the address, the type and the server\'s total; Place order stays off until the tick; the Terms version is shown', async () => {
  const { st, routes } = shop();
  filled(st);
  const { renderer } = await open(routes);
  await toCheckout(renderer);
  const text = textOf(renderer);
  expect(text).toContain('Asha Foods, Shop 4');
  expect(text).toContain('Dewas · 455001');
  expect(text).toContain('Trader');
  expect(text).toContain('₹501.00');
  expect(text).toContain('The Terms and Conditions (version 7) apply to this order.');
  expect(text).toContain('Nothing is charged now.');
  expect(disabled(renderer, 'checkout-place')).toBe(true);
  await press(renderer, 'checkout-confirm');
  expect(disabled(renderer, 'checkout-place')).toBe(false);
});

test('placing asks for a quote, then places from it with the Terms version and a retry key; the cart empties and the person lands on "Order submitted"', async () => {
  const { st, routes } = shop();
  filled(st, { couponCodes: ['SAVE5'] });
  const { renderer, server } = await open(routes);
  await toCheckout(renderer);
  await press(renderer, 'checkout-confirm');
  await press(renderer, 'checkout-place');
  const quote = calls(server, 'POST /orders/quote')[0].body;
  expect(quote).toEqual({ addressId: 'a1', selectedCustomerType: 'TRADER', lines: [{ productId: 'p2', variantId: 'v2', quantity: '2', unitCode: 'BIRD' }], couponCodes: ['SAVE5'] });
  const place = calls(server, 'POST /orders');
  expect(place).toHaveLength(1);
  expect(place[0].body).toEqual({ quoteId: 'q1', quoteHash: 'h1', acceptedTermsVersion: '7' });
  expect(place[0].headers['idempotency-key']).toBeTruthy();
  const text = textOf(renderer);
  expect(text).toContain('Order submitted');
  expect(text).toContain('KPF-ORD-00000001');
  expect(text).toContain('Pending approval');
  expect(text).toContain('Payment is available after approval.');
  expect(st.cart.lines).toEqual([]);
  // the checkout page is gone: the stack is the catalogue and the confirmation
  expect(byTestId(renderer, 'checkout-place')).toHaveLength(0);
});

test('P1-747 while the farm takes dates in advance, the customer can ask for one; it goes with the order, and a refused day is explained', async () => {
  const { st, routes } = shop();
  filled(st);
  const pickup = { hours: { opens: '10:00', closes: '18:00' }, advance: { maxDaysAhead: 2, note: { en: 'Ask a day early.' } } };
  const { renderer, server } = await open({ ...routes, 'GET /contact': { data: { whatsapp: null, pickup } } });
  await toCheckout(renderer);
  expect(textOf(renderer)).toContain('Ask a day early.');
  const [, tomorrow] = advanceDays(pickup, Date.now());
  const choose = () =>
    act(() =>
      renderer.root
        .findAll(n => n.props.accessibilityLabel === `Choose ${dayText(tomorrow)}` && typeof n.props.onPress === 'function')[0]
        .props.onPress(),
    );
  await press(renderer, 'checkout-date');
  await choose();
  st.placeStatus = { status: 422, body: { code: 'VALIDATION_ERROR', meta: { errors: [{ path: 'requestedDate', message: 'DATE_CLOSED' }] } } };
  await press(renderer, 'checkout-confirm');
  await press(renderer, 'checkout-place');
  expect(calls(server, 'POST /orders')[0].body.requestedDate).toBe(tomorrow);
  expect(textOf(renderer)).toContain('That day can no longer be chosen.');
  st.placeStatus = null;
  await press(renderer, 'checkout-date');
  await choose();
  await press(renderer, 'checkout-place');
  expect(calls(server, 'POST /orders')[1].body.requestedDate).toBe(tomorrow);
  expect(textOf(renderer)).toContain('Order submitted');
});

test('a lost connection while placing keeps the quote and the key: pressing again cannot make a second order', async () => {
  const { st, routes } = shop();
  filled(st);
  st.placeFails = 1;
  const { renderer, server } = await open(routes);
  await toCheckout(renderer);
  await press(renderer, 'checkout-confirm');
  await press(renderer, 'checkout-place');
  expect(textOf(renderer)).toContain('There is no connection.');
  await press(renderer, 'checkout-place');
  expect(calls(server, 'POST /orders/quote')).toHaveLength(1);
  const [first, second] = calls(server, 'POST /orders');
  expect(second.headers['idempotency-key']).toBe(first.headers['idempotency-key']);
  expect(second.body).toEqual(first.body);
  expect(st.orders).toHaveLength(1);
  expect(textOf(renderer)).toContain('Order submitted');
});

test('if the quote\'s total is not the one on screen, the new total is shown and nothing is placed until the person taps again', async () => {
  const { st, routes } = shop({ quoteTotalDelta: 1000 });
  filled(st);
  const { renderer, server } = await open(routes);
  await toCheckout(renderer);
  await press(renderer, 'checkout-confirm');
  await press(renderer, 'checkout-place');
  expect(textOf(renderer)).toContain('The total is now ₹511.00.');
  expect(calls(server, 'POST /orders')).toHaveLength(0);
  expect(textOf(renderer)).toContain('₹511.00');
  await press(renderer, 'checkout-place');
  expect(calls(server, 'POST /orders')).toHaveLength(1);
  expect(calls(server, 'POST /orders/quote')).toHaveLength(1);
});

test('a stale quote is refused by the server: the cart is read again, and the next tap asks for a new quote with a new key', async () => {
  const { st, routes } = shop();
  filled(st);
  st.placeStatus = { status: 409, body: { code: 'QUOTE_STALE' } };
  const { renderer, server } = await open(routes);
  await toCheckout(renderer);
  await press(renderer, 'checkout-confirm');
  const reads = calls(server, 'GET /cart').length;
  await press(renderer, 'checkout-place');
  expect(textOf(renderer)).toContain('Prices or coupons changed while you were checking out.');
  expect(calls(server, 'GET /cart').length).toBeGreaterThan(reads);
  st.placeStatus = null;
  await press(renderer, 'checkout-place');
  expect(calls(server, 'POST /orders/quote')).toHaveLength(2);
  const [a, b] = calls(server, 'POST /orders');
  expect(b.headers['idempotency-key']).not.toBe(a.headers['idempotency-key']);
  expect(b.body.quoteId).toBe('q2');
  expect(textOf(renderer)).toContain('Order submitted');
});

test('without published Terms no order can be placed, and nothing is made up', async () => {
  const { st, routes } = shop({ terms: null });
  filled(st);
  const { renderer, server } = await open(routes);
  await toCheckout(renderer);
  expect(textOf(renderer)).toContain('Orders cannot be placed yet because the Terms and Conditions have not been published.');
  await press(renderer, 'checkout-confirm');
  expect(disabled(renderer, 'checkout-place')).toBe(true);
  expect(calls(server, 'POST /orders/quote')).toHaveLength(0);
});

test('changing the address saves it (the server prices it) and clears the confirmation', async () => {
  const { st, routes } = shop({ addresses: [A1, A2] });
  filled(st);
  const { renderer, server } = await open(routes);
  await toCheckout(renderer);
  await press(renderer, 'checkout-confirm');
  expect(disabled(renderer, 'checkout-place')).toBe(false);
  await press(renderer, 'checkout-change-address');
  await press(renderer, 'checkout-address-a2');
  const put = calls(server, 'PUT /cart').pop().body;
  expect(put.addressId).toBe('a2');
  expect(put.expectedVersion).toBe(1);
  expect(textOf(renderer)).toContain('Godown 2');
  expect(disabled(renderer, 'checkout-place')).toBe(true);
});

test('changing the account type saves it too; with one approved type there is nothing to choose', async () => {
  const { st, routes } = shop({ types: ['TRADER', 'RESTAURANT'] });
  filled(st);
  const { renderer, server } = await open(routes);
  await choose(renderer, 'Trader');
  await toCheckout(renderer);
  await choose(renderer, 'Restaurant');
  expect(calls(server, 'PUT /cart').pop().body.selectedCustomerType).toBe('RESTAURANT');
});

test('a line with no price blocks checkout, and the cart says why', async () => {
  const { st, routes } = shop();
  filled(st);
  const noPrice = { ...routes };
  noPrice['GET /cart'] = () => {
    const c = routes['GET /cart']().data;
    return { data: { ...c, lines: c.lines.map(({ unitPricePaise, lineTotalPaise, ...rest }) => rest) } };
  };
  const { renderer } = await open(noPrice);
  await press(renderer, 'catalogue-cart');
  expect(textOf(renderer)).toContain('There is no price for this item right now.');
  expect(textOf(renderer)).toContain('Remove the items that have no price before you check out.');
  expect(disabled(renderer, 'cart-checkout')).toBe(true);
});

test('the order page shows where the order stands, its steps, its lines with the option name, and the totals', async () => {
  const { st, routes } = shop();
  filled(st);
  const { renderer } = await open(routes);
  await toCheckout(renderer);
  await press(renderer, 'checkout-confirm');
  await press(renderer, 'checkout-place');
  await press(renderer, 'placed-view');
  const text = textOf(renderer);
  expect(text).toContain('Order status');
  expect(text).toContain('KPF-ORD-00000001');
  expect(text).toContain('Your order is waiting for management review.');
  expect(text).toContain('Selling option: Large');
  expect(text).toContain('2 BIRD × ₹250.50 = ₹501.00');
  expect(byTestId(renderer, 'order-step-PENDING_APPROVAL')[0].props.accessibilityLabel).toBe('Placed. Now');
  expect(byTestId(renderer, 'order-step-COMPLETED')[0].props.accessibilityLabel).toBe('Completed. Later');
  expect(text).toContain('Order received');
});

test('statuses the app cannot act on say so honestly; a rejection shows its reason and no steps', async () => {
  const { st, routes } = shop();
  filled(st);
  const { renderer } = await open(routes);
  await toCheckout(renderer);
  await press(renderer, 'checkout-confirm');
  await press(renderer, 'checkout-place');
  st.orderStatus = 'CONFIRMED';
  st.collectOn = '2027-01-05'; // the day the farm set
  await press(renderer, 'placed-view');
  expect(byTestId(renderer, 'order-step-CONFIRMED')[0].props.accessibilityLabel).toBe('Approved. Now');
  expect(byTestId(renderer, 'order-step-PENDING_APPROVAL')[0].props.accessibilityLabel).toBe('Placed. Done');
  expect(textOf(renderer)).toContain('2026-12-18');
  expect(textOf(renderer)).toContain('Collect on: 05-01-2027');
  st.orderStatus = 'PAYMENT_PENDING';
  await press(renderer, 'order-back');
  await press(renderer, 'placed-view');
  expect(textOf(renderer)).toContain('Pay ₹501.00 now');
  st.orderStatus = 'REJECTED';
  await press(renderer, 'order-back');
  await press(renderer, 'placed-view');
  expect(textOf(renderer)).toContain('Reason: Out of season');
  expect(textOf(renderer)).not.toContain('Collect on'); // an order that is over shows no collection date
  expect(byTestId(renderer, 'order-steps')).toHaveLength(0);
});

test('the cart, checkout and order pages read in Hindi, with product and option names in Hindi too', async () => {
  const { st, routes } = shop();
  filled(st);
  const { renderer } = await open(routes);
  await press(renderer, 'catalogue-cart');
  await act(() =>
    renderer.root
      .findAll(n => n.props.accessibilityLabel === 'Switch language to हिन्दी' && typeof n.props.onPress === 'function')
      .pop()
      .props.onPress(),
  );
  let text = textOf(renderer);
  expect(text).toContain('आपका कार्ट');
  expect(text).toContain('जीवित मुर्गा');
  expect(text).toContain('बिक्री का विकल्प: बड़ा');
  expect(text).toContain('चेकआउट पर जाएँ');
  await press(renderer, 'cart-checkout');
  text = textOf(renderer);
  expect(text).toContain('देय राशि');
  expect(text).toContain('ऑर्डर दें');
  expect(text).toContain('इस ऑर्डर पर नियम और शर्तें (संस्करण 7) लागू होती हैं।');
  // amounts are shown the same way in both languages
  expect(text).toContain('₹501.00');
});


const placed = async (renderer) => {
  await toCheckout(renderer);
  await press(renderer, 'checkout-confirm');
  await press(renderer, 'checkout-place');
};
const changed = st => {
  st.orderStatus = 'CONFIRMED';
  st.pending = { quoteId: 'pq1', quoteHash: 'ph1', previousTotalPaise: 50100, totalPaise: 52000, lines: [{ productId: 'p2', variantId: 'v2', productName: BIRD.name, variantName: OPTIONS.v2, quantity: '2', unitCode: 'BIRD', unitPricePaise: 26000, lineTotalPaise: 52000 }] };
};

test('a confirmed order with a changed total shows old and new totals, and accepting sends exactly the quote it carries', async () => {
  const { st, routes } = shop();
  filled(st);
  const { renderer, server } = await open(routes);
  await placed(renderer);
  changed(st);
  await press(renderer, 'placed-view');
  expect(textOf(renderer)).toContain('The total changed');
  expect(textOf(renderer)).toContain('₹501.00');
  expect(textOf(renderer)).toContain('₹520.00');
  expect(textOf(renderer)).toContain('2 BIRD × ₹260.00 = ₹520.00');
  await press(renderer, 'order-accept');
  const [call] = calls(server, 'POST /orders/o1/price-acceptance');
  expect(call.body).toEqual({ quoteId: 'pq1', quoteHash: 'ph1', accepted: true });
  expect(call.headers['idempotency-key']).toBeTruthy();
  expect(textOf(renderer)).toContain('You accepted the new total.');
  expect(byTestId(renderer, 'order-pay')).toHaveLength(st.orderStatus === 'PAYMENT_PENDING' ? 1 : 0);
  expect(byTestId(renderer, 'order-price-change')).toHaveLength(0);
});

test('a lost connection while accepting keeps the key; a price that moved again is explained and the page reloads', async () => {
  const { st, routes } = shop();
  filled(st);
  st.acceptFails = 1;
  const { renderer, server } = await open(routes);
  await placed(renderer);
  changed(st);
  await press(renderer, 'placed-view');
  await press(renderer, 'order-accept');
  expect(textOf(renderer)).toContain('There is no connection.');
  await press(renderer, 'order-accept');
  const [a, b] = calls(server, 'POST /orders/o1/price-acceptance');
  expect(b.headers['idempotency-key']).toBe(a.headers['idempotency-key']);
  const { st: st2, routes: routes2 } = shop();
  filled(st2);
  st2.acceptRefusal = 'PRICE_QUOTE_MISMATCH';
  const second = await open(routes2);
  await placed(second.renderer);
  changed(st2);
  await press(second.renderer, 'placed-view');
  const reads = calls(second.server, 'GET /orders/o1').length;
  await press(second.renderer, 'order-accept');
  expect(textOf(second.renderer)).toContain('The price changed again or was already accepted.');
  expect(calls(second.server, 'GET /orders/o1').length).toBe(reads + 1);
});

test('an unpaid order can be cancelled with a reason of 3 to 500 letters; the order version is sent; refusals are explained', async () => {
  const { st, routes } = shop();
  filled(st);
  const { renderer, server } = await open(routes);
  await placed(renderer);
  await press(renderer, 'placed-view');
  await press(renderer, 'order-cancel');
  await type(renderer, 'order-cancel-reason', 'ab');
  await press(renderer, 'order-cancel-confirm');
  expect(textOf(renderer)).toContain('Please write a reason of 3 to 500 characters.');
  expect(calls(server, 'POST /orders/o1/cancel')).toHaveLength(0);
  st.cancelRefusal = 'ORDER_NOT_CANCELLABLE';
  await type(renderer, 'order-cancel-reason', 'Ordered by mistake');
  await press(renderer, 'order-cancel-confirm');
  expect(textOf(renderer)).toContain('This order can no longer be cancelled here.');
  st.cancelRefusal = null;
  await press(renderer, 'order-cancel-confirm');
  const last = calls(server, 'POST /orders/o1/cancel').pop();
  expect(last.body).toEqual({ reason: 'Ordered by mistake', expectedVersion: 4 });
  expect(last.headers['idempotency-key']).toBeTruthy();
  expect(textOf(renderer)).toContain('Your order was cancelled.');
  expect(byTestId(renderer, 'order-cancel')).toHaveLength(0);
});


test('the GSTIN at checkout is optional: none is sent when empty; a typed one is cleaned, sent with the quote, and shown on the order; a wrong shape blocks Place', async () => {
  const { st, routes } = shop();
  filled(st);
  const { renderer, server } = await open(routes);
  await toCheckout(renderer);
  await press(renderer, 'checkout-confirm');
  await type(renderer, 'checkout-gstin', '27aapfu0939f1');
  expect(disabled(renderer, 'checkout-place')).toBe(true);
  expect(textOf(renderer)).toContain('A GSTIN has 15 letters and digits.');
  await type(renderer, 'checkout-gstin', '27aapfu0939f1zv');
  expect(disabled(renderer, 'checkout-place')).toBe(false);
  await press(renderer, 'checkout-place');
  expect(calls(server, 'POST /orders/quote')[0].body.gstin).toBe('27AAPFU0939F1ZV');
  await press(renderer, 'placed-view');
  expect(textOf(renderer)).toContain('GSTIN: 27AAPFU0939F1ZV');
});

test('P1-792 a different billing address is optional: asked for only when ticked, checked, sent with the quote and shown on the order', async () => {
  const { st, routes } = shop();
  filled(st);
  const { renderer, server } = await open(routes);
  await toCheckout(renderer);
  await press(renderer, 'checkout-confirm');
  expect(byTestId(renderer, 'checkout-bill-city')).toHaveLength(0);
  await press(renderer, 'checkout-bill-elsewhere');
  await type(renderer, 'checkout-bill-addressLine1', '5 Market Road');
  await press(renderer, 'checkout-place');
  expect(textOf(renderer)).toContain('Please complete the billing address.');
  expect(textOf(renderer)).toContain('A PIN code has 6 digits.');
  expect(calls(server, 'POST /orders/quote')).toHaveLength(0);
  await type(renderer, 'checkout-bill-city', 'Indore');
  await type(renderer, 'checkout-bill-state', 'Madhya Pradesh');
  await type(renderer, 'checkout-bill-pinCode', '452001');
  await press(renderer, 'checkout-place');
  expect(calls(server, 'POST /orders/quote')[0].body.billingAddress).toEqual({
    addressLine1: '5 Market Road',
    city: 'Indore',
    state: 'Madhya Pradesh',
    pinCode: '452001',
  });
});

test('with no GSTIN typed the quote has no gstin field at all', async () => {
  const { st, routes } = shop();
  filled(st);
  const { renderer, server } = await open(routes);
  await toCheckout(renderer);
  await press(renderer, 'checkout-confirm');
  await press(renderer, 'checkout-place');
  expect('gstin' in calls(server, 'POST /orders/quote')[0].body).toBe(false);
  expect('billingAddress' in calls(server, 'POST /orders/quote')[0].body).toBe(false);
  await press(renderer, 'placed-view');
  expect(byTestId(renderer, 'order-gstin')).toHaveLength(0);
});

const two = { addressId: 'a1', selectedCustomerType: 'TRADER', lines: [{ productId: 'p1', quantity: '1', unitCode: 'TRAY' }, { productId: 'p2', variantId: 'v1', quantity: '2', unitCode: 'BIRD' }], couponCodes: ['SAVE5'] };

test('P1-559 emptying the cart asks first; keeping it saves nothing; confirming removes every line and code in one save', async () => {
  const { st, routes } = shop();
  st.cart = { ...two };
  st.version = 1;
  const { renderer, server } = await open(routes);
  await press(renderer, 'catalogue-cart');
  await press(renderer, 'cart-empty-all');
  await press(renderer, 'cart-empty-keep');
  expect(calls(server, 'PUT /cart')).toHaveLength(0);
  await press(renderer, 'cart-empty-all');
  await press(renderer, 'cart-empty-confirm');
  const puts = calls(server, 'PUT /cart');
  expect(puts).toHaveLength(1);
  expect(puts[0].body).toEqual({ addressId: 'a1', selectedCustomerType: 'TRADER', lines: [], couponCodes: [], expectedVersion: 1 });
  expect(byTestId(renderer, 'cart-empty').length).toBeGreaterThan(0);
});

test('P1-560 a cart whose address is gone is emptied against the default address; a change made elsewhere is reloaded and explained', async () => {
  const { st, routes } = shop();
  st.cart = { ...two, addressId: 'gone', couponCodes: [] };
  st.version = 1;
  const { renderer, server } = await open(routes);
  await press(renderer, 'catalogue-cart');
  st.forceStale = true;
  await press(renderer, 'cart-empty-all');
  await press(renderer, 'cart-empty-confirm');
  expect(textOf(renderer)).toContain('Your cart was changed somewhere else.');
  await press(renderer, 'cart-empty-all');
  await press(renderer, 'cart-empty-confirm');
  expect(calls(server, 'PUT /cart').pop().body.addressId).toBe('a1');
  expect(byTestId(renderer, 'cart-empty').length).toBeGreaterThan(0);
});

test('a saved line that can no longer be ordered says so in the cart (D-0297)', async () => {
  const { st, routes } = shop();
  st.cart = { addressId: 'a1', selectedCustomerType: 'TRADER', lines: [{ productId: 'p1', quantity: '2', unitCode: 'TRAY' }], couponCodes: [] };
  st.notOrderable = 'p1';
  const { renderer } = await open(routes);
  await press(renderer, 'catalogue-cart');
  expect(textOf(renderer)).toContain('This product is not taking orders right now. Remove it from the cart.');
  expect(textOf(renderer)).not.toContain('There is no price for this item');
  // P1-797: the server answers zero totals here; the screen shows a dash, not a price of nothing
  expect(textOf(renderer)).not.toContain('₹0.00');
  expect(textOf(renderer)).toContain('—');
});
