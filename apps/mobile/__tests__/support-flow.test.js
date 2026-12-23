import { act } from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { byTestId, jsonResponse, memoryStore, press, pressLabel, renderApp, textOf, type } from '../test-utils/harness.js';
import { checkRequest, requestBody, supportFailure, ticketStatusKey } from '../src/support/rules.js';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

beforeEach(async () => {
  await AsyncStorage.clear();
});

const user = { id: 'u1', fullName: 'Asha Sharma', email: 'asha@example.in', status: 'ACTIVE', createdAt: 'x' };
const session = { data: { user, accessToken: 'ACC', refreshToken: 'REF-1', expiresInSeconds: 600 } };
const A1 = { id: 'a1', addressLine1: 'Shop 4', villageCity: 'Dewas', pinCode: '455001', isDefault: true, isActive: true };
const page = (items, nextCursor = null) => ({ items, nextCursor, requestId: 'r' });
const T1 = { id: 't1', title: 'Wrong weight delivered', description: 'The order weighed less than shown.', category: 'Order issue', status: 'ASSIGNED', priority: 'NORMAL', createdAt: '2026-12-18T10:00:00Z', updatedAt: '2026-12-19T10:00:00Z' };
const G1 = { id: 'g1', referenceNumber: 'GRV-00000001', title: 'Spoiled goods', description: 'The goods were spoiled.', status: 'ACKNOWLEDGED', createdAt: '2026-12-17T10:00:00Z', acknowledgedAt: '2026-12-18T10:00:00Z', dueAt: '2026-12-30T10:00:00Z', version: 2 };
const base = extra => ({
  'POST /auth/refresh': session,
  'GET /customers/me': { data: { ...user, requestedCustomerTypes: ['TRADER'], approvedCustomerTypes: ['TRADER'], addresses: [A1] } },
  'GET /ads/active': jsonResponse(404, { code: 'NOT_FOUND' }),
  'GET /catalogue/categories': page([]),
  'GET /notifications': page([]),
  'GET /orders': page([{ id: 'o1', orderNumber: 'KPF-2026-0001', status: 'NEW', totalPaise: 1000 }]),
  ...extra,
});
const open = async routes => renderApp({ store: memoryStore('REF-0'), routes, enterCatalogue: false });
const calls = (server, key) => server.calls.filter(c => c.key === key);
const choose = async (renderer, label) => {
  const n = renderer.root.findAll(x => x.props.accessibilityLabel === label && typeof x.props.onPress === 'function').pop();
  await act(async () => n.props.onPress());
};
const goForm = async routes => {
  const app = await open(base(routes));
  await press(app.renderer, 'home-support');
  await press(app.renderer, 'support-new');
  return app;
};

test('rules: text length checks, request body, refusals and ticket statuses', () => {
  expect(checkRequest({ title: 'abcd', description: 'short' })).toEqual({ title: 'SUBJECT_TOO_SHORT', description: 'DETAILS_TOO_SHORT' });
  expect(checkRequest({ title: '  abcde  ', description: '0123456789' })).toEqual({});
  expect(checkRequest({ title: 'x'.repeat(161), description: 'y'.repeat(5001) })).toEqual({ title: 'SUBJECT_TOO_LONG', description: 'DETAILS_TOO_LONG' });
  expect(requestBody({ title: ' Hello there ', description: ' Describe it well ', category: 'Other', orderId: '' })).toEqual({ title: 'Hello there', description: 'Describe it well', category: 'Other', priority: 'NORMAL' });
  expect(requestBody({ title: 'abcde', description: '0123456789', category: 'Other', orderId: 'o1' }).orderId).toBe('o1');
  expect(supportFailure(409, 'TOO_MANY_OPEN_TICKETS')).toBe('sup_err_tooMany');
  expect(supportFailure(409, 'TOO_MANY_OPEN_GRIEVANCES')).toBe('sup_err_tooMany');
  expect(supportFailure(409, 'TICKET_RESOLVED')).toBe('sup_err_resolved');
  expect(supportFailure(409, 'TICKET_THREAD_FULL')).toBe('sup_err_full');
  expect(supportFailure(422, 'VALIDATION_ERROR', [{ path: 'orderId', message: 'ORDER_NOT_FOUND' }])).toBe('sup_err_order');
  expect(supportFailure(0)).toBe('cart_err_network');
  expect(ticketStatusKey('NEW')).toBe('sup_ts_NEW');
  expect(ticketStatusKey('SOMETHING_NEW')).toBeNull();
});

