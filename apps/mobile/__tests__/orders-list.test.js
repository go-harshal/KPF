import AsyncStorage from '@react-native-async-storage/async-storage';
import { byTestId, jsonResponse, memoryStore, press, renderApp, textOf } from '../test-utils/harness.js';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

beforeEach(async () => {
  await AsyncStorage.clear();
});

const user = { id: 'u1', fullName: 'Asha Sharma', email: 'asha@example.in', status: 'ACTIVE', createdAt: 'x' };
const session = { data: { user, accessToken: 'ACC', refreshToken: 'REF-1', expiresInSeconds: 600 } };
const A1 = { id: 'a1', addressLine1: 'Shop 4', villageCity: 'Dewas', pinCode: '455001', isDefault: true, isActive: true };
const order = (n, status, total, extra = {}) => ({
  id: `o${n}`, orderNumber: `KPF-ORD-0000000${n}`, status, totalPaise: total, subtotalPaise: total, discountPaise: 0, gstIncludedPaise: 0, currency: 'INR',
  customerId: 'u1', addressId: 'a1', pinCode: '455001', selectedCustomerType: 'TRADER', lines: [], createdAt: '2026-12-18T09:25:00.000Z', version: 1, ...extra,
});
const base = extra => ({
  'POST /auth/refresh': session,
  'GET /customers/me': { data: { ...user, requestedCustomerTypes: ['TRADER'], approvedCustomerTypes: ['TRADER'], addresses: [A1] } },
  'GET /catalogue/categories': { items: [], nextCursor: null, requestId: 'r' },
  'GET /catalogue/products': { items: [], nextCursor: null, requestId: 'r' },
  ...extra,
});

test('the list shows each order with its number, status and total, newest first; tapping opens that order', async () => {
  const routes = base({
    'GET /orders': { items: [order(2, 'PAYMENT_PENDING', 52000), order(1, 'CANCELLED', 20000)], nextCursor: null, requestId: 'r' },
    'GET /orders/o2': { data: order(2, 'PAYMENT_PENDING', 52000) },
  });
  const { renderer, server } = await renderApp({ store: memoryStore('REF-0'), routes });
  await press(renderer, 'catalogue-orders');
  const text = textOf(renderer);
  expect(text).toContain('My orders');
  expect(text).toContain('KPF-ORD-00000002');
  expect(text).toContain('Payment pending · ₹520.00');
  expect(text).toContain('Cancelled · ₹200.00');
  expect(text.indexOf('KPF-ORD-00000002')).toBeLessThan(text.indexOf('KPF-ORD-00000001'));
  expect(byTestId(renderer, 'orders-row-o2')[0].props.accessibilityLabel).toBe('KPF-ORD-00000002. Payment pending. ₹520.00');
  expect(server.calls.find(c => c.key === 'GET /orders').query).toContain('limit=25');
  await press(renderer, 'orders-row-o2');
  expect(textOf(renderer)).toContain('Order status');
});

test('an empty list says so; a failure is explained with a way to try again', async () => {
  let fail = true;
  const routes = base({ 'GET /orders': () => (fail ? jsonResponse(500, { code: 'INTERNAL' }) : { items: [], nextCursor: null, requestId: 'r' }) });
  const { renderer } = await renderApp({ store: memoryStore('REF-0'), routes });
  await press(renderer, 'catalogue-orders');
  expect(textOf(renderer)).toContain('Something went wrong. Please try again.');
  fail = false;
  await press(renderer, 'orders-retry');
  expect(textOf(renderer)).toContain('You have not placed an order yet.');
});

test('older orders load on request with the cursor the server gave, and are added below', async () => {
  const routes = base({
    'GET /orders': ({ query }) =>
      query.includes('cursor=c1')
        ? { items: [order(1, 'COMPLETED', 20000)], nextCursor: null, requestId: 'r' }
        : { items: [order(2, 'PENDING_APPROVAL', 52000)], nextCursor: 'c1', requestId: 'r' },
  });
  const { renderer, server } = await renderApp({ store: memoryStore('REF-0'), routes });
  await press(renderer, 'catalogue-orders');
  expect(textOf(renderer)).not.toContain('KPF-ORD-00000001');
  await press(renderer, 'orders-more');
  expect(server.calls.filter(c => c.key === 'GET /orders').pop().query).toContain('cursor=c1');
  expect(textOf(renderer)).toContain('KPF-ORD-00000002');
  expect(textOf(renderer)).toContain('KPF-ORD-00000001');
  expect(byTestId(renderer, 'orders-more')).toHaveLength(0);
});

test('coming back to the list reads it again, so a changed status shows', async () => {
  let status = 'PENDING_APPROVAL';
  const routes = base({
    'GET /orders': () => ({ items: [order(1, status, 20000)], nextCursor: null, requestId: 'r' }),
    'GET /orders/o1': () => ({ data: order(1, status, 20000) }),
  });
  const { renderer } = await renderApp({ store: memoryStore('REF-0'), routes });
  await press(renderer, 'catalogue-orders');
  expect(textOf(renderer)).toContain('Pending approval');
  await press(renderer, 'orders-row-o1');
  status = 'REJECTED';
  await press(renderer, 'order-back');
  expect(textOf(renderer)).toContain('Rejected');
});

test('the list reads in Hindi', async () => {
  const routes = base({ 'GET /orders': { items: [order(1, 'PENDING_APPROVAL', 20000)], nextCursor: null, requestId: 'r' } });
  const { renderer } = await renderApp({ store: memoryStore('REF-0'), routes });
  await press(renderer, 'catalogue-orders');
  const { act } = require('react-test-renderer');
  await act(() =>
    renderer.root.findAll(n => n.props.accessibilityLabel === 'Switch language to हिन्दी' && typeof n.props.onPress === 'function').pop().props.onPress(),
  );
  expect(textOf(renderer)).toContain('मेरे ऑर्डर');
  expect(textOf(renderer)).toContain('स्वीकृति की प्रतीक्षा');
});
