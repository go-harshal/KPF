// The signed-in state of the app. One object owns: the access token (memory only), the rotating refresh token (secure storage), and the
// answer to "who is signed in and in what state".
//
// Phases: booting (looking at what is saved), notConfigured (no API address), offline (a saved session exists but the server could not
// be reached: the token is KEPT, the person can retry), signedOut, signedIn.
// Refresh tokens rotate: every refresh returns a new one and the old one stops working; using an old one again ends the session on
// the server (D-0091). So there is exactly one refresh at a time (single-flight), and the new token is kept in memory even if saving
// it fails, so the next refresh in the same run still uses the newest one.
import { APP_VERSION, isUsableBaseUrl } from '../config.js';
import { createApiClient } from '../api/client.js';

export function createSessionManager({
  baseUrl,
  store,
  fetchImpl,
  platform = 'ANDROID',
  deviceName,
  appVersion = APP_VERSION,
}) {
  const api = createApiClient({ baseUrl, fetchImpl }); // sign-in calls carry no bearer token
  let state = {
    phase: isUsableBaseUrl(baseUrl) ? 'booting' : 'notConfigured',
    user: null,
  };
  let accessToken = null;
  let refreshToken = null; // newest known refresh token (memory copy)
  let inflight = null;
  const listeners = new Set();

  const publish = next => {
    state = next;
    for (const fn of [...listeners]) fn(state);
  };
  const endSession = async () => {
    accessToken = null;
    refreshToken = null;
    await store.clear();
    publish({ phase: 'signedOut', user: null });
  };
  async function accept(data) {
    accessToken = data.accessToken;
    if (typeof data.refreshToken === 'string') {
      refreshToken = data.refreshToken;
      try {
        await store.setRefreshToken(data.refreshToken);
      } catch {
        // Kept in memory for this run; the person will have to sign in again next time.
      }
    }
    publish({ phase: 'signedIn', user: data.user });
  }

  async function refresh() {
    if (inflight) return inflight;
    inflight = (async () => {
      const token = refreshToken ?? (await store.getRefreshToken());
      if (!token) {
        await endSession();
        return false;
      }
      const res = await api.post('/auth/refresh', { refreshToken: token });
      if (res.ok && res.data?.accessToken) {
        await accept(res.data);
        return true;
      }
      if (res.status === 0) return false; // no connection: keep the saved token and let the caller retry
      if (res.status >= 500 || res.status === 429) return false;
      await endSession(); // 400, 401, 403 and the like: the server will not accept this token again
      return false;
    })().finally(() => {
      inflight = null;
    });
    return inflight;
  }

  return Object.freeze({
    getState: () => state,
    getAccessToken: () => accessToken,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    refresh,

    /** Looks at what is saved and settles on signedIn, signedOut or offline. Safe to call again to retry after "offline". */
    async bootstrap() {
      if (state.phase === 'notConfigured') return state;
      publish({ phase: 'booting', user: null });
      const saved = refreshToken ?? (await store.getRefreshToken());
      if (!saved) {
        publish({ phase: 'signedOut', user: null });
        return state;
      }
      refreshToken = saved;
      const ok = await refresh();
      if (!ok && state.phase === 'booting')
        publish({ phase: 'offline', user: null });
      return state;
    },

    /** identifier: an email address or an Indian mobile number. Returns { ok, status, code }. */
    async login({ identifier, password }) {
      const res = await api.post('/auth/login', {
        identifier: identifier.trim(),
        password,
        platform,
        appVersion,
        ...(deviceName ? { deviceName } : {}),
      });
      if (res.ok && res.data?.accessToken) {
        await accept(res.data);
        return { ok: true, status: res.status, code: null };
      }
      return { ok: false, status: res.status, code: res.code };
    },

    /** Ends the session on the server (best effort) and always on the phone. */
    async logout() {
      const token = accessToken;
      if (token) {
        const out = createApiClient({
          baseUrl,
          fetchImpl,
          getAccessToken: () => token,
        });
        await out.post('/auth/logout', undefined, { auth: 'required' });
      }
      await endSession();
    },
  });
}
