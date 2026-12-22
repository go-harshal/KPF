// Backend-for-frontend for the management portal (D-0143). The browser never holds the API token:
//   - sign-in goes through /bff/auth/login and /bff/auth/mfa, which set the session as an HttpOnly "__Host-" cookie;
//   - every other call goes through /bff/api/..., which adds the cookie to the API call and strips tokens from answers;
//   - a second, readable cookie carries the API's CSRF token (double submit) and is sent back by the page as X-CSRF-Token.
// Pure functions plus createBff({ apiOrigin, fetchImpl }) so everything is testable with a fake fetch. No secrets are kept here.

export const ADMIN_COOKIE = '__Host-kpf_admin';
export const CSRF_COOKIE = '__Host-kpf_csrf';
// The session of a customer finishing a staff-assisted sign-up on the public pages (D-0232). HttpOnly: the page never sees it.
export const HANDOFF_COOKIE = '__Host-kpf_handoff';
export const MAX_BODY_BYTES = 1024 * 1024;
// The bytes of one picture (PUT /assets/{id}/content). The API enforces the real cap for the purpose (5 MiB by default) before it reads a
// byte; this is only the portal's own ceiling, the same as the API's hard ceiling for any upload (D-0102).
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const UPLOAD_PATH = /^\/api\/v1\/assets\/[a-f0-9]{24}\/content$/;
const UPSTREAM_TIMEOUT_MS = 30_000;
const METHODS_WITH_BODY = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const ALLOWED_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
// Everything under auth/ has its own BFF route (login, mfa, claim, activate, forgot, reset, logout), except these two, which only need the session.
const AUTH_PATHS_VIA_PROXY = new Set(['auth/admin/mfa/enrol', 'auth/admin/mfa/confirm']);
const FORWARD_REQUEST_HEADERS = ['content-type', 'accept', 'accept-language', 'idempotency-key', 'if-match', 'x-request-id', 'user-agent'];
const RETURN_RESPONSE_HEADERS = ['content-type', 'etag', 'retry-after', 'content-disposition', 'x-request-id', 'content-language'];
const TOKEN_KEYS = new Set(['accessToken', 'refreshToken', 'sessionToken']);

// In production the API must be reached over https. The one exception has to be asked for (KPF_API_ORIGIN_PRIVATE_HTTP=true): plain http
// to a single-word host name, which only resolves inside a private container network, never on the internet (D-0234).
const PRIVATE_NAME = /^(?!localhost$)[a-z][a-z0-9-]{0,62}$/;

export function parseApiOrigin(value, { production = false, privateHttp = false } = {}) {
  if (!value) return null;
  let u;
  try {
    u = new URL(value);
  } catch {
    return null;
  }
  if (!['http:', 'https:'].includes(u.protocol) || u.pathname !== '/' || u.search || u.hash || u.username || u.password) return null;
  if (production && u.protocol !== 'https:' && !(privateHttp && PRIVATE_NAME.test(u.hostname))) return null;
  return u.origin;
}

export function parseCookies(header) {
  const out = {};
  for (const part of String(header ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const name = part.slice(0, i).trim();
    if (name && !(name in out)) out[name] = part.slice(i + 1).trim();
  }
  return out;
}

/** Set-Cookie lines for a new session. "__Host-" cookies must be Secure, Path=/ and have no Domain. */
export function sessionCookies({ accessToken, csrfToken, maxAgeSeconds }) {
  const age = Math.max(1, Math.floor(maxAgeSeconds));
  const base = `Path=/; Secure; SameSite=Strict; Max-Age=${age}`;
  return [`${ADMIN_COOKIE}=${accessToken}; HttpOnly; ${base}`, `${CSRF_COOKIE}=${csrfToken}; ${base}`];
}

export function clearedCookies() {
  const base = 'Path=/; Secure; SameSite=Strict; Max-Age=0';
  return [`${ADMIN_COOKIE}=; HttpOnly; ${base}`, `${CSRF_COOKIE}=; ${base}`];
}

/** Removes accessToken and refreshToken at any depth, so a token can never reach the page's JavaScript. */
export function stripTokens(value) {
  if (Array.isArray(value)) return value.map(stripTokens);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .filter(([k]) => !TOKEN_KEYS.has(k))
        .map(([k, v]) => [k, stripTokens(v)]),
    );
  return value;
}

