// Builds the two long-lived objects of the app: the session manager and the API client that shares its tokens.
import { Platform } from 'react-native';
import { API_BASE_URL, APP_VERSION } from '../config.js';
import { createApiClient } from '../api/client.js';
import { createSessionManager } from '../auth/session.js';
import { secureStore } from '../storage/secure-store.js';

export function createServices({ baseUrl = API_BASE_URL, store = secureStore, fetchImpl } = {}) {
  const session = createSessionManager({
    baseUrl,
    store,
    fetchImpl,
    platform: Platform.OS === 'ios' ? 'IOS' : 'ANDROID',
    deviceName: `${Platform.OS} ${String(Platform.Version ?? '')}`.trim().slice(0, 80),
    appVersion: APP_VERSION,
  });
  const api = createApiClient({
    baseUrl,
    fetchImpl,
    getAccessToken: session.getAccessToken,
    refresh: session.refresh,
  });
  return Object.freeze({ session, api });
}
