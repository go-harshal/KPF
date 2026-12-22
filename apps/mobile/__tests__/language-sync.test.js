import { act } from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { flush, memoryStore, renderApp, textOf } from '../test-utils/harness.js';

jest.mock('react-native-safe-area-context', () =>
  require('react-native-safe-area-context/jest/mock').default,
);

beforeEach(async () => {
  await AsyncStorage.clear();
});

const user = {
  id: 'u1',
  fullName: 'Asha Sharma',
  email: 'asha@example.in',
  status: 'ACTIVE',
  createdAt: 'x',
};
const session = preferredLanguage => ({
  data: {
    user: { ...user, ...(preferredLanguage ? { preferredLanguage } : {}) },
    accessToken: 'ACC',
    refreshToken: 'REF-1',
    expiresInSeconds: 600,
  },
});
const page = { items: [], nextCursor: null, requestId: 'r' };
const routes = preferred => ({
  'POST /auth/refresh': session(preferred),
  'GET /customers/me': { data: { ...user, addresses: [] } },
  'GET /catalogue/categories': page,
  'GET /catalogue/products': page,
  'PUT /me/language': { data: { language: 'en' } },
});
const sent = server => server.calls.filter(c => c.key === 'PUT /me/language');
test("the account's saved language is applied on a new phone and nothing is sent back", async () => {
  const { renderer, server } = await renderApp({
    store: memoryStore('REF-0'),
    routes: routes('hi'),
  });
  await flush();
  expect(textOf(renderer)).toMatch(/[\u0900-\u097F]/);
  expect(JSON.parse(await AsyncStorage.getItem('kpf.prefs.v1')).language).toBe(
    'hi',
  );
  expect(sent(server)).toHaveLength(0);
});

test('a language tapped while signed in is saved to the account', async () => {
  const { renderer, server } = await renderApp({
    store: memoryStore('REF-0'),
    routes: routes('en'),
    enterCatalogue: false,
  });
  await flush();
  const pills = renderer.root.findAll(
    n =>
      n.props.accessibilityRole === 'radio' &&
      typeof n.props.onPress === 'function',
  );
  await act(async () => {
    pills[1].props.onPress();
  });
  await flush();
  expect(sent(server).map(c => c.body)).toEqual([{ language: 'hi' }]);
});
