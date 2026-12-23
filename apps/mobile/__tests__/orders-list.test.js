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
  ...(status === 'PAYMENT_PENDING' ? { priceHash: 'b'.repeat(64) } : {}),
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

const ready = (extra = {}) => order(1, 'READY_FOR_PICKUP', 20000, { version: 5, ...extra });
const goOrder = async routes => {
  const app = await renderApp({ store: memoryStore('REF-0'), routes: base({ 'GET /orders': { items: [ready()], nextCursor: null, requestId: 'r' }, ...routes }) });
  await press(app.renderer, 'home-orders');
  await press(app.renderer, 'orders-row-o1');
  return app;
};

test('a ready order can be marked collected after one confirmation; the version and a key are sent once', async () => {
  const { renderer, server } = await goOrder({
    'GET /orders/o1': { data: ready() },
    'POST /orders/o1/collected': { data: ready({ status: 'COLLECTED', version: 6 }) },
  });
  expect(byTestId(renderer, 'order-collect-confirm')).toHaveLength(0);
  await press(renderer, 'order-collect');
  expect(textOf(renderer)).toContain('Confirm only if you have already collected');
  expect(server.calls.filter(c => c.key === 'POST /orders/o1/collected')).toHaveLength(0);
  await press(renderer, 'order-collect-confirm');
  const sent = server.calls.filter(c => c.key === 'POST /orders/o1/collected');
  expect(sent).toHaveLength(1);
  expect(sent[0].body).toEqual({ expectedVersion: 5 });
  expect(sent[0].headers['idempotency-key']).toBeTruthy();
  expect(textOf(renderer)).toContain('Your order is marked as collected.');
  expect(byTestId(renderer, 'order-collect')).toHaveLength(0);
});

test('"Not yet" closes the question and sends nothing; other statuses show no collect button', async () => {
  const { renderer, server } = await goOrder({ 'GET /orders/o1': { data: ready() } });
  await press(renderer, 'order-collect');
  await press(renderer, 'order-collect-not');
  expect(byTestId(renderer, 'order-collect-confirm')).toHaveLength(0);
  expect(server.calls.filter(c => c.key === 'POST /orders/o1/collected')).toHaveLength(0);
  const other = await goOrder({ 'GET /orders/o1': { data: order(1, 'PROCESSING', 20000) } });
  expect(byTestId(other.renderer, 'order-collect')).toHaveLength(0);
});

test('a refused collect (the order moved on) is explained and the order is read again; a retry after no connection reuses the key', async () => {
  let n = 0;
  const { renderer, server } = await goOrder({
    'GET /orders/o1': { data: ready() },
    'POST /orders/o1/collected': () => (++n === 1 ? jsonResponse(0, null) : jsonResponse(409, { code: 'ORDER_STATUS_NOT_ALLOWED' })),
  });
  await press(renderer, 'order-collect');
  await press(renderer, 'order-collect-confirm');
  expect(textOf(renderer)).toContain('There is no connection.');
  const reads = server.calls.filter(c => c.key === 'GET /orders/o1').length;
  await press(renderer, 'order-collect-confirm');
  const sent = server.calls.filter(c => c.key === 'POST /orders/o1/collected');
  expect(sent[0].headers['idempotency-key']).toBe(sent[1].headers['idempotency-key']);
  expect(textOf(renderer)).toContain('This order has moved on');
  expect(server.calls.filter(c => c.key === 'GET /orders/o1').length).toBe(reads + 1);
});

test('P1-552 pulling the orders list down reads it again and shows the changed status without blanking the list first', async () => {
  const { act } = require('react-test-renderer');
  let status = 'PENDING_APPROVAL';
  const routes = base({ 'GET /orders': () => ({ items: [order(1, status, 20000)], nextCursor: null, requestId: 'r' }) });
  const { renderer, server } = await renderApp({ store: memoryStore('REF-0'), routes });
  await press(renderer, 'catalogue-orders');
  expect(textOf(renderer)).toContain('Pending approval');
  const before = server.calls.filter(c => c.key === 'GET /orders').length;
  status = 'CONFIRMED';
  const control = renderer.root.findAll(n => n.props.testID === 'screen-refresh' && typeof n.props.onRefresh === 'function')[0];
  let pending;
  await act(async () => {
    pending = control.props.onRefresh();
  });
  expect(textOf(renderer)).toContain('KPF-ORD-00000001'); // the list stayed on screen while it was read
  await act(async () => pending);
  expect(server.calls.filter(c => c.key === 'GET /orders').length).toBe(before + 1);
  expect(textOf(renderer)).toContain('Approved, new total to accept');
});

