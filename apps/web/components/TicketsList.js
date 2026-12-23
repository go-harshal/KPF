'use client';
// Support tickets list (screen A21), read only. Filters and cursor paging happen on the server; the page asks for 25 at a time.
// Opening a ticket, replying, assigning and resolving come later, with their own screens. Marketing sees only the tickets it
// created: the server decides, this screen only shows what comes back.
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { apiGet, formatWhen, query } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';

const STATUSES = ['NEW', 'ASSIGNED', 'ESCALATED', 'RESOLVED', 'REOPENED'];
const PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];
const PAGE = 25;

export default function TicketsList({ lang }) {
  const t = messages[lang];
  const [status, setStatus] = useState('');
  const [priority, setPriority] = useState('');
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | badFilter | failed
  const [busyMore, setBusyMore] = useState(false);
  const latest = useRef(0);

  const load = useCallback(
    async (cursor) => {
      const ticket = ++latest.current;
      const res = await apiGet(`/admin/tickets${query({ status, priority, limit: PAGE, cursor })}`);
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
    [status, priority],
  );

  useEffect(() => {
    // Fetching when a filter changes is the point of this effect; the setters run after the answer arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(null);
  }, [load]);

  const change = (setter) => (e) => {
    setState('loading');
    setRows([]);
    setNext(null);
    setter(e.target.value);
  };

  async function more() {
    setBusyMore(true);
    await load(next);
    setBusyMore(false);
  }

  return (
    <section aria-labelledby="tickets-h">
      <h1 id="tickets-h">{t.tk_title}</h1>
      <p>{t.tk_intro}</p>
      <p>
        <Link href="/portal/tickets/new">{t.tkn_title}</Link>
      </p>
      <div className="filters">
        <label>
          {t.ord_status}
          <select value={status} onChange={change(setStatus)}>
            <option value="">{t.users_any}</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {t[`tstatus_${s}`]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t.tk_priority}
          <select value={priority} onChange={change(setPriority)}>
            <option value="">{t.users_any}</option>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {t[`tprio_${p}`]}
              </option>
            ))}
          </select>
        </label>
      </div>

      <p role="status" aria-live="polite" className="table-note">
        {state === 'loading' && t.users_loading}
        {state === 'ready' && rows.length === 0 && t.tk_empty}
        {state === 'ready' && rows.length > 0 && `${t.users_showing}: ${rows.length}`}
      </p>
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.tk_denied}
        </p>
      )}
      {state === 'badFilter' && (
        <p role="alert" className="form-error">
          {t.tk_badFilter}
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
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.tk_title}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.tk_subject}</th>
                <th scope="col">{t.ordl_customer}</th>
                <th scope="col">{t.ord_status}</th>
                <th scope="col">{t.tk_priority}</th>
                <th scope="col">{t.tk_category}</th>
                <th scope="col">{t.tk_assignee}</th>
                <th scope="col">{t.tk_level}</th>
                <th scope="col">{t.tk_created}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((k) => (
                <tr key={k.id}>
                  <th scope="row">
                    <Link href={`/portal/tickets/${encodeURIComponent(k.id)}`}>{k.title}</Link>
                  </th>
                  <td>
                    {k.customerName ? (k.customerBusinessName ? `${k.customerName} (${k.customerBusinessName})` : k.customerName) : '-'}
                  </td>
                  <td>
                    {t[`tstatus_${k.status}`] ?? k.status}
                    {k.stage && <span className="table-note"> · {lang === 'hi' && k.stage.hi ? k.stage.hi : k.stage.en}</span>}
                    {k.responseOverdue && <strong className="overdue">{t.tt_answerLate}</strong>}
                    {k.resolutionOverdue && <strong className="overdue">{t.tt_resolveLate}</strong>}
                  </td>
                  <td>{t[`tprio_${k.priority}`] ?? k.priority}</td>
                  <td>{k.category ?? '-'}</td>
                  <td>{k.assignee?.displayName ?? t.tk_unassigned}</td>
                  <td>{k.escalationLevel ?? '-'}</td>
                  <td>{formatWhen(k.createdAt, lang)}</td>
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