test('the support page lists tickets and complaints, each with its status; both are read from the server', async () => {
  const { renderer } = await open(base({ 'GET /tickets': page([T1]), 'GET /customers/me/grievances': page([G1]) }));
  await press(renderer, 'home-support');
  const text = textOf(renderer);
  expect(text).toContain('Wrong weight delivered');
  expect(text).toContain('With our team');
  expect(text).toContain('GRV-00000001');
  expect(text).toContain('Acknowledged');
  expect(byTestId(renderer, 'grievance-g1')[0].props.accessibilityLabel).toContain('Reply due 2026-12-30');
});

test('an unknown ticket status is shown as the server sent it; empty lists say so', async () => {
  const odd = await open(base({ 'GET /tickets': page([{ ...T1, status: 'WAITING_ON_FARM' }]), 'GET /customers/me/grievances': page([]) }));
  await press(odd.renderer, 'home-support');
  expect(textOf(odd.renderer)).toContain('WAITING_ON_FARM');
  expect(textOf(odd.renderer)).toContain('You have no formal complaints.');
  const none = await open(base({ 'GET /tickets': page([]), 'GET /customers/me/grievances': page([]) }));
  await press(none.renderer, 'home-support');
  expect(textOf(none.renderer)).toContain('You have no help requests.');
});

test('one list failing shows a retry and still shows the other list', async () => {
  const routes = base({ 'GET /tickets': jsonResponse(500, { code: 'INTERNAL' }), 'GET /customers/me/grievances': page([G1]) });
  const { renderer } = await open(routes);
  await press(renderer, 'home-support');
  expect(textOf(renderer)).toContain('Something went wrong. Please try again.');
  expect(textOf(renderer)).toContain('GRV-00000001');
  expect(byTestId(renderer, 'support-retry').length).toBeGreaterThan(0);
});

test('more tickets are read with the cursor and added to the list', async () => {
  const routes = base({
    'GET /tickets': ({ query }) => (query.includes('cursor=c1') ? page([{ ...T1, id: 't2', title: 'Second request here' }]) : page([T1], 'c1')),
    'GET /customers/me/grievances': page([]),
  });
  const { renderer } = await open(routes);
  await press(renderer, 'home-support');
  await press(renderer, 'support-more-tickets');
  expect(textOf(renderer)).toContain('Wrong weight delivered');
  expect(textOf(renderer)).toContain('Second request here');
});

test('the form checks the text before sending; nothing is sent while it is short', async () => {
  const { renderer, server } = await goForm({ 'GET /tickets': page([]), 'GET /customers/me/grievances': page([]) });
  await press(renderer, 'supportform-submit');
  expect(textOf(renderer)).toContain('The subject needs at least 5 characters.');
  expect(textOf(renderer)).toContain('The description needs at least 10 characters.');
  expect(calls(server, 'POST /tickets')).toHaveLength(0);
});

test('a help request is sent as a ticket with a key and the chosen order, then its page opens', async () => {
  const routes = {
    'GET /tickets': page([]),
    'GET /customers/me/grievances': page([]),
    'POST /tickets': jsonResponse(201, { data: T1, requestId: 'r' }),
    'GET /tickets/t1': { data: { ticket: T1, messages: [] } },
  };
  const { renderer, server } = await goForm(routes);
  await type(renderer, 'supportform-title', 'Wrong weight delivered');
  await type(renderer, 'supportform-description', 'The order weighed less than shown.');
  await choose(renderer, 'Product question');
  await press(renderer, 'supportform-submit');
  const sent = calls(server, 'POST /tickets');
  expect(sent).toHaveLength(1);
  expect(sent[0].body).toEqual({ title: 'Wrong weight delivered', description: 'The order weighed less than shown.', category: 'Product question', priority: 'NORMAL' });
  expect(sent[0].headers['idempotency-key']).toBeTruthy();
  expect(textOf(renderer)).toContain('Your request has been sent.');
  expect(textOf(renderer)).toContain('Wrong weight delivered');
});

test('a formal complaint goes to the grievance operation and shows its reference number', async () => {
  const routes = {
    'GET /tickets': page([]),
    'GET /customers/me/grievances': page([]),
    'POST /customers/me/grievances': { data: G1, requestId: 'r' },
    'GET /customers/me/grievances/g1': { data: G1 },
  };
  const { renderer, server } = await goForm(routes);
  await choose(renderer, 'Formal complaint');
  expect(textOf(renderer)).toContain('recorded with a reference number');
  await type(renderer, 'supportform-title', 'Spoiled goods');
  await type(renderer, 'supportform-description', 'The goods were spoiled.');
  await press(renderer, 'supportform-submit');
  expect(calls(server, 'POST /customers/me/grievances')).toHaveLength(1);
  expect(calls(server, 'POST /tickets')).toHaveLength(0);
  expect(textOf(renderer)).toContain('Your reference number is GRV-00000001.');
  expect(textOf(renderer)).toContain('Reply due: 2026-12-30');
});