const L = (productId, quantity, extra = {}) => ({ productId, quantity, unitCode: 'KG', ...extra });
const againApp = async ({ status = 'COLLECTED', cart = null, lines, put = ({ body }) => ({ data: { id: 'c1', ...body, priceVersion: 2 } }) } = {}) => {
  const o = order(1, status, 20000, { lines: lines ?? [L('p1', '5'), L('p2', '2', { variantId: 'v1' })] });
  return goOrder({
    'GET /orders': { items: [o], nextCursor: null, requestId: 'r' },
    'GET /orders/o1': { data: o },
    'GET /cart': cart ? { data: cart } : jsonResponse(404, { code: 'NOT_FOUND' }),
    'PUT /cart': put,
  });
};

test('P1-555 "Order these items again" puts every line of a finished order in the cart, at the default address and the order type', async () => {
  const { renderer, server } = await againApp();
  await press(renderer, 'order-again');
  const put = server.calls.filter(c => c.key === 'PUT /cart');
  expect(put).toHaveLength(1);
  expect(put[0].body).toMatchObject({ addressId: 'a1', selectedCustomerType: 'TRADER', lines: [L('p1', '5'), L('p2', '2', { variantId: 'v1' })] });
  expect(textOf(renderer)).toContain('These items are in your cart');
});

test('P1-556 the items are added to a cart that already has lines (quantities of the same item add up); a cart for another type refuses and nothing is saved', async () => {
  const cart = { id: 'c1', addressId: 'a1', selectedCustomerType: 'TRADER', lines: [L('p1', '1')], couponCodes: ['SAVE5'], priceVersion: 4 };
  const first = await againApp({ cart });
  await press(first.renderer, 'order-again');
  const put = first.server.calls.filter(c => c.key === 'PUT /cart')[0].body;
  expect(put.lines).toEqual([L('p1', '6'), L('p2', '2', { variantId: 'v1' })]);
  expect(put.couponCodes).toEqual(['SAVE5']);
  expect(put.expectedVersion).toBe(4);
  const other = await againApp({ cart: { ...cart, selectedCustomerType: 'RESTAURANT' } });
  await press(other.renderer, 'order-again');
  expect(other.server.calls.filter(c => c.key === 'PUT /cart')).toHaveLength(0);
  expect(byTestId(other.renderer, 'order-again-problem')).not.toHaveLength(0);
});

test('P1-557 a refused save is explained, and the button shows only for finished orders that have lines', async () => {
  const refused = await againApp({ put: () => jsonResponse(409, { code: 'ADDRESS_NOT_AVAILABLE' }) });
  await press(refused.renderer, 'order-again');
  expect(byTestId(refused.renderer, 'order-again-problem')).not.toHaveLength(0);
  expect(textOf(refused.renderer)).not.toContain('These items are in your cart');
  for (const status of ['PENDING_APPROVAL', 'PROCESSING', 'READY_FOR_PICKUP']) {
    const app = await againApp({ status });
    expect(byTestId(app.renderer, 'order-again')).toHaveLength(0);
  }
  for (const status of ['COMPLETED', 'REJECTED', 'CANCELLED']) {
    const app = await againApp({ status });
    expect(byTestId(app.renderer, 'order-again')).not.toHaveLength(0);
  }
});

test('P1-558 the filter row asks the server for one status and says so when none match; All shows everything again', async () => {
  const routes = base({
    'GET /orders': ({ query }) =>
      query.includes('status=READY_FOR_PICKUP')
        ? { items: [order(2, 'READY_FOR_PICKUP', 52000)], nextCursor: null, requestId: 'r' }
        : query.includes('status=COLLECTED')
          ? { items: [], nextCursor: null, requestId: 'r' }
          : { items: [order(1, 'PENDING_APPROVAL', 20000), order(2, 'READY_FOR_PICKUP', 52000)], nextCursor: null, requestId: 'r' },
  });
  const { renderer, server } = await renderApp({ store: memoryStore('REF-0'), routes });
  await press(renderer, 'catalogue-orders');
  expect(textOf(renderer)).toContain('KPF-ORD-00000001');
  expect(byTestId(renderer, 'orders-filter-all')[0].props.accessibilityState.selected).toBe(true);
  await press(renderer, 'orders-filter-READY_FOR_PICKUP');
  const last = () => server.calls.filter(c => c.key === 'GET /orders').pop().query;
  expect(last()).toContain('status=READY_FOR_PICKUP');
  expect(textOf(renderer)).not.toContain('KPF-ORD-00000001');
  expect(textOf(renderer)).toContain('KPF-ORD-00000002');
  await press(renderer, 'orders-filter-COLLECTED');
  expect(textOf(renderer)).toContain('No orders with this status.');
  await press(renderer, 'orders-filter-all');
  expect(last()).not.toContain('status=');
  expect(textOf(renderer)).toContain('KPF-ORD-00000001');
});

