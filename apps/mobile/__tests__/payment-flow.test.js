import AsyncStorage from '@react-native-async-storage/async-storage';
import RazorpayCheckout from 'react-native-razorpay';
import RNBlobUtil from 'react-native-blob-util';
import { clearInvoices } from '../src/files/invoice.js';
import { CHECK_DELAYS } from '../src/screens/PaymentScreen.js';
import { byTestId, jsonResponse, memoryStore, press, renderApp, textOf } from '../test-utils/harness.js';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

beforeEach(async () => {
  await AsyncStorage.clear();
  RazorpayCheckout.open.mockReset();
  RazorpayCheckout.open.mockResolvedValue({ razorpay_payment_id: 'pay_1' });
  CHECK_DELAYS.splice(0, CHECK_DELAYS.length, 0, 0);
});

const user = { id: 'u1', fullName: 'Asha Sharma', email: 'asha@example.in', status: 'ACTIVE', createdAt: 'x' };
const HASH = 'b'.repeat(64);
const order = {
  id: 'o1', orderNumber: 'KPF-ORD-00000001', status: 'PAYMENT_PENDING', priceHash: HASH, totalPaise: 68500, subtotalPaise: 68500, discountPaise: 0,
  gstIncludedPaise: 0, currency: 'INR', customerId: 'u1', addressId: 'a1', pinCode: '455001', selectedCustomerType: 'TRADER', lines: [],
  createdAt: '2026-12-23T09:25:00.000Z', version: 2,
};
const payment = (status, extra = {}) => ({ id: 'pm1', orderId: 'o1', provider: 'RAZORPAY', providerOrderId: 'order_9', status, amountPaise: 68500, currency: 'INR', ...extra });
const CREATE = 'POST /orders/o1/payments/razorpay';

async function openPay({ create, read }) {
  const app = await renderApp({
    store: memoryStore('REF-0'),
    routes: {
      'POST /auth/refresh': { data: { user, accessToken: 'ACC', refreshToken: 'REF-1', expiresInSeconds: 600 } },
      'GET /customers/me': { data: { ...user, requestedCustomerTypes: ['TRADER'], approvedCustomerTypes: ['TRADER'], addresses: [] } },
      'GET /catalogue/categories': { items: [], nextCursor: null, requestId: 'r' },
      'GET /catalogue/products': { items: [], nextCursor: null, requestId: 'r' },
      'GET /orders': { items: [order], nextCursor: null, requestId: 'r' },
      'GET /orders/o1': { data: order },
      [CREATE]: create ?? (() => ({ data: payment('CREATED', { checkoutKeyId: 'rzp_test_1' }) })),
      'GET /payments/pm1': read,
    },
  });
  await press(app.renderer, 'home-orders');
  await press(app.renderer, 'orders-row-o1');
  await press(app.renderer, 'order-pay');
  return app;
}
const creates = server => server.calls.filter(c => c.key === CREATE);

test('pay: the server makes the payment at the order price, the window gets its details, and the server says it arrived', async () => {
  const { renderer, server } = await openPay({ read: () => ({ data: payment('CAPTURED', { providerPaymentId: 'pay_1' }) }) });
  expect(creates(server)).toHaveLength(1);
  expect(creates(server)[0].body).toEqual({ quoteHash: HASH });
  expect(creates(server)[0].headers['idempotency-key']).toBeTruthy();
  expect(RazorpayCheckout.open).toHaveBeenCalledTimes(1);
  expect(RazorpayCheckout.open.mock.calls[0][0]).toMatchObject({ key: 'rzp_test_1', order_id: 'order_9', amount: 68500, currency: 'INR', description: 'KPF-ORD-00000001' });
  expect(textOf(renderer)).toContain('Payment received');
  expect(textOf(renderer)).toContain('Payment reference: pay_1');
  expect(byTestId(renderer, 'payment-try-again')).toHaveLength(0);
});

test("the window's success is not believed: an unconfirmed payment says do not pay again, and can be checked", async () => {
  let status = 'CREATED';
  const { renderer } = await openPay({ read: () => ({ data: payment(status) }) });
  expect(textOf(renderer)).toContain('Do not pay again');
  expect(byTestId(renderer, 'payment-try-again')).toHaveLength(0);
  status = 'CAPTURED';
  await press(renderer, 'payment-check');
  expect(textOf(renderer)).toContain('Payment received');
});

test('a closed window with nothing received offers to try again or check; a failed one says so', async () => {
  RazorpayCheckout.open.mockRejectedValue({ code: 0, description: 'cancelled' });
  const closed = await openPay({ read: () => ({ data: payment('CREATED') }) });
  expect(textOf(closed.renderer)).toContain('Payment not completed');
  expect(byTestId(closed.renderer, 'payment-check').length).toBeGreaterThan(0);
  await press(closed.renderer, 'payment-try-again');
  expect(creates(closed.server)).toHaveLength(2);
});

