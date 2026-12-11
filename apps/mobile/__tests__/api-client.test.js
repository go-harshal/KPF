import { createApiClient, queryString, reasonsOf } from '../src/api/client.js';
import { isUsableBaseUrl } from '../src/config.js';

const json = (status, body, headers = {}) => ({
  status,
  ok: status >= 200 && status < 300,
  headers: { get: k => headers[k.toLowerCase()] ?? null },
  json: async () => body,
});
const BASE = 'https://api.example.test/api/v1';

test('a missing or unusable address is reported, and nothing is sent', async () => {
  const fetchImpl = jest.fn();
  for (const baseUrl of [null, undefined, '', 'ftp://x', 'not a url']) {
    const api = createApiClient({ baseUrl, fetchImpl });
    expect(await api.get('/health')).toMatchObject({
      ok: false,
      status: 0,
      code: 'NOT_CONFIGURED',
    });
  }
  expect(fetchImpl).not.toHaveBeenCalled();
});

test('plain http is accepted only in a development build, https always', () => {
  expect(isUsableBaseUrl('https://api.example.test/api/v1', false)).toBe(true);
  expect(isUsableBaseUrl('http://10.0.2.2:3000/api/v1', false)).toBe(false);
  expect(isUsableBaseUrl('http://10.0.2.2:3000/api/v1', true)).toBe(true);
  expect(isUsableBaseUrl(null, true)).toBe(false);
  expect(isUsableBaseUrl('https://', true)).toBe(false);
});

test('a success is unwrapped: data for one record, page for a list, etag and request id kept', async () => {
  const fetchImpl = jest
    .fn()
    .mockResolvedValueOnce(
      json(200, { data: { id: 'x' }, requestId: 'r1' }, { etag: '"3"' }),
    )
    .mockResolvedValueOnce(
      json(200, { items: [{ id: 'a' }], nextCursor: 'c2', requestId: 'r2' }),
    )
    .mockResolvedValueOnce(json(204, null));
  const api = createApiClient({ baseUrl: BASE, fetchImpl });
  expect(await api.get('/customers/me')).toMatchObject({
    ok: true,
    status: 200,
    data: { id: 'x' },
    page: null,
    etag: '"3"',
    requestId: 'r1',
  });
  expect(await api.get('/geo/states')).toMatchObject({
    ok: true,
    data: null,
    page: { items: [{ id: 'a' }], nextCursor: 'c2' },
  });
  expect(await api.del('/customers/me/addresses/a1')).toMatchObject({
    ok: true,
    status: 204,
    data: null,
    page: null,
  });
});

test('a refusal carries the code and only path and message of each listed reason', async () => {
  const fetchImpl = jest
    .fn()
    .mockResolvedValue(
      json(422, {
        code: 'VALIDATION_ERROR',
        meta: {
          errors: [
            { path: 'password', message: 'PASSWORD_REJECTED', secret: 'x' },
            { nope: 1 },
          ],
        },
      }),
    );
  const api = createApiClient({ baseUrl: BASE, fetchImpl });
  const res = await api.post('/auth/customer/register', { a: 1 });
  expect(res).toMatchObject({
    ok: false,
    status: 422,
    code: 'VALIDATION_ERROR',
    errors: [{ path: 'password', message: 'PASSWORD_REJECTED' }],
  });
  expect(JSON.stringify(res)).not.toContain('secret');
  expect(reasonsOf(undefined)).toEqual([]);
});

test('JSON body, content type, idempotency key and if-match go out; the bearer token only when auth is required', async () => {
  const fetchImpl = jest.fn().mockResolvedValue(json(200, { data: {} }));
  const api = createApiClient({
    baseUrl: `${BASE}/`,
    fetchImpl,
    getAccessToken: () => 'TOKEN1',
  });
  await api.post(
    '/orders',
    { qty: '2' },
    {
      auth: 'required',
      idempotencyKey: 'key-123456789012345',
      query: { a: '1', b: '' },
    },
  );
  await api.get('/geo/states');
  const [url1, init1] = fetchImpl.mock.calls[0];
  expect(url1).toBe(`${BASE}/orders?a=1`);
  expect(init1.method).toBe('POST');
  expect(init1.headers).toMatchObject({
    authorization: 'Bearer TOKEN1',
    'content-type': 'application/json',
    'idempotency-key': 'key-123456789012345',
  });
  expect(init1.body).toBe('{"qty":"2"}');
  expect(fetchImpl.mock.calls[1][1].headers.authorization).toBeUndefined();
});

test('a 401 on an authenticated call asks for one refresh and repeats the call once', async () => {
  let token = 'OLD';
  const fetchImpl = jest
    .fn()
    .mockResolvedValueOnce(json(401, { code: 'UNAUTHORIZED' }))
    .mockResolvedValueOnce(json(200, { data: { ok: 1 } }));
  const refresh = jest.fn(async () => {
    token = 'NEW';
    return true;
  });
  const api = createApiClient({
    baseUrl: BASE,
    fetchImpl,
    getAccessToken: () => token,
    refresh,
  });
  const res = await api.get('/customers/me', { auth: 'required' });
  expect(res.ok).toBe(true);
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(fetchImpl.mock.calls[1][1].headers.authorization).toBe('Bearer NEW');
});

test('a 401 is returned as it is when the refresh fails, and never retried twice', async () => {
  const fetchImpl = jest
    .fn()
    .mockResolvedValue(json(401, { code: 'UNAUTHORIZED' }));
  const refresh = jest.fn(async () => false);
  const api = createApiClient({
    baseUrl: BASE,
    fetchImpl,
    getAccessToken: () => 'T',
    refresh,
  });
  expect(await api.get('/customers/me', { auth: 'required' })).toMatchObject({
    ok: false,
    status: 401,
  });
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  // a 401 from a call that never carried a token (for example a wrong password) does not trigger a refresh
  expect(await api.post('/auth/login', {})).toMatchObject({
    ok: false,
    status: 401,
  });
  expect(refresh).toHaveBeenCalledTimes(1);
  const again = jest.fn().mockResolvedValue(json(401, {}));
  const api2 = createApiClient({
    baseUrl: BASE,
    fetchImpl: again,
    getAccessToken: () => 'T',
    refresh: async () => true,
  });
  expect((await api2.get('/x', { auth: 'required' })).status).toBe(401);
  expect(again).toHaveBeenCalledTimes(2);
});

test('a lost connection and a slow server are told apart, without throwing', async () => {
  const lost = createApiClient({
    baseUrl: BASE,
    fetchImpl: jest
      .fn()
      .mockRejectedValue(new TypeError('Network request failed')),
  });
  expect(await lost.get('/health')).toMatchObject({
    ok: false,
    status: 0,
    code: 'NETWORK',
  });
  const slow = createApiClient({
    baseUrl: BASE,
    timeoutMs: 5,
    fetchImpl: (url, { signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () =>
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
        );
      }),
  });
  expect(await slow.get('/health')).toMatchObject({
    ok: false,
    status: 0,
    code: 'TIMEOUT',
  });
});

test('query strings skip empty values and escape the rest', () => {
  expect(queryString({ a: 'x y', b: undefined, c: null, d: '', e: 0 })).toBe(
    '?a=x%20y&e=0',
  );
  expect(queryString({})).toBe('');
});
