import AsyncStorage from '@react-native-async-storage/async-storage';
import { byTestId, jsonResponse, memoryStore, press, pressLabel, renderApp, textOf, type } from '../test-utils/harness.js';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

// Saved language and theme must not leak from one test into the next.
beforeEach(async () => {
  await AsyncStorage.clear();
});

// What a screen sends of its own accord. The WhatsApp button's read of the public contact setting is on every screen and is left out.
const sent = server => server.calls.filter(c => c.key !== 'GET /contact');

test('a build with no server address says so and offers nothing that needs a server', async () => {
  const { renderer, server } = await renderApp({ baseUrl: null });
  expect(textOf(renderer)).toContain('Not connected to a server');
  expect(byTestId(renderer, 'welcome-sign-in')).toHaveLength(0);
  expect(server.fetchImpl).not.toHaveBeenCalled();
});

test('with a server and nothing saved, the welcome screen shows, and it makes no call yet', async () => {
  const { renderer, server } = await renderApp();
  expect(textOf(renderer)).toContain('Order poultry products');
  expect(byTestId(renderer, 'welcome-sign-in').length).toBeGreaterThan(0);
  expect(sent(server)).toHaveLength(0);
});

test('the language switch changes the words on screen at once', async () => {
  const { renderer } = await renderApp();
  await pressLabel(renderer, 'Switch language to हिन्दी');
  expect(textOf(renderer)).toContain('खाता बनाएँ');
  expect(textOf(renderer)).not.toContain('Create account');
});

test('a saved session is exchanged at start, and a pending account lands on the status screen, not on ordering', async () => {
  const { renderer, server } = await renderApp({
    store: memoryStore('REFRESH-1'),
    routes: {
      'POST /auth/refresh': {
        data: { user: { id: 'u1', fullName: 'Asha Sharma', email: 'asha@example.in', status: 'PENDING_APPROVAL', createdAt: 'x' }, accessToken: 'ACC', refreshToken: 'REFRESH-2', expiresInSeconds: 600 },
      },
      'GET /customers/me': {
        data: { id: 'u1', fullName: 'Asha Sharma', email: 'asha@example.in', status: 'PENDING_APPROVAL', requestedCustomerTypes: ['RESTAURANT'], addresses: [{ id: 'a', addressLine1: 'x', pinCode: '455001', isActive: true }] },
      },
    },
  });
  const text = textOf(renderer);
  expect(text).toContain('Your account is not active yet');
  expect(text).toContain('NOT ACTIVATED');
  expect(text).toContain('Restaurant');
  expect(text).toContain('455001');
  expect(byTestId(renderer, 'status-sign-out').length).toBeGreaterThan(0);
  const me = server.calls.find(c => c.key === 'GET /customers/me');
  expect(me.headers.authorization).toBe('Bearer ACC');
});

test('sign-in: the form is checked first, then a wrong password gives the one plain message and no tokens are kept', async () => {
  const store = memoryStore();
  const { renderer, server } = await renderApp({ store, routes: { 'POST /auth/login': jsonResponse(401, { code: 'INVALID_CREDENTIALS' }) } });
  await press(renderer, 'welcome-sign-in');
  await press(renderer, 'login-submit');
  expect(textOf(renderer)).toContain('Enter your email address or mobile number.');
  expect(sent(server)).toHaveLength(0);
  await type(renderer, 'login-identifier', 'asha@example.in');
  await type(renderer, 'login-password', 'wrong-password');
  await press(renderer, 'login-submit');
  expect(textOf(renderer)).toContain('The email, mobile number or password is not correct.');
  expect(textOf(renderer)).toContain('Verify your email first');
  expect(store.peek()).toBeNull();
});