test('a repeat after a refused send reuses the same key; changing the text makes a new one', async () => {
  let n = 0;
  const routes = {
    'GET /tickets': page([]),
    'GET /customers/me/grievances': page([]),
    'POST /tickets': () => (++n === 1 ? jsonResponse(500, { code: 'INTERNAL' }) : jsonResponse(409, { code: 'TOO_MANY_OPEN_TICKETS' })),
  };
  const { renderer, server } = await goForm(routes);
  await type(renderer, 'supportform-title', 'Wrong weight delivered');
  await type(renderer, 'supportform-description', 'The order weighed less than shown.');
  await press(renderer, 'supportform-submit');
  await press(renderer, 'supportform-submit');
  const [a, b] = calls(server, 'POST /tickets');
  expect(a.headers['idempotency-key']).toBe(b.headers['idempotency-key']);
  expect(textOf(renderer)).toContain('most open requests allowed');
  await type(renderer, 'supportform-title', 'Wrong weight delivered again');
  await press(renderer, 'supportform-submit');
  expect(calls(server, 'POST /tickets')[2].headers['idempotency-key']).not.toBe(a.headers['idempotency-key']);
});

test('an order picked in the form is sent with the request', async () => {
  const routes = { 'GET /tickets': page([]), 'GET /customers/me/grievances': page([]), 'POST /tickets': jsonResponse(500, { code: 'INTERNAL' }) };
  const { renderer, server } = await goForm(routes);
  await press(renderer, 'supportform-order');
  await pressLabel(renderer, 'Choose KPF-2026-0001');
  await type(renderer, 'supportform-title', 'Wrong weight delivered');
  await type(renderer, 'supportform-description', 'The order weighed less than shown.');
  await press(renderer, 'supportform-submit');
  expect(calls(server, 'POST /tickets')[0].body.orderId).toBe('o1');
});

test('a ticket page shows the messages oldest first and a reply is sent and reloaded', async () => {
  const messages = [
    { id: 'm1', authorType: 'CUSTOMER', body: 'First words', createdAt: '2026-12-18T10:00:00Z' },
    { id: 'm2', authorType: 'STAFF', body: 'We are looking into it', createdAt: '2026-12-18T11:00:00Z' },
  ];
  let thread = { ticket: T1, messages };
  const routes = {
    'GET /tickets': page([T1]),
    'GET /customers/me/grievances': page([]),
    'GET /tickets/t1': () => ({ data: thread }),
    'POST /tickets/t1/messages': () => {
      thread = { ticket: T1, messages: [...messages, { id: 'm3', authorType: 'CUSTOMER', body: 'Thank you', createdAt: '2026-12-18T12:00:00Z' }] };
      return { data: T1 };
    },
  };
  const { renderer, server } = await open(base(routes));
  await press(renderer, 'home-support');
  await press(renderer, 'ticket-t1');
  const text = textOf(renderer);
  expect(text.indexOf('First words')).toBeLessThan(text.indexOf('We are looking into it'));
  expect(byTestId(renderer, 'ticket-message-m2')[0].props.accessibilityLabel).toContain('From KPF');
  expect(byTestId(renderer, 'ticket-send')[0].props.accessibilityState.disabled).toBe(true);
  await type(renderer, 'ticket-reply', 'Thank you');
  await press(renderer, 'ticket-send');
  expect(calls(server, 'POST /tickets/t1/messages')[0].body).toEqual({ message: 'Thank you' });
  expect(textOf(renderer)).toContain('Thank you');
});

