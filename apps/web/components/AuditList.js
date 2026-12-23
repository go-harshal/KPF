'use client';
// Audit log (screen A23), read only. Newest first, filtered on the server by module, action and a date range. The log has no
// edit or delete path anywhere, and this screen has none either. Module and action are the exact words the system writes, so they
// are typed and matched exactly: there is no fixed list of them yet. Typed text is applied with the Search button, not on every key.
// Filtering by person needs a staff picker, which is not built; the table shows who did each thing.
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, formatWhen, query } from '../lib/api-client.js';
import { dayStart } from '../lib/format.js';
import { messages } from '../lib/i18n.js';

const PAGE = 25;
// The API reads "to" as "up to and including", so the end of the chosen day is one millisecond before the next day starts.
const dayEnd = (day) => {
  const next = dayStart(day, 1);
  return next ? new Date(Date.parse(next) - 1).toISOString() : undefined;
};

export default function AuditList({ lang }) {
  const t = messages[lang];
  const [draft, setDraft] = useState({ module: '', action: '', from: '', to: '' });
  const [applied, setApplied] = useState(draft);
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | badFilter | failed
  const [busyMore, setBusyMore] = useState(false);
  const latest = useRef(0);

  const load = useCallback(
    async (cursor) => {
      const ticket = ++latest.current;
      const res = await apiGet(
        `/admin/audit-events${query({
          module: applied.module.trim(),
          action: applied.action.trim(),
          from: dayStart(applied.from),
          to: dayEnd(applied.to),
          limit: PAGE,
          cursor,
        })}`,
      );
      if (ticket !== latest.current) return;
      if (!res.ok) {
        setState(res.status === 403 ? 'denied' : res.status === 422 ? 'badFilter' : 'failed');
        return;
      }
      const items = res.page?.items ?? [];
      setRows((prev) => (cursor ? [...prev, ...items] : items));
      setNext(res.page?.nextCursor ?? null);
      setState('ready');
    },
    [applied],
  );

  useEffect(() => {
    // Fetching when the applied filters change is the point of this effect; the setters run after the answer arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(null);
  }, [load]);

  const edit = (name) => (e) => setDraft((d) => ({ ...d, [name]: e.target.value }));
  function search(e) {
    e.preventDefault();
    setState('loading');
    setRows([]);
    setNext(null);
    setApplied({ ...draft });
  }
  async function more() {
    setBusyMore(true);
    await load(next);
    setBusyMore(false);
  }

  return (
    <section aria-labelledby="audit-h">
      <h1 id="audit-h">{t.aud_title}</h1>
      <p>{t.aud_intro}</p>
      <form method="post" className="filters" onSubmit={search}>
        <label>
          {t.aud_module}
          <input type="text" value={draft.module} onChange={edit('module')} maxLength={100} />
        </label>
        <label>
          {t.aud_action}
          <input type="text" value={draft.action} onChange={edit('action')} maxLength={100} />
        </label>
        <label>
          {t.aud_from}
          <input type="date" value={draft.from} max={draft.to || undefined} onChange={edit('from')} />
        </label>
        <label>
          {t.aud_to}
          <input type="date" value={draft.to} min={draft.from || undefined} onChange={edit('to')} />
        </label>
        <button type="submit">{t.aud_search}</button>
      </form>
      <p className="table-note">{t.aud_exactHelp}</p>
      <p role="status" aria-live="polite" className="table-note">
        {state === 'loading' && t.users_loading}
        {state === 'ready' && rows.length === 0 && t.aud_empty}
        {state === 'ready' && rows.length > 0 && `${t.users_showing}: ${rows.length}`}
      </p>
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.aud_denied}
        </p>
      )}
      {state === 'badFilter' && (
        <p role="alert" className="form-error">
          {t.aud_badFilter}
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="form-error">
          {t.errDown}{' '}
          <button type="button" onClick={() => load(null)}>
            {t.retry}
          </button>
        </p>
      )}
      {rows.length > 0 && (
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.aud_title}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.aud_when}</th>
                <th scope="col">{t.aud_who}</th>
                <th scope="col">{t.aud_module}</th>
                <th scope="col">{t.aud_action}</th>
                <th scope="col">{t.aud_record}</th>
                <th scope="col">{t.aud_reason}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id}>
                  <th scope="row">
                    <Link href={`/portal/audit/${encodeURIComponent(e.id)}`}>{formatWhen(e.occurredAt, lang)}</Link>
                  </th>
                  <td>
                    {e.actor ? `${e.actor.displayName}${e.actor.role ? ` (${t[`role_${e.actor.role}`] ?? e.actor.role})` : ''}` : '-'}
                  </td>
                  <td>{e.module}</td>
                  <td>{e.action}</td>
                  <td>{e.recordId ?? '-'}</td>
                  <td>{e.reason ?? '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {next && (
        <button type="button" onClick={more} disabled={busyMore} aria-disabled={busyMore}>
          {busyMore ? t.users_loading : t.users_more}
        </button>
      )}
    </section>
  );
}