describe('cash the farm recorded', () => {
  const owing = order(1, 'PAYMENT_PENDING', 68500, {
    version: 3,
    paymentStatus: 'CASH_AWAITING_CONFIRMATION',
    cashConfirmation: { id: 'c1', amountPaise: 68500 },
  });
  const paid = order(1, 'PROCESSING', 68500, { version: 4, paymentStatus: 'CAPTURED' });
  const open = async (answer) => {
    let now = owing;
    const app = await renderApp({
      store: memoryStore('REF-0'),
      routes: base({
        'GET /orders': { items: [owing], nextCursor: null, requestId: 'r' },
        'GET /orders/o1': () => ({ data: now }),
        'POST /cash-collections/c1/customer-confirmation': ({ body }) => {
          if (answer) return answer();
          now = body.confirmed ? paid : order(1, 'PAYMENT_PENDING', 68500, { version: 4 });
          return { data: { id: 'c1', status: body.confirmed ? 'APPROVED' : 'DISPUTED', amountPaise: 68500 } };
        },
      }),
    });
    await press(app.renderer, 'home-orders');
    await press(app.renderer, 'orders-row-o1');
    return app;
  };
  const sent = server => server.calls.filter(c => c.key === 'POST /cash-collections/c1/customer-confirmation');

  test('cash taken by the farm representative waits for approval after "Yes": no paying or cancelling meanwhile', async () => {
    const held = order(1, 'PAYMENT_PENDING', 68500, { version: 4, paymentStatus: 'CASH_PENDING_APPROVAL' });
    let now = owing;
    const app = await renderApp({
      store: memoryStore('REF-0'),
      routes: base({
        'GET /orders': { items: [owing], nextCursor: null, requestId: 'r' },
        'GET /orders/o1': () => ({ data: now }),
        'POST /cash-collections/c1/customer-confirmation': () => {
          now = held;
          return { data: { id: 'c1', status: 'PENDING_APPROVAL', approvalMode: 'APPROVER_REQUIRED', amountPaise: 68500 } };
        },
      }),
    });
    await press(app.renderer, 'home-orders');
    await press(app.renderer, 'orders-row-o1');
    await press(app.renderer, 'order-cash-yes');
    await press(app.renderer, 'order-cash-send');
    expect(textOf(app.renderer)).toContain('checks and approves this cash payment');
    expect(textOf(app.renderer)).toContain('waiting for the farm to approve it');
    expect(byTestId(app.renderer, 'order-pay')).toHaveLength(0);
    expect(byTestId(app.renderer, 'order-cancel')).toHaveLength(0);
  });

  test('"Yes" asks once more, sends the amount with a key, and shows the order moving on', async () => {
    const { renderer, server } = await open();
    expect(textOf(renderer)).toContain('₹685.00 in cash');
    expect(byTestId(renderer, 'order-cancel')).toHaveLength(0);
    expect(byTestId(renderer, 'order-pay')).toHaveLength(0);
    await press(renderer, 'order-cash-yes');
    expect(textOf(renderer)).toContain('Confirm only if you handed ₹685.00');
    expect(sent(server)).toHaveLength(0);
    await press(renderer, 'order-cash-send');
    expect(sent(server)).toHaveLength(1);
    expect(sent(server)[0].body).toEqual({ confirmed: true, amountPaise: 68500 });
    expect(sent(server)[0].headers['idempotency-key']).toBeTruthy();
    expect(textOf(renderer)).toContain('Your cash payment is confirmed.');
    expect(byTestId(renderer, 'order-cash')).toHaveLength(0);
  });

  test('"No" is sent as not paid and the order stays waiting for payment; "Go back" sends nothing', async () => {
    const { renderer, server } = await open();
    await press(renderer, 'order-cash-no');
    await press(renderer, 'order-cash-back');
    expect(sent(server)).toHaveLength(0);
    await press(renderer, 'order-cash-no');
    await press(renderer, 'order-cash-send');
    expect(sent(server)[0].body).toEqual({ confirmed: false, amountPaise: 68500 });
    expect(textOf(renderer)).toContain('still waiting for payment');
    expect(byTestId(renderer, 'order-pay').length).toBeGreaterThan(0);
  });

  test('after no connection the same key is sent again', async () => {
    let n = 0;
    const { renderer, server } = await open(() => (++n === 1 ? jsonResponse(0, null) : jsonResponse(409, { code: 'CASH_NOT_AWAITING' })));
    await press(renderer, 'order-cash-yes');
    await press(renderer, 'order-cash-send');
    await press(renderer, 'order-cash-send');
    expect(sent(server)).toHaveLength(2);
    expect(sent(server)[1].headers['idempotency-key']).toBe(sent(server)[0].headers['idempotency-key']);
    expect(textOf(renderer)).toContain('This order has moved on');
  });
});
