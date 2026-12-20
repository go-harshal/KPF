import { act } from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { byTestId, jsonResponse, memoryStore, press, renderApp, textOf } from '../test-utils/harness.js';
import { favouriteFailure, isFavourite } from '../src/favourites/api.js';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

beforeEach(async () => {
  await AsyncStorage.clear();
});

const user = { id: 'u1', fullName: 'Asha Sharma', email: 'asha@example.in', status: 'ACTIVE', createdAt: 'x' };
const session = { data: { user, accessToken: 'ACC', refreshToken: 'REF-1', expiresInSeconds: 600 } };
const A1 = { id: 'a1', addressLine1: 'Shop 4', villageCity: 'Dewas', pinCode: '455001', isDefault: true, isActive: true };
const page = (items, nextCursor = null) => ({ items, nextCursor, requestId: 'r' });
const me = (types = ['TRADER']) => ({ data: { ...user, requestedCustomerTypes: types, approvedCustomerTypes: types, addresses: [A1] } });
const fav = (id, extra = {}) => ({ productId: id, addedAt: '2026-12-19T10:00:00Z', ...extra });
const product = (id, en, hi) => ({ data: { id, sku: `SKU-${id}`, name: { en, hi }, unitCode: 'KG', variants: [], description: { en: 'd', hi: 'd' } } });
const base = extra => ({
  'POST /auth/refresh': session,
  'GET /customers/me': me(),
  'GET /ads/active': jsonResponse(404, { code: 'NOT_FOUND' }),
  'GET /catalogue/categories': page([]),
  'GET /notifications': page([]),
  ...extra,
});
const open = async routes => renderApp({ store: memoryStore('REF-0'), routes, enterCatalogue: false });
const calls = (server, key) => server.calls.filter(c => c.key === key);

test('rules: a failure for the limit, and the shared failures otherwise', () => {
  expect(favouriteFailure(409, 'FAVOURITES_LIMIT_REACHED')).toBe('fav_err_limit');
  expect(favouriteFailure(0)).toBe('cart_err_network');
  expect(favouriteFailure(404, 'NOT_FOUND')).toBe('cart_err_gone');
});

test('isFavourite finds a product on a later page and says false at the end', async () => {
  const pages = { undefined: page([fav('p1')], 'c1'), c1: page([fav('p2')]) };
  const api = { get: async (_p, o) => ({ ok: true, page: pages[o.query.cursor] }) };
  expect(await isFavourite(api, 'p2')).toEqual({ ok: true, favourite: true });
  expect(await isFavourite(api, 'p9')).toEqual({ ok: true, favourite: false });
  expect(await isFavourite({ get: async () => ({ ok: false }) }, 'p1')).toEqual({ ok: false });
});

test('the favourites list shows each saved product by name, newest first, with the account type used to read it', async () => {
  const routes = base({
    'GET /customers/me/favourites': page([fav('p1'), fav('p2')]),
    'GET /catalogue/products/p1': product('p1', 'Farm eggs', 'फार्म अंडे'),
    'GET /catalogue/products/p2': product('p2', 'Broiler', 'ब्रॉयलर'),
  });
  const { renderer, server } = await open(routes);
  await press(renderer, 'home-favourites');
  const text = textOf(renderer);
  expect(text.indexOf('Farm eggs')).toBeLessThan(text.indexOf('Broiler'));
  expect(calls(server, 'GET /catalogue/products/p1')[0].query).toContain('customerType=TRADER');
});

test('opening a saved product goes to its page with the type that could read it', async () => {
  const routes = base({
    'GET /customers/me': me(['TRADER', 'RESTAURANT']),
    'GET /customers/me/favourites': page([fav('p1')]),
    'GET /catalogue/products/p1': ({ query }) => (query.includes('customerType=RESTAURANT') ? product('p1', 'Farm eggs', 'x') : jsonResponse(404, { code: 'NOT_FOUND' })),
  });
  const { renderer, server } = await open(routes);
  await press(renderer, 'home-favourites');
  await press(renderer, 'favourite-open-p1');
  expect(calls(server, 'GET /catalogue/products/p1').pop().query).toContain('customerType=RESTAURANT');
  expect(byTestId(renderer, 'product-heading').length).toBeGreaterThan(0);
});

test('a product no type can see is "not available" with only Remove; removing it calls the server and drops it', async () => {
  const routes = base({
    'GET /customers/me/favourites': page([fav('p1')]),
    'GET /catalogue/products/p1': jsonResponse(404, { code: 'NOT_FOUND' }),
    'DELETE /customers/me/favourites/p1': jsonResponse(204, null),
  });
  const { renderer, server } = await open(routes);
  await press(renderer, 'home-favourites');
  expect(textOf(renderer)).toContain('Product not available');
  expect(byTestId(renderer, 'favourite-open-p1')).toHaveLength(0);
  await press(renderer, 'favourite-remove-p1');
  expect(calls(server, 'DELETE /customers/me/favourites/p1')).toHaveLength(1);
  expect(textOf(renderer)).toContain('You have not saved any products yet.');
});

