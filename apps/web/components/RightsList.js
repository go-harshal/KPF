'use client';
// Grievance queue (A26) and data-rights request queue (A27), read only lists. The API already puts the one due soonest first, so this
// screen keeps its order and pages by cursor. An overdue item is marked in words as well as colour. Names of customers are not in
// these lists (only a reference), so the lists carry nothing more private than the reference and the dates.
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, formatWhen, query } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import { isOverdue } from '../lib/rights-rules.js';

const PAGE = 25;
const PRIVACY_STATUSES = ['RECEIVED', 'IDENTITY_VERIFICATION', 'IN_PROGRESS', 'FULFILLED', 'PARTIALLY_FULFILLED', 'REJECTED', 'WITHDRAWN'];

export default function RightsList({ lang, kind }) {
  const t = messages[lang];
  const privacy = kind === 'privacy';
  const [status, setStatus] = useState('');
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | failed
  const [busyMore, setBusyMore] = useState(false);
  const [now] = useState(() => Date.now());
  const latest = useRef(0);

  const load = useCallback(
    async (cursor) => {
      const ticket = ++latest.current;
      const base = privacy ? '/admin/privacy-requests' : '/admin/grievances';
      const res = await apiGet(`${base}${query({ status: privacy ? status : '', limit: PAGE, cursor })}`);
      if (ticket !== latest.current) return;
      if (!res.ok) return setState(res.status === 403 ? 'denied' : 'failed');
      const items = res.page?.items ?? [];
      setRows((prev) => (cursor ? [...prev, ...items] : items));
      setNext(res.page?.nextCursor ?? null);
      setState('ready');
    },
    [privacy, status],
  );
  useEffect(() => {
    // Fetching when the filter changes is the point of this effect; the setters run after the answer arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(null);
  }, [load]);

  const title = privacy ? t.rt_privTitle : t.rt_grTitle;
  const href = (id) => `/portal/${privacy ? 'privacy' : 'grievances'}/${encodeURIComponent(id)}`;
  async function more() {
    setBusyMore(true);
    await load(next);
    setBusyMore(false);
  }
  return (
    <section aria-labelledby="rt-h">
      <h1 id="rt-h">{title}</h1>
      <p>{privacy ? t.rt_privIntro : t.rt_grIntro}</p>
      {privacy && (
        <div className="filters">
          <label>
            {t.ord_status}
            <select
              value={status}
              onChange={(e) => {
                setState('loading');
                setRows([]);
                setNext(null);
                setStatus(e.target.value);
              }}
            >
              <option value="">{t.users_any}</option>
              {PRIVACY_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {t[`rt_pstatus_${s}`]}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      <p role="status" aria-live="polite" className="table-note">
        {state === 'loading' && t.users_loading}
        {state === 'ready' && rows.length === 0 && t.rt_empty}
        {state === 'ready' && rows.length > 0 && `${t.users_showing}: ${rows.length}`}
      </p>
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.rt_denied}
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
        <div className="table-wrap" tabIndex={0} role="region" aria-label={title}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.rt_ref}</th>
                <th scope="col">{privacy ? t.rt_type : t.rt_subject}</th>
                <th scope="col">{t.ord_status}</th>
                {!privacy && <th scope="col">{t.rt_level}</th>}
                <th scope="col">{t.rt_due}</th>
                <th scope="col">{t.rt_received}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const open = privacy
                  ? !['FULFILLED', 'PARTIALLY_FULFILLED', 'REJECTED', 'WITHDRAWN'].includes(r.status)
                  : r.status !== 'RESOLVED';
                const late = open && isOverdue({ dueAt: r.dueAt, status: open ? 'OPEN' : 'RESOLVED' }, now);
                return (
                  <tr key={r.id}>
                    <th scope="row">
                      <Link href={href(r.id)}>{privacy ? r.id.slice(-8) : r.referenceNumber}</Link>
                    </th>
                    <td>{privacy ? (t[`rt_ptype_${r.requestType}`] ?? r.requestType) : r.title || '-'}</td>
                    <td>{privacy ? (t[`rt_pstatus_${r.status}`] ?? r.status) : (t[`rt_gstatus_${r.status}`] ?? r.status)}</td>
                    {!privacy && <td>{r.escalationLevel ?? 1}</td>}
                    <td>
                      {r.dueAt ? formatWhen(r.dueAt, lang) : '-'}
                      {late ? ` - ${t.rt_overdue}` : ''}
                    </td>
                    <td>{formatWhen(privacy ? r.receivedAt : r.createdAt, lang)}</td>
                  </tr>
                );
              })}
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
