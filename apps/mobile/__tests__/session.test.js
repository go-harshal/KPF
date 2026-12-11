import { createSessionManager } from '../src/auth/session.js';

const BASE = 'https://api.example.test/api/v1';
const json = (status, body) => ({
  status,
  ok: status >= 200 && status < 300,
  headers: { get: () => null },
  json: async () => body,
});
const memoryStore = (initial = null, { failSave = false } = {}) => {
  let token = initial;
  return {
    getRefreshToken: jest.fn(async () => token),
    setRefreshToken: jest.fn(async t => {
      if (failSave) throw new Error('keychain locked');
      token = t;
    }),
    clear: jest.fn(async () => {
      token = null;
    }),
    peek: () => token,
  };
};
const session = (id = 'u1', status = 'ACTIVE') => ({
  user: { id, fullName: 'A', email: 'a@x.test', status, createdAt: 'x' },
  accessToken: 'ACC',
  refreshToken: 'REF2',
  expiresInSeconds: 600,
});

test('without an API address the app says so and never calls out', async () => {
  const fetchImpl = jest.fn();
  const m = createSessionManager({
    baseUrl: null,
    store: memoryStore(),
    fetchImpl,
  });
  expect(m.getState().phase).toBe('notConfigured');
  await m.bootstrap();
  expect(m.getState().phase).toBe('notConfigured');
  expect(fetchImpl).not.toHaveBeenCalled();
});

test('nothing saved: signed out, no call made', async () => {
  const fetchImpl = jest.fn();
  const m = createSessionManager({
    baseUrl: BASE,
    store: memoryStore(null),
    fetchImpl,
  });
  await m.bootstrap();
  expect(m.getState()).toEqual({ phase: 'signedOut', user: null });
  expect(fetchImpl).not.toHaveBeenCalled();
});

test('a saved refresh token is exchanged at start: the new one is saved and the access token stays in memory', async () => {
  const store = memoryStore('REF1');
  const fetchImpl = jest.fn().mockResolvedValue(json(200, { data: session() }));
  const m = createSessionManager({ baseUrl: BASE, store, fetchImpl });
  await m.bootstrap();
  expect(m.getState()).toMatchObject({ phase: 'signedIn', user: { id: 'u1' } });
  expect(m.getAccessToken()).toBe('ACC');
  expect(store.peek()).toBe('REF2');
  expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({
    refreshToken: 'REF1',
  });
});

test('a refusal at start (401) clears the saved token; a lost connection keeps it and reports offline', async () => {
  const refused = memoryStore('REF1');
  const m1 = createSessionManager({
    baseUrl: BASE,
    store: refused,
    fetchImpl: jest.fn().mockResolvedValue(json(401, { code: 'UNAUTHORIZED' })),
  });
  await m1.bootstrap();
  expect(m1.getState().phase).toBe('signedOut');
  expect(refused.peek()).toBeNull();

  const kept = memoryStore('REF1');
  const m2 = createSessionManager({
    baseUrl: BASE,
    store: kept,
    fetchImpl: jest.fn().mockRejectedValue(new TypeError('offline')),
  });
  await m2.bootstrap();
  expect(m2.getState().phase).toBe('offline');
  expect(kept.peek()).toBe('REF1');

  const down = memoryStore('REF1');
  const m3 = createSessionManager({
    baseUrl: BASE,
    store: down,
    fetchImpl: jest.fn().mockResolvedValue(json(503, {})),
  });
  await m3.bootstrap();
  expect(m3.getState().phase).toBe('offline');
  expect(down.peek()).toBe('REF1');
});

test('offline can be retried and then signs in', async () => {
  const store = memoryStore('REF1');
  const fetchImpl = jest
    .fn()
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce(json(200, { data: session() }));
  const m = createSessionManager({ baseUrl: BASE, store, fetchImpl });
  await m.bootstrap();
  expect(m.getState().phase).toBe('offline');
  await m.bootstrap();
  expect(m.getState().phase).toBe('signedIn');
});

