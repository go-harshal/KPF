import AsyncStorage from '@react-native-async-storage/async-storage';
import { act } from 'react-test-renderer';
import { byTestId, jsonResponse, memoryStore, press, renderApp, textOf } from '../test-utils/harness.js';
import { activeAddresses, addressChange, canChangeAddress, cartCount, countText, currentAddress, shouldRead, unreadText } from '../src/header/rules.js';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

beforeEach(async () => {
  await AsyncStorage.clear();
});

const user = { id: 'u1', fullName: 'Asha Sharma', email: 'asha@example.in', status: 'ACTIVE', createdAt: 'x' };
const list = items => ({ items, nextCursor: null, requestId: 'r' });
const A1 = { id: 'a1', addressLine1: 'Shop 4', villageCity: 'Dewas', pinCode: '455001', isDefault: true, isActive: true };
const A2 = { id: 'a2', addressLine1: 'Godown 2', villageCity: 'Indore', pinCode: '452001', isDefault: false, isActive: true };
const A3 = { id: 'a3', addressLine1: 'Closed', villageCity: 'Ujjain', pinCode: '456001', isDefault: false, isActive: false };
const line = n => ({ productId: `p${n}`, quantity: '1', unitCode: 'BIRD' });
const calls = (server, key) => server.calls.filter(c => c.key === key);

async function open({ addresses = [A1, A2], cart = null, status = 'ACTIVE', putStatus = 200 } = {}) {
  const st = { addresses: addresses.map(a => ({ ...a })), cart, puts: 0 };
  const app = await renderApp({
    store: memoryStore('REF-0'),
    enterCatalogue: false,
    routes: {
      'POST /auth/refresh': { data: { user: { ...user, status }, accessToken: 'ACC', refreshToken: 'REF-1', expiresInSeconds: 600 } },
      'GET /customers/me': () => ({ data: { ...user, status, requestedCustomerTypes: ['TRADER'], approvedCustomerTypes: ['TRADER'], addresses: st.addresses } }),
      'GET /cart': () => (st.cart ? { data: st.cart } : jsonResponse(404, { code: 'CART_NOT_FOUND' })),
      'PUT /cart': ({ body }) => {
        if (putStatus !== 200) return jsonResponse(putStatus, { code: 'VALIDATION_ERROR' });
        st.cart = { ...st.cart, ...body, priceVersion: (st.cart?.priceVersion ?? 0) + 1 };
        return { data: st.cart };
      },
      'PATCH /customers/me/addresses/a2': ({ body }) => {
        st.addresses = st.addresses.map(a => ({ ...a, isDefault: a.id === 'a2' && body.isDefault === true }));
        return { data: st.addresses.find(a => a.id === 'a2') };
      },
      'GET /catalogue/categories': list([]),
      'GET /catalogue/products': list([]),
      'GET /ads/active': jsonResponse(404, { code: 'NOT_FOUND' }),
      'GET /notifications': list([]),
      'GET /orders': list([]),
    },
  });
  return { ...app, st };
}

test('the rules: line count and badge text, which addresses can be chosen, which one is in use, and what choosing one does', () => {
  expect([cartCount(null), cartCount({ lines: [] }), cartCount({ lines: [line(1), line(2)] })]).toEqual([0, 0, 2]);
  expect([countText(0), countText(3), countText(99), countText(100)]).toEqual(['', '3', '99', '99+']);
  expect(activeAddresses([A1, A2, A3]).map(a => a.id)).toEqual(['a1', 'a2']);
  expect(currentAddress([A1, A2], null).id).toBe('a1');
  expect(currentAddress([A1, A2], { lines: [line(1)], addressId: 'a2' }).id).toBe('a2');
  expect(currentAddress([A1, A2], { lines: [], addressId: 'a2' }).id).toBe('a1'); // an empty cart does not decide
  expect(currentAddress([A3], null)).toBe(null);
  expect(canChangeAddress('Home', [A1, A2])).toBe(true);
  expect(canChangeAddress('Home', [A1])).toBe(false);
  expect(canChangeAddress('Checkout', [A1, A2])).toBe(false);
  expect(canChangeAddress('Cart', [A1, A2])).toBe(false);
  expect(addressChange([A1, A2], null, 'a2')).toEqual({ cart: false, makeDefault: true });
  expect(addressChange([A1, A2], { lines: [line(1)], addressId: 'a1' }, 'a2')).toEqual({ cart: true, makeDefault: true });
  expect(addressChange([A1, A2], { lines: [line(1)], addressId: 'a2' }, 'a1')).toEqual({ cart: true, makeDefault: false });
  expect(addressChange([A1, A2], null, 'a1')).toBe(null);
  expect(addressChange([A1, A2, A3], null, 'a3')).toBe(null);
});