test('a resolved ticket takes no reply; a refused reply on a just-resolved ticket is explained', async () => {
  const resolved = { ...T1, status: 'RESOLVED' };
  const done = await open(base({ 'GET /tickets': page([resolved]), 'GET /customers/me/grievances': page([]), 'GET /tickets/t1': { data: { ticket: resolved, messages: [] } } }));
  await press(done.renderer, 'home-support');
  await press(done.renderer, 'ticket-t1');
  expect(textOf(done.renderer)).toContain('This request is resolved.');
  expect(byTestId(done.renderer, 'ticket-reply')).toHaveLength(0);
  const late = await open(base({ 'GET /tickets': page([T1]), 'GET /customers/me/grievances': page([]), 'GET /tickets/t1': { data: { ticket: T1, messages: [] } }, 'POST /tickets/t1/messages': jsonResponse(409, { code: 'TICKET_RESOLVED' }) }));
  await press(late.renderer, 'home-support');
  await press(late.renderer, 'ticket-t1');
  await type(late.renderer, 'ticket-reply', 'Hello again');
  await press(late.renderer, 'ticket-send');
  expect(textOf(late.renderer)).toContain('This request is already resolved.');
});

test('a resolved ticket is reopened with a reason while the server allows it, and not offered otherwise', async () => {
  const resolved = { ...T1, status: 'RESOLVED', reopenableUntil: '2026-12-25T10:00:00Z' };
  let current = resolved;
  const routes = base({
    'GET /tickets': page([resolved]),
    'GET /customers/me/grievances': page([]),
    'GET /tickets/t1': () => ({ data: { ticket: current, messages: [] } }),
    'POST /tickets/t1/reopen': () => {
      current = { ...T1, status: 'REOPENED' };
      return { data: current };
    },
  });
  const { renderer, server } = await open(routes);
  await press(renderer, 'home-support');
  await press(renderer, 'ticket-t1');
  expect(textOf(renderer)).toContain('you can reopen it until 2026-12-25');
  await type(renderer, 'ticket-reopen-reason', '  Still short by two kilos ');
  await press(renderer, 'ticket-reopen');
  expect(calls(server, 'POST /tickets/t1/reopen')[0].body).toEqual({ reason: 'Still short by two kilos' });
  expect(textOf(renderer)).toContain('Reopened');
  expect(byTestId(renderer, 'ticket-reply').length).toBeGreaterThan(0);
  const no = await open(base({ 'GET /tickets': page([T1]), 'GET /customers/me/grievances': page([]), 'GET /tickets/t1': { data: { ticket: { ...T1, status: 'RESOLVED' }, messages: [] } } }));
  await press(no.renderer, 'home-support');
  await press(no.renderer, 'ticket-t1');
  expect(byTestId(no.renderer, 'ticket-reopen')).toHaveLength(0);
  expect(supportFailure(409, 'REOPEN_NOT_AVAILABLE')).toBe('sup_err_reopen');
});

test('a grievance page shows the statutory dates in words and the resolution; a missing one says so', async () => {
  const resolved = { ...G1, status: 'RESOLVED', dueAt: undefined, resolvedAt: '2026-12-19T10:00:00Z', complaintCopyIssuedAt: '2026-12-18T12:00:00Z', resolution: 'A refund was agreed.' };
  const a = await open(base({ 'GET /tickets': page([]), 'GET /customers/me/grievances': page([G1]), 'GET /customers/me/grievances/g1': { data: resolved } }));
  await press(a.renderer, 'home-support');
  await press(a.renderer, 'grievance-g1');
  const text = textOf(a.renderer);
  expect(text).toContain('Resolved');
  expect(text).toContain('Acknowledged on: 2026-12-18');
  expect(text).toContain('Complaint copy issued on: 2026-12-18');
  expect(text).toContain('Resolution: A refund was agreed.');
  expect(byTestId(a.renderer, 'grievance-due')).toHaveLength(0);
  const gone = await open(base({ 'GET /tickets': page([]), 'GET /customers/me/grievances': page([G1]), 'GET /customers/me/grievances/g1': jsonResponse(404, { code: 'NOT_FOUND' }) }));
  await press(gone.renderer, 'home-support');
  await press(gone.renderer, 'grievance-g1');
  expect(textOf(gone.renderer)).toContain('This could not be found.');
});

test('the support page reads in Hindi', async () => {
  const { renderer } = await open(base({ 'GET /tickets': page([T1]), 'GET /customers/me/grievances': page([G1]) }));
  await press(renderer, 'home-support');
  await act(() => renderer.root.findAll(n => n.props.accessibilityLabel === 'Switch language to हिन्दी' && typeof n.props.onPress === 'function').pop().props.onPress());
  expect(textOf(renderer)).toContain('सहायता');
  expect(textOf(renderer)).toContain('हमारी टीम के पास');
  expect(textOf(renderer)).toContain('पावती दी गई');
});

