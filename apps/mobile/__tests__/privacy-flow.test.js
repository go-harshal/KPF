import AsyncStorage from '@react-native-async-storage/async-storage';
import { byTestId, jsonResponse, memoryStore, press, renderApp, textOf, type } from '../test-utils/harness.js';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

beforeEach(async () => {
  await AsyncStorage.clear();
});

const user = { id: 'u1', fullName: 'Asha Sharma', email: 'asha@example.in', status: 'ACTIVE', createdAt: 'x' };
const session = { data: { user, accessToken: 'ACC', refreshToken: 'REF-1', expiresInSeconds: 600 } };
const page = items => ({ items, nextCursor: null, requestId: 'r' });
const me = status => ({ data: { ...user, status, approvedCustomerTypes: status === 'ACTIVE' ? ['TRADER'] : [], requestedCustomerTypes: ['TRADER'], addresses: [] } });
const app = async (status, extra = {}) => {
  const list = [];
  const routes = {
    'POST /auth/refresh': { data: { ...session.data, user: { ...user, status } } },
    'GET /customers/me': me(status),
    'GET /customers/me/privacy-requests': () => page(list),
    'POST /customers/me/privacy-requests': ({ body }) => {
      list.push({ id: 'pr1', requestType: body.requestType, status: 'RECEIVED', receivedAt: '2026-12-22T05:00:00.000Z' });
      return jsonResponse(201, { data: list[0] });
    },
    ...extra,
  };
  return renderApp({ store: memoryStore('REF-0'), routes, enterCatalogue: false });
};
const posts = server => server.calls.filter(c => c.key === 'POST /customers/me/privacy-requests');

test('P1-566 a waiting customer can ask for the account to be deleted: it asks first, sends once with a key, and lists the request', async () => {
  const { renderer, server } = await app('PENDING_APPROVAL');
  await press(renderer, 'status-privacy');
  expect(byTestId(renderer, 'privacy-none')).not.toHaveLength(0);
  await press(renderer, 'privacy-kind-ERASURE');
  await press(renderer, 'privacy-cancel');
  expect(posts(server)).toHaveLength(0);
  await press(renderer, 'privacy-kind-ERASURE');
  await type(renderer, 'privacy-details', ' Closing the shop ');
  await press(renderer, 'privacy-send');
  expect(posts(server)).toHaveLength(1);
  expect(posts(server)[0].body).toEqual({ requestType: 'ERASURE', details: 'Closing the shop' });
  expect(textOf(renderer)).toContain('Your request is sent.');
  expect(textOf(renderer)).toContain('Received');
});

test('P1-567 an open request of the same kind is explained, and a failure keeps the form so it can be sent again', async () => {
  let n = 0;
  const { renderer, server } = await app('PENDING_APPROVAL', {
    'POST /customers/me/privacy-requests': () =>
      ++n === 1 ? jsonResponse(500, { code: 'INTERNAL' }) : jsonResponse(409, { code: 'PRIVACY_REQUEST_ALREADY_OPEN' }),
  });
  await press(renderer, 'status-privacy');
  await press(renderer, 'privacy-kind-ACCESS');
  await press(renderer, 'privacy-send');
  expect(byTestId(renderer, 'privacy-ask')).not.toHaveLength(0);
  await press(renderer, 'privacy-send');
  expect(textOf(renderer)).toContain('already have an open request');
  expect(posts(server)).toHaveLength(2);
});

test('P1-568 an approved customer reaches it from Account, sees earlier requests with their results, and can retry a failed list', async () => {
  let n = 0;
  const rows = [
    { id: 'pr9', requestType: 'ACCESS', status: 'REJECTED', receivedAt: '2026-12-01T05:00:00.000Z', reason: 'We could not check who asked' },
  ];
  const { renderer } = await app('ACTIVE', {
    'GET /catalogue/categories': page([]),
    'GET /catalogue/products': page([]),
    'GET /customers/me/privacy-requests': () => (++n === 1 ? jsonResponse(500, { code: 'INTERNAL' }) : page(rows)),
  });
  await press(renderer, 'tab-Account');
  await press(renderer, 'account-mydata');
  expect(byTestId(renderer, 'privacy-failed')).not.toHaveLength(0);
  await press(renderer, 'privacy-retry');
  expect(textOf(renderer)).toContain('Refused');
  expect(textOf(renderer)).toContain('We could not check who asked');
});
