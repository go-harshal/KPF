import { act } from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { byTestId, jsonResponse, memoryStore, press, renderApp, textOf } from '../test-utils/harness.js';
import { dayLabel, groupByDay, routeFor, timeText } from '../src/notifications/rules.js';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

beforeEach(async () => {
  await AsyncStorage.clear();
});

const user = { id: 'u1', fullName: 'Asha Sharma', email: 'asha@example.in', status: 'ACTIVE', createdAt: 'x' };
const session = { data: { user, accessToken: 'ACC', refreshToken: 'REF-1', expiresInSeconds: 600 } };
const A1 = { id: 'a1', addressLine1: 'Shop 4', villageCity: 'Dewas', pinCode: '455001', isDefault: true, isActive: true };
const page = (items, nextCursor = null) => ({ items, nextCursor, requestId: 'r' });
const note = (id, over = {}) => ({ id, title: { en: `Title ${id}`, hi: `शीर्षक ${id}` }, body: { en: `Body ${id}`, hi: `विवरण ${id}` }, channel: 'IN_APP', read: false, createdAt: new Date().toISOString(), ...over });
const base = extra => ({
  'POST /auth/refresh': session,
  'GET /customers/me': { data: { ...user, requestedCustomerTypes: ['TRADER'], approvedCustomerTypes: ['TRADER'], addresses: [A1] } },
  'GET /ads/active': jsonResponse(404, { code: 'NOT_FOUND' }),
  'GET /catalogue/categories': page([]),
  ...extra,
});
const open = async routes => renderApp({ store: memoryStore('REF-0'), routes, enterCatalogue: false });
const calls = (server, key) => server.calls.filter(c => c.key === key);

test('days are named Today, Yesterday or by date, and consecutive notices of one day share a heading', () => {
  const now = new Date(2026, 11, 20, 10, 0);
  expect(dayLabel(new Date(2026, 11, 20, 9, 43).toISOString(), now)).toBe('today');
  expect(dayLabel(new Date(2026, 11, 19, 23, 30).toISOString(), now)).toBe('yesterday');
  expect(dayLabel(new Date(2026, 11, 1, 8, 0).toISOString(), now)).toBe('2026-12-01');
  expect(dayLabel('nonsense', now)).toBe('');
  expect(timeText(new Date(2026, 11, 20, 9, 5).toISOString())).toBe('09:05');
  const g = groupByDay([{ createdAt: new Date(2026, 11, 20, 9).toISOString() }, { createdAt: new Date(2026, 11, 20, 8).toISOString() }, { createdAt: new Date(2026, 11, 19, 8).toISOString() }], now);
  expect(g.map(x => [x.label, x.items.length])).toEqual([['today', 2], ['yesterday', 1]]);
});

test('Home shows how many notices are unread, and a hundred or more as 100+', async () => {
  const few = await open(base({ 'GET /notifications': page([note('1'), note('2')]) }));
  expect(textOf(few.renderer)).toContain('Notifications (2 new)');
  expect(calls(few.server, 'GET /notifications')[0].query).toContain('unreadOnly=true');
  const many = await open(base({ 'GET /notifications': page(Array.from({ length: 100 }, (_, i) => note(`n${i}`)), 'c1') }));
  expect(textOf(many.renderer)).toContain('Notifications (100+ new)');
  const none = await open(base({ 'GET /notifications': page([]) }));
  expect(textOf(none.renderer)).not.toContain('new)');
});

test('the inbox lists notices newest first under Today and Yesterday, with unread ones marked New in words', async () => {
  const yesterday = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const routes = base({ 'GET /notifications': page([note('1'), note('2', { read: true }), note('3', { createdAt: yesterday })]) });
  const { renderer } = await open(routes);
  await press(renderer, 'home-notifications');
  const text = textOf(renderer);
  expect(text).toContain('Today');
  expect(text).toContain('Yesterday');
  expect(text.indexOf('Title 1')).toBeLessThan(text.indexOf('Title 3'));
  expect(byTestId(renderer, 'notification-1')[0].props.accessibilityLabel).toMatch(/^New\. Title 1\. \d\d:\d\d$/);
  expect(byTestId(renderer, 'notification-2')[0].props.accessibilityLabel).toMatch(/^Title 2\. \d\d:\d\d$/);
});

test('opening an unread notice marks it read on the server once; a read one sends nothing', async () => {
  const routes = base({ 'GET /notifications': page([note('1'), note('2', { read: true })]), 'POST /notifications/1/read': jsonResponse(204, null) });
  const { renderer, server } = await open(routes);
  await press(renderer, 'home-notifications');
  await press(renderer, 'notification-1');
  expect(calls(server, 'POST /notifications/1/read')).toHaveLength(1);
  expect(byTestId(renderer, 'notification-1')[0].props.accessibilityLabel).toMatch(/^Title 1\./);
  await press(renderer, 'notification-1');
  await press(renderer, 'notification-2');
  expect(calls(server, 'POST /notifications/1/read')).toHaveLength(1);
  expect(calls(server, 'POST /notifications/2/read')).toHaveLength(0);
});

test('a refused mark-as-read is explained and the notice stays unread', async () => {
  const routes = base({ 'GET /notifications': page([note('1')]), 'POST /notifications/1/read': jsonResponse(404, { code: 'NOT_FOUND' }) });
  const { renderer } = await open(routes);
  await press(renderer, 'home-notifications');
  await press(renderer, 'notification-1');
  expect(textOf(renderer)).toContain('This could not be found.');
  expect(byTestId(renderer, 'notification-1')[0].props.accessibilityLabel).toMatch(/^New\./);
});

