// Statements (screen M22; PRD 14.3): the calls and the pure parts. A positive balance is what the customer owes; a negative one is an
// advance with the farm. The app only reads; nothing here changes a statement.
import { formatPaise } from '../catalogue/rules.js';

export const loadStatements = api => api.get('/customers/me/ledgers', { auth: 'required', query: { limit: 100 } });
export const loadStatement = (api, id, cursor) =>
  api.get(`/customers/me/ledgers/${encodeURIComponent(id)}/statement`, { auth: 'required', query: { limit: 25, cursor: cursor || undefined } });

/** All addresses together (PRD 14.3). The server answers 404 while the farm has not switched it on. */
export const loadWholeStatement = (api, cursor) =>
  api.get('/customers/me/statement', { auth: 'required', query: { limit: 25, cursor: cursor || undefined } });
/** The id the screen uses for the combined card; never sent to the server. */
export const WHOLE = 'all';

export function balanceText(t, paise) {
  if (!Number.isInteger(paise)) return '—';
  if (paise === 0) return t('st_nil');
  return t(paise > 0 ? 'st_due' : 'st_advance').replace('{amount}', formatPaise(Math.abs(paise)));
}

/** The newest entry first, as a phone list reads. Older pages are appended below. */
export const newestFirst = entries => [...(entries ?? [])].reverse();

/** "2026-12-18": the day in India, whatever the phone's own time zone. */
export function indiaDay(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);
}
