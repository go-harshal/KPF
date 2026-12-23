/* eslint-env jest */
import { PermissionsAndroid, Platform } from 'react-native';
import { getApps } from '@react-native-firebase/app';
import * as fcm from '@react-native-firebase/messaging';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { memoryStore, renderApp, textOf } from '../test-utils/harness.js';
import { forgetPushToken, pushAvailable, registerBackgroundHandler, startPush, watchPushTaps } from '../src/push/push.js';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

const tick = () => new Promise((done) => setImmediate(done));
const api = () => ({ post: jest.fn(async () => ({ ok: true })) });

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.clearAllMocks();
  Platform.OS = 'android';
  Object.defineProperty(Platform, 'Version', { configurable: true, get: () => 34 });
  getApps.mockReturnValue([{}]);
  jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue(PermissionsAndroid.RESULTS.GRANTED);
});

test('P1-784 a build without a Firebase project does nothing at all', async () => {
  getApps.mockReturnValue([]);
  const a = api();
  startPush({ api: a, locale: 'en', appVersion: '1.0.0' })();
  watchPushTaps(() => {})();
  registerBackgroundHandler();
  await forgetPushToken();
  expect(pushAvailable()).toBe(false);
  expect(fcm.getMessaging).not.toHaveBeenCalled();
  expect(PermissionsAndroid.request).not.toHaveBeenCalled();
  expect(a.post).not.toHaveBeenCalled();
});

test('P1-784 the phone is registered with its language once the customer allows notifications, and again when Google replaces the address', async () => {
  const a = api();
  let replaced;
  const unwatch = jest.fn();
  fcm.onTokenRefresh.mockImplementation((_m, listener) => {
    replaced = listener;
    return unwatch;
  });
  const stop = startPush({ api: a, locale: 'hi', appVersion: '1.0.0' });
  await tick();
  expect(a.post).toHaveBeenCalledWith(
    '/customers/me/devices',
    { platform: 'ANDROID', pushToken: 'fcm-token-for-tests', appVersion: '1.0.0', locale: 'hi' },
    { auth: 'required' },
  );
  replaced('a-new-address-from-google');
  await tick();
  expect(a.post.mock.calls[1][1].pushToken).toBe('a-new-address-from-google');
  stop();
  replaced('after-signing-out');
  await tick();
  expect(a.post).toHaveBeenCalledTimes(2);
  expect(unwatch).toHaveBeenCalled();
});

test('P1-784 nothing is registered when notifications are refused, and a failure from Google stays quiet', async () => {
  const a = api();
  PermissionsAndroid.request.mockResolvedValue(PermissionsAndroid.RESULTS.DENIED);
  startPush({ api: a, locale: 'en', appVersion: '1.0.0' });
  await tick();
  expect(fcm.getToken).not.toHaveBeenCalled();
  PermissionsAndroid.request.mockResolvedValue(PermissionsAndroid.RESULTS.GRANTED);
  fcm.getToken.mockRejectedValueOnce(new Error('no google services'));
  startPush({ api: a, locale: 'en', appVersion: '1.0.0' });
  await tick();
  expect(a.post).not.toHaveBeenCalled();
});

test('P1-785 a tapped message hands on its link, from a closed app and from the background; signing out drops the address', async () => {
  const open = jest.fn();
  let tapped;
  fcm.getInitialNotification.mockResolvedValueOnce({ data: { link: 'app:/orders/o1' } });
  fcm.onNotificationOpenedApp.mockImplementation((_m, listener) => {
    tapped = listener;
    return () => {};
  });
  watchPushTaps(open);
  await tick();
  tapped({ data: { link: 'app:/tickets/t1' } });
  tapped({}); // a message with no link
  expect(open.mock.calls).toEqual([['app:/orders/o1'], ['app:/tickets/t1']]);
  await forgetPushToken();
  expect(fcm.deleteToken).toHaveBeenCalled();
});

test('P1-785 an approved customer who opens the app from a message lands on that order, and the phone is registered', async () => {
  const user = { id: 'u1', fullName: 'Asha Sharma', email: 'asha@example.in', status: 'ACTIVE', createdAt: 'x' };
  fcm.getInitialNotification.mockResolvedValue({ data: { link: 'app:/orders' } });
  const { renderer, server } = await renderApp({
    store: memoryStore('REF-0'),
    routes: {
      'POST /auth/refresh': { data: { user, accessToken: 'ACC', refreshToken: 'REF-1', expiresInSeconds: 600 } },
      'GET /customers/me': { data: { ...user, requestedCustomerTypes: ['TRADER'], approvedCustomerTypes: ['TRADER'], addresses: [] } },
      'GET /catalogue/categories': { items: [], nextCursor: null, requestId: 'r' },
      'GET /catalogue/products': { items: [], nextCursor: null, requestId: 'r' },
      'GET /orders': { items: [], nextCursor: null, requestId: 'r' },
      'POST /customers/me/devices': { data: { id: 'd1' } },
    },
  });
  await tick();
  expect(textOf(renderer)).toContain('You have not placed an order yet.');
  expect(server.calls.filter((c) => c.key === 'POST /customers/me/devices')).toHaveLength(1);
});
