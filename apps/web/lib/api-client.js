// Browser-side calls to the API through the portal's own relay (/bff/api/...). The page never sees a token. A refused session
// (401) sends the person to sign in. Answers are returned, never thrown, so screens can show a message for each case.
// A full page load on sign-out is intended: it drops everything the page cached about the person.
// eslint-disable-next-line @next/next/no-location-assign-relative-destination
const goToSignIn = () => (window.location.href = '/login');

export async function apiGet(path, { fetchImpl = fetch, onSignedOut = goToSignIn } = {}) {
  let res;
  try {
    res = await fetchImpl(`/bff/api${path}`, { headers: { accept: 'application/json' }, credentials: 'same-origin' });
  } catch {
    return { ok: false, status: 0, data: null, code: 'NETWORK' };
  }
  if (res.status === 401) onSignedOut();
  const body = await res.json().catch(() => null);
  if (res.ok) return { ok: true, status: res.status, data: body?.data ?? body, page: body };
  return { ok: false, status: res.status, data: null, code: body?.code ?? null };
}

/** Builds "?a=1&b=2" from the entries that have a value. Values are encoded. */
export function query(params) {
  const q = Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  return q ? `?${q}` : '';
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
