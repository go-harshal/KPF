// The checks and small helpers behind the Content screen (A13). The API makes the final decision; these only save a round trip
// and put the reason next to the field. The limits are the API's own (services/cms-service.js, db/cms.js).
export const MAX_TEXT = 50000;
export const KEY_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
// The texts the customer app reads: Terms and Privacy Notice at sign-up (D-0163), and the business contact and complaints text
// (D-0242). Other keys can be opened by typing them.
export const KNOWN_KEYS = Object.freeze(['terms', 'privacy', 'contact']);
const YEAR_MS = 365 * 24 * 3600 * 1000;
// Tab, line feed and printable text only: no other control characters (same rule as the API).
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

/** The key as typed, or null when it is not a valid content key. */
export function cleanKey(text) {
  const key = String(text ?? '').trim();
  return KEY_PATTERN.test(key) ? key : null;
}

/** [{ field: 'en' | 'hi', code }] for the two texts. English is required; Hindi may be empty. */
export function contentProblems({ en, hi }) {
  const out = [];
  if (String(en ?? '').trim() === '') out.push({ field: 'en', code: 'ENGLISH_REQUIRED' });
  for (const [field, value] of [
    ['en', en],
    ['hi', hi],
  ]) {
    const text = String(value ?? '');
    if (text.length > MAX_TEXT) out.push({ field, code: 'TEXT_TOO_LONG' });
    if (CONTROL.test(text)) out.push({ field, code: 'CONTROL_CHARACTERS' });
  }
  return out;
}

/** The number inside an ETag such as "3" (also W/"3"), or null. */
export function versionOf(etag) {
  const m = /^(?:W\/)?"(\d{1,9})"$/.exec(String(etag ?? '').trim());
  return m ? Number(m[1]) : null;
}

/**
 * Marks each item of the version list: DRAFT; LIVE (the newest published version whose time has come, as the public read picks it);
 * SCHEDULED (goes live later); EARLIER (replaced by a newer one). `publishedAt` on a published item is the time it goes or went live.
 */
export function annotateVersions(items, now = new Date()) {
  const at = (v) => new Date(v.publishedAt).getTime();
  const published = items.filter((v) => v.status === 'PUBLISHED');
  const due = published.filter((v) => at(v) <= now.getTime());
  const live = due.reduce((best, v) => (!best || at(v) > at(best) || (at(v) === at(best) && v.version > best.version) ? v : best), null);
  return items.map((v) => ({
    ...v,
    state: v.status === 'DRAFT' ? 'DRAFT' : v === live ? 'LIVE' : at(v) > now.getTime() ? 'SCHEDULED' : 'EARLIER',
  }));
}

/** "2026-12-20T09:30" typed in a date-time box is Indian time; this gives the time with its offset, or null when it is not a date. */
export function scheduleIso(local) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(String(local ?? '').trim());
  if (!m) return null;
  const iso = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00+05:30`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : iso;
}

/** A code for a scheduled time that cannot be used, or null: not a date, not in the future, or more than a year ahead. */
export function scheduleProblem(local, now = new Date()) {
  const iso = scheduleIso(local);
  if (!iso) return 'DATE_NOT_VALID';
  const ms = new Date(iso).getTime() - now.getTime();
  return ms <= 0 || ms > YEAR_MS ? 'MUST_BE_IN_THE_NEXT_YEAR' : null;
}

/** What a reader of one language sees: that text, or the other one when it is empty (the same rule as the public pages). */
export const previewText = (form, lang) => String(form?.[lang] ?? '').trim() || String(form?.[lang === 'hi' ? 'en' : 'hi'] ?? '').trim();