test('the Unread filter asks the server for unread only; empty, failed and paged lists are handled', async () => {
  let mode = 'fail';
  const routes = base({
    'GET /notifications': ({ query }) => {
      if (query.includes('limit=100')) return page([]);
      if (mode === 'fail') return jsonResponse(500, { code: 'INTERNAL' });
      if (query.includes('unreadOnly=true')) return page([]);
      return query.includes('cursor=c1') ? page([note('2')]) : page([note('1')], 'c1');
    },
  });
  const { renderer, server } = await open(routes);
  await press(renderer, 'home-notifications');
  expect(textOf(renderer)).toContain('Something went wrong. Please try again.');
  mode = 'ok';
  await press(renderer, 'notifications-retry');
  expect(textOf(renderer)).toContain('Title 1');
  expect(textOf(renderer)).not.toContain('Title 2');
  await press(renderer, 'notifications-more');
  expect(textOf(renderer)).toContain('Title 2');
  await press(renderer, 'notifications-unread');
  expect(textOf(renderer)).toContain('You have read everything.');
  expect(calls(server, 'GET /notifications').pop().query).toContain('unreadOnly=true');
  await press(renderer, 'notifications-all');
  expect(textOf(renderer)).toContain('Title 1');
});

test('an empty inbox says so; the inbox reads in Hindi with the notice text in Hindi', async () => {
  const empty = await open(base({ 'GET /notifications': page([]) }));
  await press(empty.renderer, 'home-notifications');
  expect(textOf(empty.renderer)).toContain('You have no notifications yet.');
  const { renderer } = await open(base({ 'GET /notifications': page([note('1')]) }));
  await press(renderer, 'home-notifications');
  await act(() => renderer.root.findAll(n => n.props.accessibilityLabel === 'Switch language to हिन्दी' && typeof n.props.onPress === 'function').pop().props.onPress());
  expect(textOf(renderer)).toContain('सूचनाएँ');
  expect(textOf(renderer)).toContain('शीर्षक 1');
  expect(textOf(renderer)).toContain('आज');
});

test('links: only the listed in-app forms give a screen; anything else gives none', () => {
  expect(routeFor('app:/orders/o1')).toEqual({ name: 'Order', params: { id: 'o1' } });
  expect(routeFor('app:/tickets/t_1-x')).toEqual({ name: 'Ticket', params: { id: 't_1-x' } });
  expect(routeFor('app:/grievances/g1')).toEqual({ name: 'Grievance', params: { id: 'g1' } });
  expect(routeFor('app:/offers')).toEqual({ name: 'Offers', params: undefined });
  expect(routeFor('app:/support').name).toBe('Support');
  for (const bad of [undefined, null, 5, '', 'https://evil.example/x', 'app:/orders/', 'app:/orders/a/b', 'app:/orders/../x', 'app:/payments', 'app:/orders/o1?x=1', 'APP:/orders/o1']) expect(routeFor(bad)).toBeNull();
});

test('opening a notice with a link marks it read and goes to its order, ticket or complaint; an unknown link only expands it', async () => {
  const order = { id: 'o1', orderNumber: 'KPF-2026-0001', status: 'NEW', totalPaise: 1000, lines: [], version: 1 };
  const routes = base({
    'GET /notifications': page([note('1', { actionUrl: 'app:/orders/o1' }), note('2', { actionUrl: 'https://evil.example/x' }), note('3', { actionUrl: 'app:/tickets/t1' })]),
    'POST /notifications/1/read': jsonResponse(204, null),
    'POST /notifications/2/read': jsonResponse(204, null),
    'GET /orders/o1': { data: order },
    'GET /tickets/t1': { data: { ticket: { id: 't1', title: 'Wrong weight', status: 'NEW', createdAt: 'x' }, messages: [] } },
  });
  const { renderer, server } = await open(routes);
  await press(renderer, 'home-notifications');
  expect(byTestId(renderer, 'notification-1')[0].props.accessibilityHint).toBe('Opens the related page');
  expect(byTestId(renderer, 'notification-2')[0].props.accessibilityHint).toBeUndefined();
  await press(renderer, 'notification-2');
  expect(calls(server, 'GET /orders/o1')).toHaveLength(0);
  expect(textOf(renderer)).toContain('Body 2');
  await press(renderer, 'notification-1');
  expect(calls(server, 'POST /notifications/1/read')).toHaveLength(1);
  expect(calls(server, 'GET /orders/o1').length).toBeGreaterThan(0);
  expect(textOf(renderer)).toContain('KPF-2026-0001');
});

test('P1-554 pulling the notices page down reads it again and shows a new notice', async () => {
  let items = [note('1')];
  const routes = base({ 'GET /notifications': () => page(items) });
  const { renderer } = await open(routes);
  await press(renderer, 'home-notifications');
  expect(textOf(renderer)).not.toContain('Title 9');
  items = [note('9'), note('1')];
  const control = renderer.root.findAll(n => n.props.testID === 'screen-refresh' && typeof n.props.onRefresh === 'function')[0];
  await act(async () => control.props.onRefresh());
  expect(textOf(renderer)).toContain('Title 9');
});
