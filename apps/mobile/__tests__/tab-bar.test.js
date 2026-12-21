import AsyncStorage from '@react-native-async-storage/async-storage';
import { act } from 'react-test-renderer';
import {
  byTestId,
  memoryStore,
  press,
  renderApp,
  textOf,
} from '../test-utils/harness.js';
import { TABS, showsTabBar, tabFor, tabReset } from '../src/navigation/tabs.js';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

beforeEach(async () => {
  await AsyncStorage.clear();
});

const user = {
  id: 'u1',
  fullName: 'Asha Sharma',
  email: 'asha@example.in',
  status: 'ACTIVE',
  createdAt: 'x',
};
const list = items => ({ items, nextCursor: null, requestId: 'r' });
const base = (status = 'ACTIVE') => ({
  'POST /auth/refresh': {
    data: {
      user: { ...user, status },
      accessToken: 'ACC',
      refreshToken: 'REF-1',
      expiresInSeconds: 600,
    },
  },
  'GET /customers/me': {
    data: {
      ...user,
      status,
      requestedCustomerTypes: ['TRADER'],
      approvedCustomerTypes: ['TRADER'],
      addresses: [],
    },
  },
  'GET /catalogue/categories': list([]),
  'GET /catalogue/products': list([]),
  'GET /orders': list([]),
  'GET /offers': list([]),
  'GET /coupons/me': list([]),
  'GET /ads/active': { code: 'NOT_FOUND' },
  'GET /notifications': list([]),
});
const open = async (status = 'ACTIVE') =>
  renderApp({
    store: memoryStore('REF-0'),
    routes: base(status),
    enterCatalogue: false,
  });
const selected = renderer =>
  TABS.filter(
    t =>
      byTestId(renderer, `tab-${t.route}`)[0]?.props.accessibilityState
        ?.selected,
  ).map(t => t.route);

test('the rules: five places in the design order, the bar for an approved customer on every page, the tab a page belongs to, and a tab leaves Home beneath it', () => {
  expect(TABS.map(t => t.route)).toEqual([
    'Home',
    'Catalogue',
    'Orders',
    'Offers',
    'Account',
  ]);
  expect(showsTabBar('signedIn', true, 'Orders')).toBe(true);
  expect(showsTabBar('signedIn', true, 'Product')).toBe(true); // every page, not only the five (owner 2026-12-21)
  expect(showsTabBar('signedIn', true, 'Cart')).toBe(true);
  expect(showsTabBar('signedIn', false, 'Home')).toBe(false);
  expect(showsTabBar('signedOut', true, 'Home')).toBe(false);
  expect(showsTabBar('signedIn', true, null)).toBe(false);
  expect([tabFor('Orders'), tabFor('Product'), tabFor('Cart'), tabFor('Order'), tabFor('Addresses'), tabFor('Offers'), tabFor('Nowhere')]).toEqual(['Orders', 'Catalogue', 'Catalogue', 'Orders', 'Account', 'Offers', null]);
  expect(tabReset('Home')).toEqual({ index: 0, routes: [{ name: 'Home' }] });
  expect(tabReset('Orders')).toEqual({
    index: 1,
    routes: [{ name: 'Home' }, { name: 'Orders' }],
  });
  expect(tabReset('Cart')).toBe(null);
});

test('an approved customer sees the bar on Home with Home marked; each tab opens its page and is then the marked one', async () => {
  const { renderer } = await open();
  expect(byTestId(renderer, 'tab-bar')).toHaveLength(1);
  expect(selected(renderer)).toEqual(['Home']);
  expect(textOf(renderer)).toContain('Catalogue');
  await press(renderer, 'tab-Orders');
  expect(selected(renderer)).toEqual(['Orders']);
  expect(textOf(renderer)).toContain('My orders');
  await press(renderer, 'tab-Offers');
  expect(selected(renderer)).toEqual(['Offers']);
  await press(renderer, 'tab-Account');
  expect(selected(renderer)).toEqual(['Account']);
  expect(byTestId(renderer, 'account-personal').length).toBeGreaterThan(0);
  await press(renderer, 'tab-Home');
  expect(selected(renderer)).toEqual(['Home']);
  expect(byTestId(renderer, 'home-greeting').length).toBeGreaterThan(0);
});

test('the bar stays on a detail page such as the cart, marks the tab it belongs to, and a tab press from there goes to that tab', async () => {
  const { renderer } = await open();
  await press(renderer, 'home-cart');
  expect(byTestId(renderer, 'tab-bar')).toHaveLength(1);
  expect(selected(renderer)).toEqual(['Catalogue']);
  await press(renderer, 'tab-Orders');
  expect(selected(renderer)).toEqual(['Orders']);
});

test('each tab can be read by a screen reader: a tab with its name, and the page you are on is selected', async () => {
  const { renderer } = await open();
  const orders = byTestId(renderer, 'tab-Orders')[0].props;
  expect(orders.accessibilityRole).toBe('tab');
  expect(orders.accessibilityLabel).toBe('Orders');
  expect(orders.accessibilityState.selected).toBe(false);
});

test('the words follow the chosen language', async () => {
  const { renderer } = await open();
  act(() =>
    renderer.root
      .findAll(
        n =>
          n.props.accessibilityLabel === 'Switch language to हिन्दी' &&
          typeof n.props.onPress === 'function',
      )
      .pop()
      .props.onPress(),
  );
  expect(byTestId(renderer, 'tab-Account')[0].props.accessibilityLabel).toBe(
    'खाता',
  );
});

test.each(['PENDING_APPROVAL', 'SUSPENDED'])(
  'a %s account never gets the bar',
  async status => {
    const { renderer } = await open(status);
    expect(byTestId(renderer, 'tab-bar')).toHaveLength(0);
  },
);
