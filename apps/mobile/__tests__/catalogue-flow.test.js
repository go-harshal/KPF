import { act } from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { byTestId, jsonResponse, memoryStore, press, renderApp, textOf, type } from '../test-utils/harness.js';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

beforeEach(async () => {
  await AsyncStorage.clear();
});

const user = { id: 'u1', fullName: 'Asha Sharma', email: 'asha@example.in', status: 'ACTIVE', createdAt: 'x' };
const session = { data: { user, accessToken: 'ACC', refreshToken: 'REF-1', expiresInSeconds: 600 } };
const me = approved => ({ data: { ...user, requestedCustomerTypes: approved, approvedCustomerTypes: approved, addresses: [] } });
const page = items => ({ items, nextCursor: null, requestId: 'r' });
const EGGS = { id: 'p1', sku: 'EGG-30', name: { en: 'Farm eggs', hi: 'फार्म अंडे' }, description: { en: 'Tray of thirty', hi: 'तीस का ट्रे' }, unitCode: 'TRAY', variants: [] };
const BIRD = {
  id: 'p2',
  sku: 'BRD-1',
  name: { en: 'Live bird', hi: 'जीवित मुर्गा' },
  unitCode: 'BIRD',
  variants: [
    { id: 'v1', code: 'STD', name: { en: 'Standard', hi: 'सामान्य' } },
    { id: 'v2', code: 'LRG', name: { en: 'Large', hi: 'बड़ा' }, attributes: { Grade: 'A' }, attributesHi: { Grade: { name: 'ग्रेड', value: 'ए' } } },
  ],
};
const base = approved => ({
  'POST /auth/refresh': session,
  'GET /customers/me': me(approved),
  'GET /catalogue/categories': page([{ id: 'c1', code: 'EGGS', name: { en: 'Eggs', hi: 'अंडे' }, status: 'PUBLISHED' }]),
  'GET /catalogue/products': page([EGGS, BIRD]),
  'GET /catalogue/products/p1': { data: EGGS },
  'GET /catalogue/products/p2': { data: BIRD },
});

test('an approved account opens on the catalogue, asks the server for its one approved type, and search narrows the loaded list', async () => {
  const { renderer, server } = await renderApp({ store: memoryStore('REF-0'), routes: base(['TRADER']) });
  const text = textOf(renderer);
  expect(text).toContain('Product catalogue');
  expect(text).toContain('Farm eggs');
  expect(text).toContain('Live bird');
  const call = server.calls.find(c => c.key === 'GET /catalogue/products');
  expect(call.query).toContain('customerType=TRADER');
  expect(call.headers.authorization).toBe('Bearer ACC');
  // no price is asked for, or shown, on the list
  expect(server.calls.some(c => /price/.test(c.key))).toBe(false);
  expect(text).not.toContain('₹');
  await type(renderer, 'catalogue-search', 'eggs');
  expect(textOf(renderer)).toContain('Farm eggs');
  expect(textOf(renderer)).not.toContain('Live bird');
  await type(renderer, 'catalogue-search', 'zzz');
  expect(byTestId(renderer, 'catalogue-empty').length).toBeGreaterThan(0);
});

test('a category chosen on the list is sent to the server as a filter', async () => {
  const { renderer, server } = await renderApp({ store: memoryStore('REF-0'), routes: base(['TRADER']) });
  await press(renderer, 'category-c1');
  expect(server.calls.filter(c => c.key === 'GET /catalogue/products').pop().query).toContain('categoryId=c1');
});

test('with two approved types nothing is listed until the person chooses one', async () => {
  const { renderer, server } = await renderApp({ store: memoryStore('REF-0'), routes: base(['TRADER', 'CUSTOMER']) });
  expect(textOf(renderer)).toContain('Choose the account type');
  expect(server.calls.some(c => c.key === 'GET /catalogue/products')).toBe(false);
  expect(textOf(renderer)).not.toContain('Farm eggs');
});

test('an account with no approved type is told so and sees no products', async () => {
  const { renderer, server } = await renderApp({ store: memoryStore('REF-0'), routes: base([]) });
  expect(textOf(renderer)).toContain('No account type is approved yet');
  expect(server.calls.some(c => c.key === 'GET /catalogue/products')).toBe(false);
});

