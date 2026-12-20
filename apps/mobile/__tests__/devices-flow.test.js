import { act } from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { byTestId, jsonResponse, memoryStore, press, renderApp, textOf } from '../test-utils/harness.js';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

beforeEach(async () => {
  await AsyncStorage.clear();
});

const user = { id: 'u1', fullName: 'Asha Sharma', email: 'asha@example.in', status: 'ACTIVE', createdAt: 'x' };
const session = { data: { user, accessToken: 'ACC', refreshToken: 'REF-1', expiresInSeconds: 600 } };
const A1 = { id: 'a1', addressLine1: 'Shop 4', villageCity: 'Dewas', pinCode: '455001', isDefault: true, isActive: true };
const page = (items, nextCursor = null) => ({ items, nextCursor, requestId: 'r' });
const S1 = { id: 's1', deviceName: 'Pixel 7', platform: 'android', ipMasked: '203.0.113.x', createdAt: '2026-12-10T10:00:00Z', lastSeenAt: '2026-12-20T09:30:00Z', expiresAt: '2027-01-10T10:00:00Z', current: true };
const S2 = { id: 's2', deviceName: 'Old phone', platform: 'ios', createdAt: '2026-12-01T10:00:00Z', expiresAt: '2027-01-01T10:00:00Z', current: false };
const base = extra => ({
  'POST /auth/refresh': session,
  'GET /customers/me': { data: { ...user, requestedCustomerTypes: ['TRADER'], approvedCustomerTypes: ['TRADER'], addresses: [A1] } },
  'GET /catalogue/categories': page([]),
  'GET /catalogue/products': page([]),
  ...extra,
});
const open = async routes => {
  const store = memoryStore('REF-0');
  const app = await renderApp({ store, routes });
  await press(app.renderer, 'catalogue-account');
  await press(app.renderer, 'account-devices');
  return { ...app, store };
};
const calls = (server, key) => server.calls.filter(c => c.key === key);

test('the devices page lists sessions; this device is marked in words and has no sign-out button', async () => {
  const { renderer } = await open(base({ 'GET /me/sessions': page([S1, S2]) }));
  const text = textOf(renderer);
  expect(text).toContain('Pixel 7 · This device');
  expect(text).toContain('Old phone');
  expect(byTestId(renderer, 'device-signout-s1')).toHaveLength(0);
  expect(byTestId(renderer, 'device-signout-s2').length).toBeGreaterThan(0);
  expect(byTestId(renderer, 'device-s1')[0].props.accessibilityLabel).toMatch(/^This device\. Pixel 7\./);
  expect(text).toContain('203.0.113.x');
});

test('another device can be signed out: the call is made and the row goes; a refusal is explained', async () => {
  let fail = true;
  const routes = base({ 'GET /me/sessions': page([S1, S2]), 'DELETE /me/sessions/s2': () => (fail ? jsonResponse(500, { code: 'INTERNAL' }) : jsonResponse(204, null)) });
  const { renderer, server } = await open(routes);
  await press(renderer, 'device-signout-s2');
  expect(textOf(renderer)).toContain('Something went wrong. Please try again.');
  expect(textOf(renderer)).toContain('Old phone');
  fail = false;
  await press(renderer, 'device-signout-s2');
  expect(calls(server, 'DELETE /me/sessions/s2')).toHaveLength(2);
  expect(textOf(renderer)).not.toContain('Old phone');
});

test('signing out of all devices asks once, then ends every session and the phone returns to signed out', async () => {
  const { renderer, server, store } = await open(base({ 'GET /me/sessions': page([S1, S2]), 'POST /auth/logout-all': jsonResponse(204, null), 'POST /auth/logout': jsonResponse(204, null) }));
  await press(renderer, 'devices-all');
  expect(textOf(renderer)).toContain('signs you out everywhere');
  expect(calls(server, 'POST /auth/logout-all')).toHaveLength(0);
  await press(renderer, 'devices-all-not');
  expect(byTestId(renderer, 'devices-all-confirm')).toHaveLength(0);
  await press(renderer, 'devices-all');
  await press(renderer, 'devices-all-confirm');
  expect(calls(server, 'POST /auth/logout-all')).toHaveLength(1);
  expect(store.peek()).toBeNull();
});

test('a refused sign-out-everywhere keeps the person signed in and says so', async () => {
  const { renderer, store } = await open(base({ 'GET /me/sessions': page([S1]), 'POST /auth/logout-all': jsonResponse(500, { code: 'INTERNAL' }) }));
  await press(renderer, 'devices-all');
  await press(renderer, 'devices-all-confirm');
  expect(textOf(renderer)).toContain('Something went wrong.');
  expect(store.peek()).not.toBeNull();
});

test('a failed list can be retried; paging adds more; the page reads in Hindi', async () => {
  let fail = true;
  const routes = base({
    'GET /me/sessions': ({ query }) => {
      if (fail) return jsonResponse(500, { code: 'INTERNAL' });
      return query.includes('cursor=c1') ? page([S2]) : page([S1], 'c1');
    },
  });
  const { renderer } = await open(routes);
  expect(textOf(renderer)).toContain('Something went wrong.');
  fail = false;
  await press(renderer, 'devices-retry');
  await press(renderer, 'devices-more');
  expect(textOf(renderer)).toContain('Old phone');
  await act(() => renderer.root.findAll(n => n.props.accessibilityLabel === 'Switch language to हिन्दी' && typeof n.props.onPress === 'function').pop().props.onPress());
  expect(textOf(renderer)).toContain('यह डिवाइस');
});
