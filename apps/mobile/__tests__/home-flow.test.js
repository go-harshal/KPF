import { act } from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { byTestId, jsonResponse, memoryStore, press, renderApp, textOf } from '../test-utils/harness.js';
import { bannerTarget, firstName, greetingKey } from '../src/home/rules.js';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

beforeEach(async () => {
  await AsyncStorage.clear();
});

const user = { id: 'u1', fullName: 'Asha Sharma', email: 'asha@example.in', status: 'ACTIVE', createdAt: 'x' };
const session = { data: { user, accessToken: 'ACC', refreshToken: 'REF-1', expiresInSeconds: 600 } };
const list = items => ({ items, nextCursor: null, requestId: 'r' });
const A1 = { id: 'a1', addressLine1: 'Shop 4', villageCity: 'Dewas', pinCode: '455001', isDefault: true, isActive: true };
const cat = (id, en, hi) => ({ id, name: { en, hi }, status: 'ACTIVE' });
const me = (types = ['TRADER']) => ({ data: { ...user, requestedCustomerTypes: types, approvedCustomerTypes: types, addresses: [A1] } });
const banner = (cta, over = {}) => ({
  data: { id: 'ad1', title: { en: 'Festival rates', hi: 'त्योहार के भाव' }, description: { en: 'Fresh eggs this week', hi: 'इस हफ्ते ताज़े अंडे' }, imageAssetId: 'img1', targeting: {}, status: 'ACTIVE', cta, ...over },
  requestId: 'r',
});
const base = extra => ({
  'POST /auth/refresh': session,
  'GET /customers/me': me(),
  'GET /ads/active': jsonResponse(404, { code: 'NOT_FOUND' }),
  'GET /catalogue/categories': list([cat('c1', 'Eggs', 'अंडे'), cat('c2', 'Live birds', 'जीवित मुर्गे')]),
  'GET /catalogue/products': list([]),
  ...extra,
});
const open = async routes => renderApp({ store: memoryStore('REF-0'), routes, enterCatalogue: false });
const hindi = renderer =>
  act(() => renderer.root.findAll(n => n.props.accessibilityLabel === 'Switch language to हिन्दी' && typeof n.props.onPress === 'function').pop().props.onPress());

test('greeting uses the hour of the day and the first name only', () => {
  expect([greetingKey(0), greetingKey(11), greetingKey(12), greetingKey(16), greetingKey(17), greetingKey(23)]).toEqual([
    'home_morning', 'home_morning', 'home_afternoon', 'home_afternoon', 'home_evening', 'home_evening',
  ]);
  expect(firstName('  Asha   Devi Sharma ')).toBe('Asha');
  expect(firstName('')).toBe('');
});

test('a banner button goes only to pages the app knows; a product opens only when one customer type is approved', () => {
  expect(bannerTarget({ destinationType: 'OFFER' })).toEqual({ name: 'Offers', params: undefined });
  expect(bannerTarget({ destinationType: 'INTERNAL_PAGE', destinationId: 'orders' })).toEqual({ name: 'Orders', params: undefined });
  expect(bannerTarget({ destinationType: 'INTERNAL_PAGE', destinationId: 'ledger' })).toBeNull();
  expect(bannerTarget({ destinationType: 'PRODUCT', destinationId: 'p1' }, ['TRADER'])).toEqual({ name: 'Product', params: { id: 'p1', customerType: 'TRADER' } });
  expect(bannerTarget({ destinationType: 'PRODUCT', destinationId: 'p1' }, ['TRADER', 'RESTAURANT'])).toEqual({ name: 'Catalogue', params: undefined });
  expect(bannerTarget({ destinationType: 'SOMETHING' })).toBeNull();
  expect(bannerTarget(undefined)).toBeNull();
});

test('an approved customer lands on Home: greeting, address place, pickup note, offers link and the categories', async () => {
  const { renderer } = await open(base());
  const text = textOf(renderer);
  expect(text).toMatch(/Good (morning|afternoon|evening), Asha/);
  expect(text).toContain('What would you like to order today?');
  expect(text).toContain('Dewas · 455001');
  expect(text).toContain('Orders are collected from the farm.');
  expect(text).toContain('Eggs');
  expect(text).toContain('Live birds');
  expect(byTestId(renderer, 'home-banner')).toHaveLength(0);
});

test('a category opens the catalogue already narrowed to it', async () => {
  const { renderer, server } = await open(base());
  await press(renderer, 'home-category-c2');
  const call = server.calls.filter(c => c.key === 'GET /catalogue/products').pop();
  expect(call.query).toContain('categoryId=c2');
});