test('an approved customer sees one header with the farm name once, the language switch, the address in use and the cart', async () => {
  const { renderer } = await open();
  expect(byTestId(renderer, 'app-header')).toHaveLength(1);
  expect(textOf(renderer).split('Kunal Poultry Farms').length - 1).toBe(1);
  expect(renderer.root.findAll(n => typeof n.type === 'string' && n.props.accessibilityRole === 'radio' && String(n.props.accessibilityLabel).startsWith('Switch language')).length).toBe(2);
  expect(textOf(renderer)).toContain('Dewas · 455001');
  expect(byTestId(renderer, 'header-cart-count')).toHaveLength(0);
  expect(byTestId(renderer, 'header-cart')[0].props.accessibilityLabel).toBe('Cart');
});

test('the cart count is the number of lines in the saved cart, read again after the cart is saved, and the cart button opens the cart', async () => {
  const { renderer } = await open({ cart: { addressId: 'a1', selectedCustomerType: 'TRADER', lines: [line(1), line(2), line(3)], couponCodes: [], priceVersion: 1 } });
  expect(textOf(renderer)).toContain('3');
  expect(byTestId(renderer, 'header-cart')[0].props.accessibilityLabel).toBe('Cart, 3 items');
  await press(renderer, 'header-cart');
  expect(textOf(renderer)).toContain('Your cart');
  expect(byTestId(renderer, 'tab-Catalogue')[0].props.accessibilityState.selected).toBe(true);
});

test('choosing another saved address makes it the default and moves a cart that has lines to it; the header shows it', async () => {
  const { renderer, server, st } = await open({ cart: { addressId: 'a1', selectedCustomerType: 'TRADER', lines: [line(1)], couponCodes: [], priceVersion: 1 } });
  await press(renderer, 'header-address');
  expect(byTestId(renderer, 'header-address-a1')).toHaveLength(1);
  expect(byTestId(renderer, 'header-address-a3')).toHaveLength(0); // an inactive address cannot be chosen
  await press(renderer, 'header-address-a2');
  const put = calls(server, 'PUT /cart');
  expect(put).toHaveLength(1);
  expect(put[0].body).toMatchObject({ addressId: 'a2', selectedCustomerType: 'TRADER', expectedVersion: 1 });
  expect(calls(server, 'PATCH /customers/me/addresses/a2')[0].body).toEqual({ isDefault: true });
  expect(st.cart.addressId).toBe('a2');
  expect(textOf(renderer)).toContain('Indore · 452001');
  expect(byTestId(renderer, 'header-address-a2')).toHaveLength(0); // the list closed
});

test('with no cart, choosing an address only changes the default one', async () => {
  const { renderer, server } = await open();
  await press(renderer, 'header-address');
  await press(renderer, 'header-address-a2');
  expect(calls(server, 'PUT /cart')).toHaveLength(0);
  expect(calls(server, 'PATCH /customers/me/addresses/a2')).toHaveLength(1);
  expect(textOf(renderer)).toContain('Indore · 452001');
});

test('if the cart cannot take the new address nothing else changes and the person is told', async () => {
  const { renderer, server } = await open({ cart: { addressId: 'a1', selectedCustomerType: 'TRADER', lines: [line(1)], couponCodes: [], priceVersion: 1 }, putStatus: 422 });
  await press(renderer, 'header-address');
  await press(renderer, 'header-address-a2');
  expect(calls(server, 'PATCH /customers/me/addresses/a2')).toHaveLength(0);
  expect(byTestId(renderer, 'header-problem')).toHaveLength(1);
  expect(textOf(renderer)).toContain('Dewas · 455001');
});

