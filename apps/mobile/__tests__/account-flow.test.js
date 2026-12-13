import AsyncStorage from '@react-native-async-storage/async-storage';
import { byTestId, jsonResponse, memoryStore, press, pressLabel, renderApp, textOf, type } from '../test-utils/harness.js';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

beforeEach(async () => {
  await AsyncStorage.clear();
});

const user = status => ({ id: 'u1', fullName: 'Asha Sharma', email: 'asha@example.in', status, createdAt: 'x' });
const session = status => ({ data: { user: user(status), accessToken: 'ACC', refreshToken: 'REF-1', expiresInSeconds: 600 } });
const me = (status, extra = {}) => ({
  data: { ...user(status), requestedCustomerTypes: ['SHOP_OWNER'], addresses: [{ id: 'a', addressLine1: 'x', pinCode: '455001', isActive: true }], ...extra },
});
const TOKEN = 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';

test('a correct sign-in keeps the refresh token in the secure store only, and a pending account sees only the status screen', async () => {
  const store = memoryStore();
  const { renderer, server } = await renderApp({
    store,
    routes: { 'POST /auth/login': session('PENDING_APPROVAL'), 'GET /customers/me': me('PENDING_APPROVAL') },
  });
  await press(renderer, 'welcome-sign-in');
  await type(renderer, 'login-identifier', ' 98765 43210 ');
  await type(renderer, 'login-password', 'a-long-enough-password');
  await press(renderer, 'login-submit');
  const login = server.calls.find(c => c.key === 'POST /auth/login');
  expect(login.body).toMatchObject({ identifier: '9876543210', password: 'a-long-enough-password' });
  expect(store.peek()).toBe('REF-1');
  expect(AsyncStorage.setItem.mock.calls.flat().join(' ')).not.toContain('REF-1');
  const text = textOf(renderer);
  expect(text).toContain('Your account is not active yet');
  expect(text).toContain('Shop owner');
  // Nothing that sells is reachable: no catalogue, price or order call was made.
  expect(server.calls.map(c => c.key).filter(k => /catalogue|orders|price|products/.test(k))).toEqual([]);
});

test('"Refresh status" shows an approval that happened on the server, without signing in again', async () => {
  let current = 'PENDING_APPROVAL';
  const { renderer } = await renderApp({
    store: memoryStore('REF-0'),
    routes: {
      'POST /auth/refresh': () => jsonResponse(200, session(current)),
      'GET /customers/me': () => jsonResponse(200, me(current)),
    },
  });
  expect(textOf(renderer)).toContain('NOT ACTIVATED');
  current = 'ACTIVE';
  await press(renderer, 'status-refresh');
  expect(textOf(renderer)).toContain('Your account is active.');
  // An approved account can open the catalogue (browse only) from here; a pending one has no such button.
  await press(renderer, 'status-open-catalogue');
  expect(textOf(renderer)).toContain('Product catalogue');
  expect(textOf(renderer)).not.toContain('NOT ACTIVATED');
});

test('a rejected account sees the reason a manager gave; a suspended one is told to contact the farm', async () => {
  const rejected = await renderApp({
    store: memoryStore('REF-0'),
    routes: { 'POST /auth/refresh': session('REJECTED'), 'GET /customers/me': me('REJECTED', { rejectionReason: 'GSTIN could not be matched.' }) },
  });
  expect(textOf(rejected.renderer)).toContain('Your sign-up was not approved');
  expect(textOf(rejected.renderer)).toContain('GSTIN could not be matched.');
  const suspended = await renderApp({
    store: memoryStore('REF-0'),
    routes: { 'POST /auth/refresh': session('SUSPENDED'), 'GET /customers/me': me('SUSPENDED') },
  });
  expect(textOf(suspended.renderer)).toContain('Your account is suspended');
});

test('signing out clears the saved session and returns to the welcome screen', async () => {
  const store = memoryStore('REF-0');
  const { renderer, server } = await renderApp({
    store,
    routes: { 'POST /auth/refresh': session('PENDING_APPROVAL'), 'GET /customers/me': me('PENDING_APPROVAL'), 'POST /auth/logout': jsonResponse(204, null) },
  });
  await press(renderer, 'status-sign-out');
  expect(server.calls.some(c => c.key === 'POST /auth/logout' && c.headers.authorization === 'Bearer ACC')).toBe(true);
  expect(store.peek()).toBeNull();
  expect(byTestId(renderer, 'welcome-sign-in').length).toBeGreaterThan(0);
});

test('with no connection at start the saved session is kept and "Try again" works once the server answers', async () => {
  const store = memoryStore('REF-0');
  let up = false;
  const { renderer } = await renderApp({
    store,
    routes: {
      'POST /auth/refresh': () => (up ? jsonResponse(200, session('PENDING_APPROVAL')) : jsonResponse(503, {})),
      'GET /customers/me': me('PENDING_APPROVAL'),
    },
  });
  expect(textOf(renderer)).toContain('No connection');
  expect(store.peek()).toBe('REF-0');
  up = true;
  await press(renderer, 'boot-retry');
  expect(textOf(renderer)).toContain('Your account is not active yet');
  expect(store.peek()).toBe('REF-1');
});

test('password reset: the link request gives the same answer for any email, then a pasted link and a new password change it', async () => {
  const { renderer, server } = await renderApp({
    routes: { 'POST /auth/password/forgot': jsonResponse(202, { data: { accepted: true } }), 'POST /auth/password/reset': jsonResponse(204, null) },
  });
  await press(renderer, 'welcome-sign-in');
  await pressLabel(renderer, 'Forgot password?');
  await type(renderer, 'reset-email', 'nobody@example.in');
  await press(renderer, 'reset-send');
  expect(textOf(renderer)).toContain('If that email belongs to an account, a reset link has been sent.');
  expect(server.calls.find(c => c.key === 'POST /auth/password/forgot').body).toEqual({ email: 'nobody@example.in' });

  await type(renderer, 'reset-paste', `https://example.test/reset-password?token=${TOKEN}`);
  await type(renderer, 'reset-password', 'short');
  await press(renderer, 'reset-submit');
  expect(textOf(renderer)).toContain('The password must be 12 to 256 characters.');
  expect(server.calls.some(c => c.key === 'POST /auth/password/reset')).toBe(false);
  await type(renderer, 'reset-password', 'a-brand-new-password');
  await press(renderer, 'reset-submit');
  expect(server.calls.find(c => c.key === 'POST /auth/password/reset').body).toEqual({ token: TOKEN, newPassword: 'a-brand-new-password' });
  expect(textOf(renderer)).toContain('Your password was changed.');
});
