/* global globalThis */
// The API client. One place that knows the address, the JSON shapes, the sign-in header and how to read an error.
//
// - It never throws for an HTTP error: every call returns { ok, status, data, page, code, errors, requestId, etag }. A lost
//   connection is { ok: false, status: 0, code: 'NETWORK' } and a slow one { code: 'TIMEOUT' }.
// - A call made with auth: 'required' carries the access token. If the server answers 401, the client asks `refresh()` once for a
//   new token (the session manager makes sure only one refresh runs at a time) and repeats the call once.
// - Nothing is logged here. Tokens, passwords and bodies never go to the console.
import { isUsableBaseUrl } from '../config.js';

const DEFAULT_TIMEOUT_MS = 20000;

/** Query string from an object, skipping undefined, null and empty values. */
export function queryString(params = {}) {
  const parts = [];
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    parts.push(`${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`);
  }
  return parts.length ? `?${parts.join('&')}` : '';
}

/** The reason codes of a refused request: [{ path, message }] from body.meta.errors (nothing else is trusted). */
export function reasonsOf(body) {
  const list = body?.meta?.errors;
  if (!Array.isArray(list)) return [];
  return list
    .filter(e => e && typeof e.message === 'string')
    .map(e => ({
      path: typeof e.path === 'string' ? e.path : '',
      message: e.message,
    }));
}

export const newKey = () =>
  globalThis.crypto?.randomUUID
    ? globalThis.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}-kpf-app`;

/**
 * baseUrl: the API address (see config.js). getAccessToken(): the current access token or null. refresh(): ask the session manager for
 * a new access token; resolves to true when one was obtained. fetchImpl and timeoutMs exist for tests.
 */
export function createApiClient({
  baseUrl,
  getAccessToken = () => null,
  refresh = async () => false,
  fetchImpl,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  const doFetch = fetchImpl ?? ((...args) => globalThis.fetch(...args));

  async function once(
    method,
    path,
    { body, query, auth, idempotencyKey, ifMatch, headers: extra, raw, timeoutMs: wait = timeoutMs },
  ) {
    if (!isUsableBaseUrl(baseUrl))
      return {
        ok: false,
        status: 0,
        data: null,
        code: 'NOT_CONFIGURED',
        errors: [],
      };
    const headers = { accept: 'application/json', ...extra };
    if (body !== undefined && !raw) headers['content-type'] = 'application/json';
    if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
    if (ifMatch) headers['if-match'] = ifMatch;
    if (auth === 'required') {
      const token = getAccessToken();
      if (token) headers.authorization = `Bearer ${token}`;
    }
    const controller =
      typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller
      ? setTimeout(() => controller.abort(), wait)
      : null;
    let res;
    try {
      res = await doFetch(
        `${baseUrl.replace(/\/+$/, '')}${path}${queryString(query)}`,
        {
          method,
          headers,
          body: body === undefined || raw ? body : JSON.stringify(body),
          signal: controller?.signal,
        },
      );
    } catch (err) {
      return {
        ok: false,
        status: 0,
        data: null,
        code: err?.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK',
        errors: [],
      };
    } finally {
      if (timer) clearTimeout(timer);
    }
    const parsed =
      res.status === 204 ? null : await res.json().catch(() => null);
    const requestId =
      parsed?.requestId ?? res.headers?.get?.('x-request-id') ?? null;
    if (res.ok) {
      const isPage = parsed && Array.isArray(parsed.items);
      return {
        ok: true,
        status: res.status,
        data: isPage ? null : parsed?.data ?? null,
        page: isPage
          ? { items: parsed.items, nextCursor: parsed.nextCursor ?? null }
          : null,
        etag: res.headers?.get?.('etag') ?? null,
        requestId,
        errors: [],
      };
    }
    return {
      ok: false,
      status: res.status,
      data: null,
      code: parsed?.code ?? null,
      errors: reasonsOf(parsed),
      requestId,
    };
  }

  async function request(method, path, options = {}) {
    const opts = { auth: 'none', ...options };
    const first = await once(method, path, opts);
    if (first.status === 401 && opts.auth === 'required') {
      const renewed = await refresh();
      if (renewed) return once(method, path, opts);
    }
    return first;
  }

  /** An image source for a stored picture (GET /assets/{id}/content needs the sign-in), for the native Image component. */
  const assetSource = assetId => {
    const token = getAccessToken();
    return {
      uri: `${baseUrl.replace(/\/+$/, '')}/assets/${encodeURIComponent(assetId)}/content`,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    };
  };

  /** An image source for a picture open to anyone (the business logo), or null while no server is configured. */
  const publicSource = path =>
    isUsableBaseUrl(baseUrl) ? { uri: `${baseUrl.replace(/\/+$/, '')}${path}` } : null;

  /** Where a signed-in file (an invoice) is fetched from, and the header that goes with it; null while no server is configured. */
  const fileSource = path => {
    if (!isUsableBaseUrl(baseUrl)) return null;
    const token = getAccessToken();
    return { uri: `${baseUrl.replace(/\/+$/, '')}${path}`, headers: token ? { authorization: `Bearer ${token}` } : {} };
  };

  return Object.freeze({
    fileSource,
    assetSource,
    publicSource,
    get: (path, options) => request('GET', path, options),
    post: (path, body, options) => request('POST', path, { ...options, body }),
    patch: (path, body, options) =>
      request('PATCH', path, { ...options, body }),
    put: (path, body, options) => request('PUT', path, { ...options, body }),
    /** A file's bytes, sent as they are; the caller names the content type in `headers`. */
    putBytes: (path, body, options) =>
      request('PUT', path, { ...options, body, raw: true }),
    del: (path, options) => request('DELETE', path, options),
  });
}