test('one saved address is shown but cannot be opened; no address offers to add one', async () => {
  const one = await open({ addresses: [A1] });
  expect(byTestId(one.renderer, 'header-address')[0].props.accessibilityRole).toBe('text');
  const none = await open({ addresses: [] });
  expect(byTestId(none.renderer, 'header-add-address')).toHaveLength(1);
  await press(none.renderer, 'header-add-address');
  expect(textOf(none.renderer)).toContain('My addresses');
});

test('the header follows the language', async () => {
  const { renderer } = await open();
  act(() => renderer.root.findAll(n => n.props.accessibilityLabel === 'Switch language to हिन्दी' && typeof n.props.onPress === 'function').pop().props.onPress());
  expect(textOf(renderer)).toContain('कुणाल पोल्ट्री फार्म्स');
  expect(byTestId(renderer, 'header-address')[0].props.accessibilityLabel.startsWith('लेने का पता')).toBe(true);
});

test.each(['PENDING_APPROVAL', 'SUSPENDED'])('a %s account has no header; its own brand row stays', async status => {
  const { renderer } = await open({ status });
  expect(byTestId(renderer, 'app-header')).toHaveLength(0);
  expect(textOf(renderer)).toContain('Kunal Poultry Farms');
});

test('P1-546 the unread notices count: rules, the badge, a screen reader label and the button opens the notices', async () => {
  expect([unreadText(0), unreadText(4), unreadText(100, true)]).toEqual(['', '4', '100+']);
  const app = await renderApp({
    store: memoryStore('REF-0'),
    enterCatalogue: false,
    routes: {
      'POST /auth/refresh': { data: { user, accessToken: 'ACC', refreshToken: 'REF-1', expiresInSeconds: 600 } },
      'GET /customers/me': { data: { ...user, requestedCustomerTypes: ['TRADER'], approvedCustomerTypes: ['TRADER'], addresses: [A1] } },
      'GET /cart': jsonResponse(404, { code: 'CART_NOT_FOUND' }),
      'GET /notifications': ({ query }) => {
        const all = [
          { id: 'n1', title: 'One', body: 'First', createdAt: '2026-12-21T09:00:00.000Z' },
          { id: 'n2', title: 'Two', body: 'Second', read: false, createdAt: '2026-12-21T08:00:00.000Z' },
        ];
        return list(query.includes('unreadOnly=true') ? all.filter(n => !n.read) : all);
      },
      'GET /ads/active': jsonResponse(404, { code: 'NOT_FOUND' }),
      'GET /catalogue/categories': list([]),
      'GET /catalogue/products': list([]),
    },
  });
  const { renderer } = app;
  expect(textOf(renderer)).toContain('2');
  expect(byTestId(renderer, 'header-notices')[0].props.accessibilityLabel).toBe('Notifications, 2 new');
  await press(renderer, 'header-notices');
  expect(byTestId(renderer, 'notifications-heading')).toHaveLength(1);
  expect(byTestId(renderer, 'app-header')).toHaveLength(1);
});

test('P1-547 the header reads again only when something it shows changed or its last read is old, not on every page change', async () => {
  expect(shouldRead({ now: 1000, last: null, forced: false })).toBe(true);
  expect(shouldRead({ now: 1000, last: 900, forced: false })).toBe(false);
  expect(shouldRead({ now: 1000, last: 900, forced: true })).toBe(true);
  expect(shouldRead({ now: 31000, last: 900, forced: false })).toBe(true);
  const { renderer, server } = await open({ cart: { addressId: 'a1', selectedCustomerType: 'TRADER', lines: [line(1)], couponCodes: [], priceVersion: 1 } });
  const reads = () => calls(server, 'GET /cart').length;
  const first = reads();
  expect(first).toBeGreaterThanOrEqual(1);
  await press(renderer, 'tab-Orders');
  await press(renderer, 'tab-Offers');
  await press(renderer, 'tab-Account');
  await press(renderer, 'tab-Home');
  expect(reads()).toBe(first); // four page changes, no new reads of the cart
  await press(renderer, 'header-address');
  await press(renderer, 'header-address-a2'); // a change made from the header is read back at once
  expect(reads()).toBeGreaterThan(first);
});