/** Turns /bff/api/<segments> into an API path, or null when anything about it is unsafe. */
export function upstreamPath(segments) {
  if (!Array.isArray(segments) || segments.length === 0 || segments.length > 12) return null;
  for (const s of segments) {
    if (typeof s !== 'string' || s === '' || s === '.' || s === '..' || !/^[A-Za-z0-9._~-]+$/.test(s)) return null;
  }
  const joined = segments.join('/');
  if (joined.startsWith('auth/') && !AUTH_PATHS_VIA_PROXY.has(joined)) return null;
  return `/api/v1/${joined}`;
}

const NO_STORE = { 'cache-control': 'no-store' };

export function problemResponse(status, code, title, detail, extraHeaders = {}) {
  return new Response(JSON.stringify({ type: `about:blank#${code}`, title, status, code, detail }), {
    status,
    headers: { 'content-type': 'application/problem+json', ...NO_STORE, ...extraHeaders },
  });
}

function withCookies(response, cookies) {
  for (const c of cookies) response.headers.append('set-cookie', c);
  return response;
}

/** A browser sends Origin on cross-site and on same-site POSTs; if it is there it must be this site. */
export function sameOrigin(request) {
  const origin = request.headers.get('origin');
  if (origin === null) return true;
  try {
    return new URL(origin).host === request.headers.get('host');
  } catch {
    return false;
  }
}

async function readBody(request, limit = MAX_BODY_BYTES) {
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > limit) return { tooLarge: true };
  const buf = new Uint8Array(await request.arrayBuffer());
  if (buf.byteLength > limit) return { tooLarge: true };
  return { bytes: buf };
}

