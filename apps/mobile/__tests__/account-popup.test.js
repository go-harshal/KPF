import AsyncStorage from '@react-native-async-storage/async-storage';
import { byTestId, jsonResponse, memoryStore, press, renderApp, textOf, type } from '../test-utils/harness.js';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

beforeEach(async () => {
  await AsyncStorage.clear();
});

const user = status => ({ id: 'u1', fullName: 'Asha Sharma', email: 'asha@example.in', status, createdAt: 'x' });

test('a deactivated customer who signs in with the right password sees a popup, keeps no tokens, and can close it', async () => {
  const store = memoryStore();
  const { renderer } = await renderApp({
    store,
    routes: { 'POST /auth/login': jsonResponse(403, { code: 'ACCOUNT_DEACTIVATED' }) },
  });
  await press(renderer, 'welcome-sign-in');
  await type(renderer, 'login-identifier', 'asha@example.in');
  await type(renderer, 'login-password', 'a-long-enough-password');
  await press(renderer, 'login-submit');
  expect(byTestId(renderer, 'deactivated-popup').length).toBeGreaterThan(0);
  expect(textOf(renderer)).toContain('Your account is deactivated');
  expect(textOf(renderer)).toContain('open orders are on hold');
  expect(store.peek()).toBeNull();
  await press(renderer, 'deactivated-popup-close');
  expect(byTestId(renderer, 'deactivated-popup')).toHaveLength(0);
  expect(textOf(renderer)).toContain('has been deactivated and cannot be used to sign in');
});

test('a wrong password still gets only the plain failure and no popup', async () => {
  const { renderer } = await renderApp({ routes: { 'POST /auth/login': jsonResponse(401, { code: 'INVALID_CREDENTIALS' }) } });
  await press(renderer, 'welcome-sign-in');
  await type(renderer, 'login-identifier', 'asha@example.in');
  await type(renderer, 'login-password', 'wrong-password');
  await press(renderer, 'login-submit');
  expect(byTestId(renderer, 'deactivated-popup')).toHaveLength(0);
  expect(textOf(renderer)).not.toContain('deactivated');
});

test('a suspended customer sees a popup on the status screen, and closing it leaves the status page', async () => {
  const { renderer } = await renderApp({
    store: memoryStore('REFRESH-1'),
    routes: {
      'POST /auth/refresh': { data: { user: user('SUSPENDED'), accessToken: 'ACC', refreshToken: 'REFRESH-2', expiresInSeconds: 600 } },
      'GET /customers/me': { data: { ...user('SUSPENDED'), requestedCustomerTypes: ['RESTAURANT'], addresses: [] } },
    },
  });
  expect(byTestId(renderer, 'suspended-popup').length).toBeGreaterThan(0);
  expect(textOf(renderer)).toContain('Your account has been suspended');
  expect(textOf(renderer)).toContain('open orders are on hold');
  await press(renderer, 'suspended-popup-close');
  expect(byTestId(renderer, 'suspended-popup')).toHaveLength(0);
  expect(textOf(renderer)).toContain('Your account is suspended');
});

test('an account waiting for approval gets no popup', async () => {
  const { renderer } = await renderApp({
    store: memoryStore('REFRESH-1'),
    routes: {
      'POST /auth/refresh': { data: { user: user('PENDING_APPROVAL'), accessToken: 'ACC', refreshToken: 'REFRESH-2', expiresInSeconds: 600 } },
      'GET /customers/me': { data: { ...user('PENDING_APPROVAL'), requestedCustomerTypes: ['RESTAURANT'], addresses: [] } },
    },
  });
  expect(byTestId(renderer, 'suspended-popup')).toHaveLength(0);
});