test('the banner the server chose is shown with its picture fetched with the sign-in, and its button works', async () => {
  const { renderer } = await open(base({ 'GET /ads/active': banner({ label: { en: 'See offers', hi: 'ऑफ़र देखें' }, destinationType: 'OFFER' }), 'GET /offers': list([]) }));
  expect(textOf(renderer)).toContain('Festival rates');
  expect(textOf(renderer)).toContain('Fresh eggs this week');
  const image = byTestId(renderer, 'home-banner-image')[0];
  expect(image.props.source.uri).toBe('https://api.example.test/api/v1/assets/img1/content');
  expect(image.props.source.headers.authorization).toBe('Bearer ACC');
  expect(image.props.accessibilityLabel).toBe('Festival rates');
  await press(renderer, 'home-banner-cta');
  expect(textOf(renderer)).toContain('Offers & coupons');
});

test('a banner whose button goes to an unknown page shows no button; a failed banner read shows no banner', async () => {
  const unknown = await open(base({ 'GET /ads/active': banner({ label: { en: 'Go', hi: 'जाएँ' }, destinationType: 'INTERNAL_PAGE', destinationId: 'ledger' }) }));
  expect(textOf(unknown.renderer)).toContain('Festival rates');
  expect(byTestId(unknown.renderer, 'home-banner-cta')).toHaveLength(0);
  const broken = await open(base({ 'GET /ads/active': jsonResponse(500, { code: 'INTERNAL' }) }));
  expect(byTestId(broken.renderer, 'home-banner')).toHaveLength(0);
  expect(textOf(broken.renderer)).toContain('Good');
});

test('the buttons reach the catalogue, orders, cart and account; a failed profile read can be retried', async () => {
  const { renderer } = await open(base({ 'GET /orders': list([]) }));
  await press(renderer, 'home-orders');
  expect(textOf(renderer)).toContain('You have not placed an order yet.');
  let fail = true;
  const retry = await open(base({ 'GET /customers/me': () => (fail ? jsonResponse(500, { code: 'INTERNAL' }) : me()) }));
  expect(textOf(retry.renderer)).toContain('Something went wrong. Please try again.');
  fail = false;
  await press(retry.renderer, 'home-retry');
  expect(textOf(retry.renderer)).toContain('Good');
});

test('Home reads in Hindi, with category names in Hindi', async () => {
  const { renderer } = await open(base());
  await hindi(renderer);
  const text = textOf(renderer);
  expect(text).toContain('आज आप क्या ऑर्डर करना चाहेंगे?');
  expect(text).toContain('अंडे');
  expect(text).toContain('श्रेणी के अनुसार खरीदें');
});

const offer = (id, over = {}) => ({ couponId: id, title: `Offer ${id}`, description: `About ${id}`, discountSummary: '5% off', code: `CODE${id}`, eligibility: { eligible: true }, ...over });

test('offers list the code and whether each can be used; an unavailable one says why in words', async () => {
  const routes = base({
    'GET /offers': list([
      offer('1', { assignedToMe: true }),
      offer('2', { eligibility: { eligible: false, reasons: ['EXPIRED', 'SOMETHING_NEW'] } }),
    ]),
  });
  const { renderer, server } = await open(routes);
  await press(renderer, 'home-offers');
  const text = textOf(renderer);
  expect(text).toContain('Offer 1');
  expect(text).toContain('Code: CODE1');
  expect(text).toContain('Made for your account.');
  expect(text).toContain('Not available now');
  expect(text).toContain('Because this coupon has expired; it cannot be used');
  expect(text).toContain('Type the code in your cart.');
  expect(server.calls.find(c => c.key === 'GET /offers').headers['accept-language']).toBe('en');
});

test('no offers, a failed read and more pages are all handled; the cart is one tap away', async () => {
  let mode = 'fail';
  const routes = base({
    'GET /offers': ({ query }) => (mode === 'fail' ? jsonResponse(500, { code: 'INTERNAL' }) : mode === 'empty' ? list([]) : query.includes('cursor=c1') ? list([offer('2')]) : { items: [offer('1')], nextCursor: 'c1', requestId: 'r' }),
    'GET /cart': jsonResponse(404, { code: 'CART_NOT_FOUND' }),
  });
  const { renderer } = await open(routes);
  await press(renderer, 'home-offers');
  expect(textOf(renderer)).toContain('Something went wrong. Please try again.');
  mode = 'empty';
  await press(renderer, 'offers-retry');
  expect(textOf(renderer)).toContain('There are no offers for your account right now.');
  mode = 'pages';
  await press(renderer, 'offers-back');
  await press(renderer, 'home-offers');
  expect(textOf(renderer)).not.toContain('Offer 2');
  await press(renderer, 'offers-more');
  expect(textOf(renderer)).toContain('Offer 1');
  expect(textOf(renderer)).toContain('Offer 2');
  await press(renderer, 'offers-cart');
  expect(byTestId(renderer, 'cart-empty').length).toBeGreaterThan(0);
});

test('offers ask for Hindi text when the app is in Hindi', async () => {
  const { renderer, server } = await open(base({ 'GET /offers': list([offer('1')]) }));
  await hindi(renderer);
  await press(renderer, 'home-offers');
  expect(server.calls.filter(c => c.key === 'GET /offers').pop().headers['accept-language']).toBe('hi');
  expect(textOf(renderer)).toContain('ऑफ़र और कूपन');
});