test('the product page asks the server for the price of the chosen option and quantity, and drops it when the choice changes', async () => {
  const routes = {
    ...base(['TRADER']),
    'GET /catalogue/products/p2/price': () => ({ data: { productId: 'p2', unitCode: 'BIRD', quantity: '2', unitPricePaise: 25050, lineTotalPaise: 50100, gstIncluded: true, currency: 'INR' } }),
  };
  const { renderer, server } = await renderApp({ store: memoryStore('REF-0'), routes });
  await press(renderer, 'product-p2');
  expect(textOf(renderer)).toContain('Live bird');
  // two options and none chosen: the price is not asked for
  await press(renderer, 'product-check-price');
  expect(textOf(renderer)).toContain('Choose a selling option first.');
  expect(server.calls.some(c => /price/.test(c.key))).toBe(false);
  await act(() => renderer.root.find(n => n.props.accessibilityLabel === 'Large' && n.props.accessibilityRole === 'radio').props.onPress());
  await type(renderer, 'product-quantity', '2');
  await press(renderer, 'product-check-price');
  const call = server.calls.find(c => c.key === 'GET /catalogue/products/p2/price');
  expect(call.query).toContain('variantId=v2');
  expect(textOf(renderer)).toContain('Grade: A'); // the chosen option's attributes, as typed (PRD 9.2)
  expect(call.query).toContain('quantity=2');
  expect(call.query).toContain('unitCode=BIRD');
  expect(call.query).toContain('customerType=TRADER');
  expect(textOf(renderer)).toContain('₹250.50');
  expect(textOf(renderer)).toContain('₹501.00');
  // changing the quantity removes the old price at once
  await type(renderer, 'product-quantity', '3');
  expect(textOf(renderer)).not.toContain('₹501.00');
  // the cart exists now: the page offers "Add to cart" and no longer says ordering is unavailable (cart-flow.test.js covers adding)
  expect(byTestId(renderer, 'product-add').length).toBeGreaterThan(0);
  expect(textOf(renderer)).not.toContain('Ordering is not available yet');
});

test('a bad quantity is refused before any call; "no price" is shown as contact-the-farm', async () => {
  const routes = {
    ...base(['TRADER']),
    'GET /catalogue/products/p1/price': () => jsonResponse(409, { code: 'PRICE_NOT_AVAILABLE' }),
  };
  const { renderer, server } = await renderApp({ store: memoryStore('REF-0'), routes });
  await press(renderer, 'product-p1');
  await type(renderer, 'product-quantity', '0');
  await press(renderer, 'product-check-price');
  expect(server.calls.some(c => /price/.test(c.key))).toBe(false);
  await type(renderer, 'product-quantity', '1');
  await press(renderer, 'product-check-price');
  expect(textOf(renderer)).toContain('There is no price for this item right now.');
  expect(textOf(renderer)).not.toContain('₹');
});

test('a product the server does not show to this account is reported as not available', async () => {
  const routes = { ...base(['TRADER']), 'GET /catalogue/products/p1': () => jsonResponse(404, { code: 'NOT_FOUND' }) };
  const { renderer } = await renderApp({ store: memoryStore('REF-0'), routes });
  await press(renderer, 'product-p1');
  expect(textOf(renderer)).toContain('This product is not available to you.');
});

test('product pictures come from the server with the sign-in, on the list and on the product page; a product without one has none', async () => {
  const withPicture = { ...EGGS, imageAssetIds: ['a'.repeat(24), 'b'.repeat(24)] };
  const routes = { ...base(['TRADER']), 'GET /catalogue/products': page([withPicture, BIRD]), 'GET /catalogue/products/p1': { data: withPicture } };
  const { renderer } = await renderApp({ store: memoryStore('REF-0'), routes });
  const source = byTestId(renderer, 'product-picture-p1')[0].props.source;
  expect(source.uri).toMatch(new RegExp(`/assets/${'a'.repeat(24)}/content$`));
  expect(source.headers.authorization).toBe('Bearer ACC');
  expect(byTestId(renderer, 'product-picture-p2')).toHaveLength(0);
  await press(renderer, 'product-p1');
  expect(byTestId(renderer, 'product-picture-1')[0].props.source.uri).toContain('b'.repeat(24));
});

test('the list and the product page say in words whether there is stock, and say nothing when the server did not', async () => {
  const eggs = { ...EGGS, availability: 'AVAILABLE' };
  const bird = { ...BIRD, availability: 'UNAVAILABLE' };
  const routes = { ...base(['TRADER']), 'GET /catalogue/products': page([eggs, bird]), 'GET /catalogue/products/p2': { data: BIRD } };
  const { renderer } = await renderApp({ store: memoryStore('REF-0'), routes });
  expect(byTestId(renderer, 'stock-p1').length).toBeGreaterThan(0);
  expect(textOf(renderer)).toContain('Available');
  expect(textOf(renderer)).toContain('Unavailable');
  await press(renderer, 'product-p2');
  expect(byTestId(renderer, 'product-stock')).toHaveLength(0);
});

test('a product that is shown but not taking orders says so and has no add button (D-0297)', async () => {
  const off = { ...EGGS, orderable: false };
  const routes = { ...base(['TRADER']), 'GET /catalogue/products': page([off]), 'GET /catalogue/products/p1': { data: off } };
  const { renderer } = await renderApp({ store: memoryStore('REF-0'), routes });
  await press(renderer, 'product-p1');
  expect(textOf(renderer)).toContain('This product is not taking orders right now.');
  expect(byTestId(renderer, 'product-add').length).toBe(0);
});