test('a refused remove is explained and the product stays', async () => {
  const routes = base({
    'GET /customers/me/favourites': page([fav('p1')]),
    'GET /catalogue/products/p1': product('p1', 'Farm eggs', 'x'),
    'DELETE /customers/me/favourites/p1': jsonResponse(500, { code: 'INTERNAL' }),
  });
  const { renderer } = await open(routes);
  await press(renderer, 'home-favourites');
  await press(renderer, 'favourite-remove-p1');
  expect(textOf(renderer)).toContain('Something went wrong. Please try again.');
  expect(textOf(renderer)).toContain('Farm eggs');
});

test('paging adds older favourites; a failed list can be retried', async () => {
  let fail = true;
  const routes = base({
    'GET /customers/me/favourites': ({ query }) => {
      if (fail) return jsonResponse(500, { code: 'INTERNAL' });
      return query.includes('cursor=c1') ? page([fav('p2')]) : page([fav('p1')], 'c1');
    },
    'GET /catalogue/products/p1': product('p1', 'Farm eggs', 'x'),
    'GET /catalogue/products/p2': product('p2', 'Broiler', 'y'),
  });
  const { renderer } = await open(routes);
  await press(renderer, 'home-favourites');
  expect(textOf(renderer)).toContain('Something went wrong.');
  fail = false;
  await press(renderer, 'favourites-retry');
  await press(renderer, 'favourites-more');
  expect(textOf(renderer)).toContain('Farm eggs');
  expect(textOf(renderer)).toContain('Broiler');
});

test('the product page shows whether it is saved and saves or removes it', async () => {
  let saved = false;
  const routes = base({
    'GET /customers/me/favourites': () => page(saved ? [fav('p1')] : []),
    'PUT /customers/me/favourites/p1': () => {
      saved = true;
      return { data: fav('p1'), requestId: 'r' };
    },
    'DELETE /customers/me/favourites/p1': () => {
      saved = false;
      return jsonResponse(204, null);
    },
    'GET /catalogue/products/p1': product('p1', 'Farm eggs', 'x'),
    'GET /catalogue/products': page([{ id: 'p1', name: { en: 'Farm eggs', hi: 'x' }, description: { en: 'd', hi: 'd' } }]),
  });
  const { renderer, server } = await renderApp({ store: memoryStore('REF-0'), routes });
  await press(renderer, 'product-p1');
  expect(textOf(renderer)).toContain('Save to favourites');
  await press(renderer, 'product-favourite');
  expect(calls(server, 'PUT /customers/me/favourites/p1')).toHaveLength(1);
  expect(textOf(renderer)).toContain('Saved in favourites. Tap to remove.');
  await press(renderer, 'product-favourite');
  expect(calls(server, 'DELETE /customers/me/favourites/p1')).toHaveLength(1);
  expect(textOf(renderer)).toContain('Save to favourites');
});

test('a refused save at the limit says so in words', async () => {
  const routes = base({
    'GET /customers/me/favourites': page([]),
    'PUT /customers/me/favourites/p1': jsonResponse(409, { code: 'FAVOURITES_LIMIT_REACHED' }),
    'GET /catalogue/products/p1': product('p1', 'Farm eggs', 'x'),
    'GET /catalogue/products': page([{ id: 'p1', name: { en: 'Farm eggs', hi: 'x' }, description: { en: 'd', hi: 'd' } }]),
  });
  const { renderer } = await renderApp({ store: memoryStore('REF-0'), routes });
  await press(renderer, 'product-p1');
  await press(renderer, 'product-favourite');
  expect(textOf(renderer)).toContain('at most 200 favourites');
});

test('the favourites page reads in Hindi, with the product name in Hindi', async () => {
  const routes = base({ 'GET /customers/me/favourites': page([fav('p1')]), 'GET /catalogue/products/p1': product('p1', 'Farm eggs', 'फार्म अंडे') });
  const { renderer } = await open(routes);
  await press(renderer, 'home-favourites');
  await act(() => renderer.root.findAll(n => n.props.accessibilityLabel === 'Switch language to हिन्दी' && typeof n.props.onPress === 'function').pop().props.onPress());
  expect(textOf(renderer)).toContain('पसंदीदा');
  expect(textOf(renderer)).toContain('फार्म अंडे');
});