test('two refreshes at once make one call (the old token must not be used twice)', async () => {
  const store = memoryStore('REF1');
  let release;
  const gate = new Promise(r => (release = r));
  const fetchImpl = jest.fn(async () => {
    await gate;
    return json(200, { data: session() });
  });
  const m = createSessionManager({ baseUrl: BASE, store, fetchImpl });
  const a = m.refresh();
  const b = m.refresh();
  release();
  expect(await Promise.all([a, b])).toEqual([true, true]);
  expect(fetchImpl).toHaveBeenCalledTimes(1);
});

test('if saving the rotated token fails, the newest token is still used for the next refresh in this run', async () => {
  const store = memoryStore('REF1', { failSave: true });
  const fetchImpl = jest
    .fn()
    .mockResolvedValueOnce(json(200, { data: session() }))
    .mockResolvedValueOnce(
      json(200, { data: { ...session(), refreshToken: 'REF3' } }),
    );
  const m = createSessionManager({ baseUrl: BASE, store, fetchImpl });
  await m.bootstrap();
  await m.refresh();
  expect(JSON.parse(fetchImpl.mock.calls[1][1].body)).toEqual({
    refreshToken: 'REF2',
  });
});

test('login sends the identifier and password with device details, keeps the refresh token, and never keeps the password', async () => {
  const store = memoryStore(null);
  const fetchImpl = jest
    .fn()
    .mockResolvedValue(json(200, { data: session('u9', 'PENDING_APPROVAL') }));
  const m = createSessionManager({
    baseUrl: BASE,
    store,
    fetchImpl,
    platform: 'IOS',
    deviceName: 'Test phone',
    appVersion: '1.2.3',
  });
  const res = await m.login({
    identifier: '  a@x.test ',
    password: 'secret-password-1',
  });
  expect(res).toEqual({ ok: true, status: 200, code: null });
  expect(JSON.parse(fetchImpl.mock.calls[0][1].body)).toEqual({
    identifier: 'a@x.test',
    password: 'secret-password-1',
    platform: 'IOS',
    appVersion: '1.2.3',
    deviceName: 'Test phone',
  });
  expect(m.getState()).toMatchObject({
    phase: 'signedIn',
    user: { status: 'PENDING_APPROVAL' },
  });
  expect(store.peek()).toBe('REF2');
  expect(JSON.stringify(m.getState())).not.toContain('secret-password-1');
});

test('a wrong password and a locked account both come back as a plain refusal with the status and code', async () => {
  const m = createSessionManager({
    baseUrl: BASE,
    store: memoryStore(null),
    fetchImpl: jest
      .fn()
      .mockResolvedValueOnce(json(401, { code: 'INVALID_CREDENTIALS' }))
      .mockResolvedValueOnce(json(429, { code: 'RATE_LIMITED' })),
  });
  expect(await m.login({ identifier: 'a@x.test', password: 'x' })).toEqual({
    ok: false,
    status: 401,
    code: 'INVALID_CREDENTIALS',
  });
  expect(await m.login({ identifier: 'a@x.test', password: 'x' })).toEqual({
    ok: false,
    status: 429,
    code: 'RATE_LIMITED',
  });
  expect(m.getState().phase).toBe('booting');
});

test('logout calls the server with the access token, then clears everything even if the call fails', async () => {
  const store = memoryStore(null);
  const fetchImpl = jest
    .fn()
    .mockResolvedValueOnce(json(200, { data: session() }))
    .mockRejectedValueOnce(new TypeError('offline'));
  const m = createSessionManager({ baseUrl: BASE, store, fetchImpl });
  await m.login({ identifier: 'a@x.test', password: 'p' });
  await m.logout();
  expect(fetchImpl.mock.calls[1][0]).toBe(`${BASE}/auth/logout`);
  expect(fetchImpl.mock.calls[1][1].headers.authorization).toBe('Bearer ACC');
  expect(m.getState()).toEqual({ phase: 'signedOut', user: null });
  expect(m.getAccessToken()).toBeNull();
  expect(store.peek()).toBeNull();
});

test('listeners hear every change and can stop listening', async () => {
  const m = createSessionManager({
    baseUrl: BASE,
    store: memoryStore(null),
    fetchImpl: jest.fn(),
  });
  const seen = [];
  const stop = m.subscribe(s => seen.push(s.phase));
  await m.bootstrap();
  stop();
  await m.bootstrap();
  expect(seen).toEqual(['booting', 'signedOut']);
});
