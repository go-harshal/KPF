import AsyncStorage from '@react-native-async-storage/async-storage';
import { byTestId, jsonResponse, memoryStore, press, renderApp, textOf, type } from '../test-utils/harness.js';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

beforeEach(async () => {
  await AsyncStorage.clear();
});

const user = { id: 'u1', fullName: 'Asha Sharma', email: 'asha@example.in', status: 'ACTIVE', createdAt: 'x' };
const session = { data: { user, accessToken: 'ACC', refreshToken: 'REF-1', expiresInSeconds: 600 } };
const page = items => ({ items, nextCursor: null, requestId: 'r' });
const base = extra => ({
  'POST /auth/refresh': session,
  'GET /customers/me': { data: { ...user, requestedCustomerTypes: ['TRADER'], approvedCustomerTypes: ['TRADER'], addresses: [] } },
  'GET /catalogue/categories': page([]),
  'GET /catalogue/products': page([]),
  ...extra,
});
const open = async routes => {
  const app = await renderApp({ store: memoryStore('REF-0'), routes });
  await press(app.renderer, 'catalogue-account');
  await press(app.renderer, 'account-password');
  return app;
};
const fill = async (renderer, a, b, c) => {
  await type(renderer, 'pwc-current', a);
  await type(renderer, 'pwc-new', b);
  await type(renderer, 'pwc-again', c);
  await press(renderer, 'pwc-submit');
};
const calls = (server, key) => server.calls.filter(c => c.key === key);

test('checks are made on the phone first: a short password, two that differ and an empty current password send nothing', async () => {
  const { renderer, server } = await open(base({ 'POST /customers/me/password': jsonResponse(204, null) }));
  await fill(renderer, '', 'short', 'other');
  const text = textOf(renderer);
  expect(text).toContain('Enter your password.');
  expect(text).toContain('The password must be 12 to 256 characters.');
  expect(text).toContain('The two passwords are not the same.');
  expect(calls(server, 'POST /customers/me/password')).toHaveLength(0);
});

test('a wrong current password is explained and nothing is cleared', async () => {
  const { renderer, server } = await open(base({ 'POST /customers/me/password': jsonResponse(422, { code: 'CURRENT_PASSWORD_WRONG' }) }));
  await fill(renderer, 'old-password-1', 'a-new-long-password', 'a-new-long-password');
  expect(textOf(renderer)).toContain('The current password is not correct.');
  expect(calls(server, 'POST /customers/me/password')).toHaveLength(1);
});

test('a good change sends both passwords, says the other devices were signed out, and this phone stays signed in', async () => {
  const { renderer, server } = await open(base({ 'POST /customers/me/password': jsonResponse(204, null) }));
  await fill(renderer, 'old-password-1', 'a-new-long-password', 'a-new-long-password');
  const sent = calls(server, 'POST /customers/me/password');
  expect(sent).toHaveLength(1);
  expect(sent[0].body).toEqual({ currentPassword: 'old-password-1', newPassword: 'a-new-long-password' });
  expect(textOf(renderer)).toContain('Your password was changed. Your other devices were signed out.');
  await press(renderer, 'pwc-back');
  expect(textOf(renderer)).toContain('Asha Sharma');
});

const asStatus = async (status, routes = {}) => {
  const u = { ...user, status };
  const app = await renderApp({
    store: memoryStore('REF-0'),
    routes: {
      'POST /auth/refresh': { data: { user: u, accessToken: 'ACC', refreshToken: 'REF-1', expiresInSeconds: 600 } },
      'GET /customers/me': { data: { ...u, requestedCustomerTypes: ['TRADER'], addresses: [] } },
      ...routes,
    },
    enterCatalogue: false,
  });
  return app;
};

test.each(['PENDING_APPROVAL', 'REJECTED', 'SUSPENDED'])('a %s customer reaches the password page from the status screen and changes the password', async status => {
  const { renderer, server } = await asStatus(status, { 'POST /customers/me/password': jsonResponse(204, null) });
  if (status === 'SUSPENDED') await press(renderer, 'suspended-popup-close');
  await press(renderer, 'status-change-password');
  await fill(renderer, 'old-password-1', 'a-new-long-password', 'a-new-long-password');
  expect(calls(server, 'POST /customers/me/password')).toHaveLength(1);
  expect(textOf(renderer)).toContain('Your password was changed.');
  await press(renderer, 'pwc-back');
  expect(byTestId(renderer, 'status-heading').length).toBeGreaterThan(0); // back on the status screen
});
