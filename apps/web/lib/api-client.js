// Browser-side calls to the API through the portal's own relay (/bff/api/...). The page never sees a token. A refused session
// (401) sends the person to sign in. Answers are returned, never thrown, so screens can show a message for each case.
// A full page load on sign-out is intended: it drops everything the page cached about the person.
// eslint-disable-next-line @next/next/no-location-assign-relative-destination
const goToSignIn = () => (window.location.href = '/login');

// The reasons an error answer lists (for example why a product cannot be published): [{path, message}], or [] when there are none.
const reasonsOf = (body) =>
  Array.isArray(body?.meta?.errors)
    ? body.meta.errors.map((e) => ({ path: String(e?.path ?? ''), message: String(e?.message ?? '') }))
    : [];

// The fixed code an upload refusal carries (for example FILE_TOO_LARGE), or null.
const reasonCodeOf = (body) => (typeof body?.meta?.reason === 'string' ? body.meta.reason : null);

export async function apiGet(path, { fetchImpl = fetch, onSignedOut = goToSignIn } = {}) {
  let res;
  try {
    res = await fetchImpl(`/bff/api${path}`, { headers: { accept: 'application/json' }, credentials: 'same-origin' });
  } catch {
    return { ok: false, status: 0, data: null, code: 'NETWORK' };
  }
  if (res.status === 401) onSignedOut();
  const body = await res.json().catch(() => null);
  if (res.ok) return { ok: true, status: res.status, data: body?.data ?? body, page: body, etag: res.headers.get('etag') };
  return { ok: false, status: res.status, data: null, code: body?.code ?? null, errors: reasonsOf(body), reason: reasonCodeOf(body) };
}

/** One value per attempt for the Idempotency-Key header. */
export const newKey = () =>
  globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}-kpf`;

/** Builds "?a=1&b=2" from the entries that have a value. Values are encoded. */
export function query(params) {
  const q = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  return q ? `?${q}` : '';
}

/** Every item of a paged list, up to a safe number of pages (2,000 items). null when any page is refused or fails. */
export async function apiGetAll(path, params = {}, options = undefined) {
  const out = [];
  let cursor;
  for (let i = 0; i < 20; i += 1) {
    const res = await apiGet(`${path}${query({ ...params, limit: 100, cursor })}`, options);
    if (!res.ok) return null;
    out.push(...(res.page?.items ?? []));
    cursor = res.page?.nextCursor;
    if (!cursor) break;
  }
  return out;
}

/** A date-time in Indian time for the person's language. */
export function formatWhen(iso, lang) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat(lang === 'hi' ? 'hi-IN' : 'en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Kolkata',
  }).format(d);
}

/**
 * A change (PATCH or similar) with a JSON body. The CSRF value is read from the cookie the sign-in left for the page and sent back as a
 * header; the server still checks it. `ifMatch` is the version quoted from an earlier read.
 */
export async function apiSend(
  method,
  path,
  body,
  { ifMatch, idempotencyKey, fetchImpl = fetch, cookieText = typeof document === 'undefined' ? '' : document.cookie } = {},
) {
  const csrf = /(?:^|;\s*)__Host-kpf_csrf=([^;]*)/.exec(cookieText)?.[1];
  const headers = { accept: 'application/json', 'content-type': 'application/json' };
  if (csrf) headers['x-csrf-token'] = decodeURIComponent(csrf);
  if (ifMatch) headers['if-match'] = ifMatch;
  if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
  let res;
  try {
    res = await fetchImpl(`/bff/api${path}`, { method, headers, body: JSON.stringify(body), credentials: 'same-origin' });
  } catch {
    return { ok: false, status: 0, data: null, code: 'NETWORK' };
  }
  const parsed = await res.json().catch(() => null);
  if (res.ok) return { ok: true, status: res.status, data: parsed?.data ?? parsed, etag: res.headers.get('etag') };
  return { ok: false, status: res.status, data: null, code: parsed?.code ?? null, errors: reasonsOf(parsed), reason: reasonCodeOf(parsed) };
}

/**
 * Confirms the signed-in person again with an authenticator or recovery code (step-up). On success the server notes the time, and the
 * action that was refused with STEP_UP_REQUIRED can be sent again. The code is sent once, only to the portal's own relay.
 */
export async function reauthenticate(
  code,
  { fetchImpl = fetch, cookieText = typeof document === 'undefined' ? '' : document.cookie } = {},
) {
  const csrf = /(?:^|;\s*)__Host-kpf_csrf=([^;]*)/.exec(cookieText)?.[1];
  const headers = { accept: 'application/json', 'content-type': 'application/json' };
  if (csrf) headers['x-csrf-token'] = decodeURIComponent(csrf);
  let res;
  try {
    res = await fetchImpl('/bff/auth/mfa', {
      method: 'POST',
      headers,
      body: JSON.stringify({ challengeId: 'reauth', code }),
      credentials: 'same-origin',
    });
  } catch {
    return { ok: false, status: 0, data: null, code: 'NETWORK' };
  }
  const parsed = await res.json().catch(() => null);
  if (res.ok) return { ok: true, status: res.status, data: parsed?.data ?? parsed };
  return { ok: false, status: res.status, data: null, code: parsed?.code ?? null };
}