export function createBff({ apiOrigin, fetchImpl = fetch }) {
  const notConfigured = () =>
    problemResponse(503, 'BFF_NOT_CONFIGURED', 'Not available', 'The portal is not connected to the service yet.');
  const unreachable = () =>
    problemResponse(502, 'API_UNREACHABLE', 'Service unavailable', 'The service did not answer. Try again shortly.');

  function upstream(path, { method, headers = {}, body, token, csrf, request }) {
    const h = new Headers();
    for (const name of FORWARD_REQUEST_HEADERS) {
      const v = request?.headers.get(name);
      if (v) h.set(name, v);
    }
    for (const [k, v] of Object.entries(headers)) h.set(k, v);
    if (token) h.set('cookie', `${ADMIN_COOKIE}=${token}`);
    if (csrf) h.set('x-csrf-token', csrf);
    // The client address, for the API's own rate limits. The portal must run behind the load balancer that sets this header.
    const xff = request?.headers.get('x-forwarded-for');
    if (xff) h.set('x-forwarded-for', xff);
    return fetchImpl(apiOrigin + path, { method, headers: h, body, redirect: 'manual', signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
  }

  async function jsonBody(request) {
    if (!(request.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) return { error: 415 };
    const b = await readBody(request);
    if (b.tooLarge) return { error: 413 };
    try {
      return { value: JSON.parse(new TextDecoder().decode(b.bytes)), bytes: b.bytes };
    } catch {
      return { error: 400 };
    }
  }
  const bodyProblem = (code) =>
    code === 415
      ? problemResponse(415, 'UNSUPPORTED_MEDIA_TYPE', 'Unsupported content', 'Send JSON.')
      : code === 413
        ? problemResponse(413, 'BODY_TOO_LARGE', 'Request too large', 'The request is too large.')
        : problemResponse(400, 'BAD_JSON', 'Bad request', 'The request body is not valid JSON.');

  /**
   * Passes an API answer to the browser: tokens removed from JSON, only safe headers, never cached.
   * `keepSessionOn401` lists problem codes whose 401 does NOT mean the session ended (a wrong re-authentication code).
   */
  async function relay(res, extraCookies = [], keepSessionOn401 = [], { staff = true } = {}) {
    const out = new Headers(NO_STORE);
    for (const name of RETURN_RESPONSE_HEADERS) {
      const v = res.headers.get(name);
      if (v) out.set(name, v);
    }
    const type = (res.headers.get('content-type') ?? '').toLowerCase();
    let response;
    let keepSession = false;
    if (res.status === 204 || res.status === 304) response = new Response(null, { status: res.status, headers: out });
    else if (type.includes('json')) {
      let parsed;
      try {
        parsed = await res.json();
      } catch {
        return unreachable();
      }
      keepSession = res.status === 401 && keepSessionOn401.includes(parsed?.code);
      response = new Response(JSON.stringify(stripTokens(parsed)), { status: res.status, headers: out });
    } else {
      out.set('x-content-type-options', 'nosniff');
      response = new Response(res.body, { status: res.status, headers: out });
    }
    // A refused session means it ended or was revoked: drop the cookies so the page sends the person to sign in.
    return withCookies(response, staff && res.status === 401 && !keepSession ? [...clearedCookies(), ...extraCookies] : extraCookies);
  }

  /** Sets the cookies when an API answer holds a new session; the body goes on without tokens. */
  async function relayWithSession(res, keepSessionOn401 = []) {
    if (res.status !== 200 || !(res.headers.get('content-type') ?? '').includes('json')) return relay(res, [], keepSessionOn401);
    let parsed;
    try {
      parsed = await res.clone().json();
    } catch {
      return unreachable();
    }
    const session = parsed?.data?.session;
    const csrfToken = res.headers.get('x-csrf-token');
    if (parsed?.data?.resultType === 'AUTHENTICATED' && typeof session?.accessToken === 'string' && csrfToken) {
      return relay(res, sessionCookies({ accessToken: session.accessToken, csrfToken, maxAgeSeconds: session.expiresInSeconds }));
    }
    return relay(res, [], keepSessionOn401);
  }

  const guard = (request) => {
    if (!apiOrigin) return notConfigured();
    if (!sameOrigin(request)) return problemResponse(403, 'CROSS_SITE', 'Refused', 'This request did not come from the portal.');
    return null;
  };

  async function publicPost(request, apiPath) {
    const g = guard(request);
    if (g) return g;
    const b = await jsonBody(request);
    if (b.error) return bodyProblem(b.error);
    try {
      const res = await upstream(apiPath, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: b.bytes,
        request,
      });
      return await relay(res);
    } catch {
      return unreachable();
    }
  }

  const handoffCookie = (value, maxAge) => `${HANDOFF_COOKIE}=${value}; HttpOnly; Path=/; Secure; SameSite=Strict; Max-Age=${maxAge}`;

  /** A call on behalf of the hand-off session. The API's 401 here ends that session only; the staff cookies are not touched. */
  async function handoffCall(request, apiPath, method) {
    const g = guard(request);
    if (g) return g;
    const token = parseCookies(request.headers.get('cookie'))[HANDOFF_COOKIE];
    if (!token) return problemResponse(401, 'HANDOFF_SESSION_ENDED', 'Link needed', 'Open the sign-up link again.');
    let bytes;
    if (method !== 'GET') {
      const b = await jsonBody(request);
      if (b.error) return bodyProblem(b.error);
      bytes = b.bytes;
    }
    try {
      const res = await upstream(apiPath, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(bytes ? { 'content-type': 'application/json' } : {}) },
        body: bytes,
        request,
      });
      const ended = res.status === 401 || (apiPath.endsWith('/submit') && res.status === 200);
      return await relay(res, ended ? [handoffCookie('', 0)] : [], [], { staff: false });
    } catch {
      return unreachable();
    }
  }

  return {
    // Public customer pages (D-0232). No staff session is read or made.
    customerVerify: (request) => publicPost(request, '/api/v1/auth/email/verify'),
    customerReset: (request) => publicPost(request, '/api/v1/auth/password/reset'),
    async handoffRedeem(request) {
      const g = guard(request);
      if (g) return g;
      const b = await jsonBody(request);
      if (b.error) return bodyProblem(b.error);
      try {
        const res = await upstream('/api/v1/handoff/redeem', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: b.bytes,
          request,
        });
        if (res.status !== 200) return await relay(res, [], [], { staff: false });
        const parsed = await res.clone().json();
        const token = parsed?.data?.sessionToken;
        if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{16,512}$/.test(token)) return unreachable();
        const seconds = Math.max(1, Math.floor((Date.parse(parsed.data.expiresAt) - Date.now()) / 1000) || 3600);
        return await relay(res, [handoffCookie(token, seconds)], [], { staff: false });
      } catch {
        return unreachable();
      }
    },
    handoffDraft: (request) => handoffCall(request, '/api/v1/handoff/draft', request.method === 'PATCH' ? 'PATCH' : 'GET'),
    handoffVerify: (request) => handoffCall(request, '/api/v1/handoff/email/verify', 'POST'),
    handoffSubmit: (request) => handoffCall(request, '/api/v1/handoff/submit', 'POST'),

    async login(request) {
      const g = guard(request);
      if (g) return g;
      const b = await jsonBody(request);
      if (b.error) return bodyProblem(b.error);
      try {
        const res = await upstream('/api/v1/auth/admin/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: b.bytes,
          request,
        });
        return await relayWithSession(res);
      } catch {
        return unreachable();
      }
    },

    // The one-time claim of the Super Admin account (first set-up). The API answers 201 with a restricted activation session, which can
    // only enrol the authenticator; the token is kept in the HttpOnly cookie like any other session and never reaches the page.
    async claim(request) {
      const g = guard(request);
      if (g) return g;
      const b = await jsonBody(request);
      if (b.error) return bodyProblem(b.error);
      try {
        const res = await upstream('/api/v1/auth/admin/bootstrap/claim', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: b.bytes,
          request,
        });
        if (res.status === 201 && (res.headers.get('content-type') ?? '').includes('json')) {
          const parsed = await res.clone().json();
          const csrfToken = res.headers.get('x-csrf-token');
          if (typeof parsed?.data?.accessToken === 'string' && csrfToken)
            return relay(
              res,
              sessionCookies({ accessToken: parsed.data.accessToken, csrfToken, maxAgeSeconds: parsed.data.expiresInSeconds }),
            );
        }
        // A refused claim is a 401 too, but there was no session to end: leave any cookies alone.
        return await relay(res, [], ['BOOTSTRAP_CLAIM_INVALID']);
      } catch {
        return unreachable();
      }
    },

    // Public staff routes that need no session and make none, so no cookie is set. The token and the password pass straight through and are
    // neither kept nor logged here.
    //   activate  a new staff member sets the first password with the e-mailed link (D-0188)
    //   forgot    a staff member asks for a password reset link (D-0189); the API answers the same for every address
    //   reset     a staff member chooses a new password with the e-mailed link (D-0189)
    activate: (request) => publicPost(request, '/api/v1/auth/admin/activation/claim'),
    forgot: (request) => publicPost(request, '/api/v1/auth/admin/password/forgot'),
    reset: (request) => publicPost(request, '/api/v1/auth/admin/password/reset'),

    // Finishes a sign-in with the one-time challenge, or (challengeId "reauth") confirms identity again for a sensitive action.
    async mfa(request) {
      const g = guard(request);
      if (g) return g;
      const b = await jsonBody(request);
      if (b.error) return bodyProblem(b.error);
      const cookies = parseCookies(request.headers.get('cookie'));
      const reauth = b.value?.challengeId === 'reauth';
      if (reauth && !cookies[ADMIN_COOKIE]) return problemResponse(401, 'UNAUTHENTICATED', 'Sign in required', 'Sign in again.');
      try {
        const res = await upstream('/api/v1/auth/admin/mfa/challenge', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: b.bytes,
          token: reauth ? cookies[ADMIN_COOKIE] : undefined,
          csrf: reauth ? request.headers.get('x-csrf-token') : undefined,
          request,
        });
        // A wrong re-authentication code is a 401 too, but the session behind it is still good: do not sign the person out.
        return await relayWithSession(res, reauth ? ['MFA_CODE_INVALID'] : []);
      } catch {
        return unreachable();
      }
    },

    // Ends the session at the API (best effort) and always clears the cookies.
    async logout(request) {
      const g = guard(request);
      if (g) return g;
      const cookies = parseCookies(request.headers.get('cookie'));
      const token = cookies[ADMIN_COOKIE];
      if (token) {
        try {
          await upstream('/api/v1/auth/logout', {
            method: 'POST',
            token,
            csrf: request.headers.get('x-csrf-token') ?? cookies[CSRF_COOKIE],
            request,
          });
        } catch {
          // The cookies are cleared anyway; the session also expires on its own.
        }
      }
      return withCookies(new Response(null, { status: 204, headers: NO_STORE }), clearedCookies());
    },

    // Everything else the portal asks of the API.
    async proxy(request, segments) {
      if (!apiOrigin) return notConfigured();
      const method = request.method.toUpperCase();
      if (!ALLOWED_METHODS.has(method)) return problemResponse(405, 'METHOD_NOT_ALLOWED', 'Not allowed', 'This method is not available.');
      if (method !== 'GET' && !sameOrigin(request))
        return problemResponse(403, 'CROSS_SITE', 'Refused', 'This request did not come from the portal.');
      const path = upstreamPath(segments);
      if (!path) return problemResponse(404, 'NOT_FOUND', 'Not found', 'There is nothing here.');
      const search = new URL(request.url).search;
      if (search.length > 2000) return problemResponse(414, 'URL_TOO_LONG', 'Request too long', 'The address is too long.');
      const token = parseCookies(request.headers.get('cookie'))[ADMIN_COOKIE];
      if (!token) return problemResponse(401, 'UNAUTHENTICATED', 'Sign in required', 'Sign in to continue.');
      // The one route that carries raw bytes: a picture upload. It alone gets the upload token header and a bigger body limit.
      const isUpload = method === 'PUT' && UPLOAD_PATH.test(path);
      const extraHeaders = {};
      if (isUpload) {
        const uploadToken = request.headers.get('x-upload-token');
        if (uploadToken) extraHeaders['x-upload-token'] = uploadToken;
      }
      let body;
      if (METHODS_WITH_BODY.has(method)) {
        const b = await readBody(request, isUpload ? MAX_UPLOAD_BYTES : MAX_BODY_BYTES);
        if (b.tooLarge) return bodyProblem(413);
        if (b.bytes.byteLength) body = b.bytes;
      }
      try {
        const res = await upstream(path + search, {
          method,
          headers: extraHeaders,
          body,
          token,
          csrf: request.headers.get('x-csrf-token'),
          request,
        });
        // A wrong authenticator code while confirming the set-up is a 401 too, but the activation session is still good.
        return await relay(res, [], path === '/api/v1/auth/admin/mfa/confirm' ? ['MFA_CODE_INVALID'] : []);
      } catch {
        return unreachable();
      }
    },

    // The business logo (PRD 17.2; D-0300). Public: no cookie goes to the API and none comes back.
    async logo(request) {
      if (!apiOrigin) return notConfigured();
      try {
        const res = await upstream('/api/v1/brand/logo', { method: 'GET', request });
        const type = res.headers.get('content-type') ?? '';
        if (res.status !== 200 || !/^image\/(png|jpeg|webp)$/.test(type))
          return problemResponse(404, 'NOT_FOUND', 'Not found', 'There is no logo.');
        return new Response(await res.arrayBuffer(), {
          status: 200,
          headers: { 'content-type': type, 'cache-control': 'public, max-age=300', 'x-content-type-options': 'nosniff' },
        });
      } catch {
        return unreachable();
      }
    },

    // For the portal's own server pages: the id of the logo in use, or null. Never throws: a page shows without one.
    // The public facts about the business (GET /contact), for the portal's own server pages. null when the service cannot be asked.
    async publicContact() {
      if (!apiOrigin) return null;
      try {
        const res = await upstream('/api/v1/contact', { method: 'GET', headers: { accept: 'application/json' } });
        return res.status === 200 ? ((await res.json())?.data ?? null) : null;
      } catch {
        return null;
      }
    },

    // For the portal's own server pages: who is signed in? Returns { status, user } and never throws.
    async me(token) {
      if (!apiOrigin || !token) return { status: 401, user: null };
      try {
        const res = await upstream('/api/v1/me', { method: 'GET', token, headers: { accept: 'application/json' } });
        if (res.status !== 200) return { status: res.status, user: null };
        const parsed = await res.json();
        return { status: 200, user: stripTokens(parsed?.data ?? null) };
      } catch {
        return { status: 502, user: null };
      }
    },
  };
}