const ORD = { id: 'o1', orderNumber: 'KPF-2026-0001', status: 'PENDING_APPROVAL', customerId: 'u1', addressId: 'a1', pinCode: '455001', selectedCustomerType: 'TRADER', lines: [], subtotalPaise: 1000, discountPaise: 0, gstIncludedPaise: 0, totalPaise: 1000, currency: 'INR', createdAt: '2026-12-18T09:25:00.000Z', version: 1 };

test('P1-548 "Get help with this order" opens the request form with that order already chosen, and the order is sent with the request', async () => {
  const routes = base({ 'GET /orders': page([ORD]), 'GET /orders/o1': { data: ORD }, 'GET /tickets': page([]), 'GET /customers/me/grievances': page([]), 'POST /tickets': jsonResponse(500, { code: 'INTERNAL' }) });
  const { renderer, server } = await open(routes);
  await press(renderer, 'home-orders');
  await press(renderer, 'orders-row-o1');
  await press(renderer, 'order-help');
  expect(byTestId(renderer, 'supportform-order')[0].props.accessibilityLabel).toContain('KPF-2026-0001');
  await type(renderer, 'supportform-title', 'Wrong weight delivered');
  await type(renderer, 'supportform-description', 'The order weighed less than shown.');
  await press(renderer, 'supportform-submit');
  expect(calls(server, 'POST /tickets')[0].body).toMatchObject({ orderId: 'o1', category: 'Order issue' });
});

test('P1-549 an older order that is not in the loaded page of orders is still chosen in the form, even if the list cannot be read', async () => {
  let n = 0;
  const routes = base({
    'GET /orders': () => (++n === 1 ? page([ORD]) : jsonResponse(500, { code: 'INTERNAL' })),
    'GET /orders/o1': { data: ORD },
    'GET /tickets': page([]),
    'GET /customers/me/grievances': page([]),
    'POST /customers/me/grievances': jsonResponse(500, { code: 'INTERNAL' }),
  });
  const { renderer } = await open(routes);
  await press(renderer, 'home-orders');
  await press(renderer, 'orders-row-o1');
  await press(renderer, 'order-help');
  expect(byTestId(renderer, 'supportform-order')[0].props.accessibilityLabel).toContain('KPF-2026-0001');
  expect(textOf(renderer)).not.toContain('could not');
  await press(renderer, 'supportform-order');
  expect(textOf(renderer)).toContain('KPF-2026-0001');
});

test('P1-553 pulling the support page down reads tickets and complaints again', async () => {
  const routes = base({ 'GET /tickets': page([]), 'GET /customers/me/grievances': page([]) });
  const { renderer, server } = await open(routes);
  await press(renderer, 'home-support');
  const control = () => renderer.root.findAll(n => n.props.testID === 'screen-refresh' && typeof n.props.onRefresh === 'function')[0];
  const n0 = calls(server, 'GET /tickets').length;
  await act(async () => control().props.onRefresh());
  expect(calls(server, 'GET /tickets').length).toBe(n0 + 1);
});

test('the farm’s own categories are offered in the chosen language and the English name is sent', async () => {
  const routes = {
    'GET /contact': { data: { whatsapp: null, ticketCategories: [{ en: 'Feed supply', hi: 'दाना' }, { en: 'Billing' }] } },
    'GET /tickets': page([]),
    'GET /customers/me/grievances': page([]),
    'POST /tickets': jsonResponse(201, { data: T1, requestId: 'r' }),
    'GET /tickets/t1': { data: { ticket: T1, messages: [] } },
  };
  const { renderer, server } = await goForm(routes);
  expect(textOf(renderer)).toContain('Billing');
  expect(textOf(renderer)).not.toContain('Product question');
  await type(renderer, 'supportform-title', 'Question about feed');
  await type(renderer, 'supportform-description', 'When is the next supply due?');
  await press(renderer, 'supportform-submit');
  // nothing was chosen, so the first of the farm's list is sent
  expect(calls(server, 'POST /tickets')[0].body.category).toBe('Feed supply');
});

test('P1-755 a stage the farm shows the customer appears on the list and the ticket page, in the chosen language', async () => {
  const staged = { ...T1, stage: { en: 'Waiting for your reply', hi: 'आपके जवाब का इंतज़ार' } };
  const { renderer } = await open(base({ 'GET /tickets': page([staged]), 'GET /customers/me/grievances': page([]), 'GET /tickets/t1': { data: { ticket: staged, messages: [] } } }));
  await press(renderer, 'home-support');
  expect(textOf(renderer)).toContain('With our team · Waiting for your reply');
  await press(renderer, 'ticket-t1');
  expect(textOf(renderer)).toContain('With our team · Waiting for your reply · ');
});