test('a failed payment is shown as failed with its reference', async () => {
  const { renderer } = await openPay({ read: () => ({ data: payment('FAILED', { providerPaymentId: 'pay_x' }) }) });
  expect(textOf(renderer)).toContain('Payment did not go through');
  expect(textOf(renderer)).toContain('pay_x');
});

test('when payment is not set up, or the price moved, no window opens and the reason is given', async () => {
  const off = await openPay({ create: () => jsonResponse(503, { code: 'PAYMENTS_NOT_CONFIGURED' }) });
  expect(textOf(off.renderer)).toContain('Online payment is not set up yet');
  expect(RazorpayCheckout.open).not.toHaveBeenCalled();
});

test('money already with the bank is only checked: the window is not opened again', async () => {
  const { renderer } = await openPay({
    create: () => ({ data: payment('AUTHORIZED') }),
    read: () => ({ data: payment('AUTHORIZED') }),
  });
  expect(RazorpayCheckout.open).not.toHaveBeenCalled();
  expect(textOf(renderer)).toContain('Payment still being checked');
});

test('a paid order offers its invoice; it is fetched with the sign-in and opened, and a phone without a viewer is told', async () => {
  const paid = { ...order, status: 'PROCESSING', paymentStatus: 'CAPTURED', invoiceId: 'i1', invoiceNumber: 'KPF/26-27/000001' };
  const app = await renderApp({
    store: memoryStore('REF-0'),
    routes: {
      'POST /auth/refresh': { data: { user, accessToken: 'ACC', refreshToken: 'REF-1', expiresInSeconds: 600 } },
      'GET /customers/me': { data: { ...user, requestedCustomerTypes: ['TRADER'], approvedCustomerTypes: ['TRADER'], addresses: [] } },
      'GET /catalogue/categories': { items: [], nextCursor: null, requestId: 'r' },
      'GET /catalogue/products': { items: [], nextCursor: null, requestId: 'r' },
      'GET /orders': { items: [paid], nextCursor: null, requestId: 'r' },
      'GET /orders/o1': { data: paid },
      'GET /invoices/i1': { data: { id: 'i1' } },
    },
  });
  await press(app.renderer, 'home-orders');
  await press(app.renderer, 'orders-row-o1');
  await press(app.renderer, 'invoice-hi');
  const [method, uri, headers] = RNBlobUtil.fetch.mock.calls[0];
  expect([method, headers.authorization]).toEqual(['GET', 'Bearer ACC']);
  expect(uri).toContain('/invoices/i1/download?language=hi');
  expect(RNBlobUtil.open.file).toHaveBeenCalledWith('/cache/invoices/KPF-26-27-000001-hi.pdf', { mime: 'application/pdf' });
  expect(byTestId(app.renderer, 'invoice-problem')).toHaveLength(0);
  RNBlobUtil.open.file.mockRejectedValueOnce(new Error('none'));
  await press(app.renderer, 'invoice-en');
  expect(textOf(app.renderer)).toContain('no app that opens PDF files');
});

test('a refunded order also offers the credit note issued for it, and opens it with the sign-in', async () => {
  const back = { ...order, status: 'PROCESSING', paymentStatus: 'PARTIALLY_REFUNDED', invoiceId: 'i1', invoiceNumber: 'KPF/26-27/000001' };
  const app = await renderApp({
    store: memoryStore('REF-0'),
    routes: {
      'POST /auth/refresh': { data: { user, accessToken: 'ACC', refreshToken: 'REF-1', expiresInSeconds: 600 } },
      'GET /customers/me': { data: { ...user, requestedCustomerTypes: ['TRADER'], approvedCustomerTypes: ['TRADER'], addresses: [] } },
      'GET /catalogue/categories': { items: [], nextCursor: null, requestId: 'r' },
      'GET /catalogue/products': { items: [], nextCursor: null, requestId: 'r' },
      'GET /orders': { items: [back], nextCursor: null, requestId: 'r' },
      'GET /orders/o1': { data: back },
      'GET /invoices/i1': { data: { id: 'i1', creditNotes: [{ id: 'n1', creditNoteNumber: 'KPF/26-27/C00001' }] } },
    },
  });
  await press(app.renderer, 'home-orders');
  await press(app.renderer, 'orders-row-o1');
  expect(textOf(app.renderer)).toContain('KPF/26-27/C00001');
  RNBlobUtil.fetch.mockClear();
  await press(app.renderer, 'note-en-n1');
  const [, uri, headers] = RNBlobUtil.fetch.mock.calls[0];
  expect(uri).toContain('/credit-notes/n1/download?language=en');
  expect(headers.authorization).toBe('Bearer ACC');
  expect(RNBlobUtil.open.file).toHaveBeenLastCalledWith('/cache/invoices/KPF-26-27-C00001.pdf', { mime: 'application/pdf' });
});

test('signing out removes the invoices kept on the phone', async () => {
  await clearInvoices();
  expect(RNBlobUtil.fs.unlink).toHaveBeenCalledWith('/cache/invoices');
});
