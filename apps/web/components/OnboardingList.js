'use client';
// Customer approval queue (screen A04). Server-side filter and cursor paging. The API lists oldest first, so the longest-waiting
// registration is on top. Marketing sees only its own registrations (the server decides).
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, formatWhen, query } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';

const STATUSES = ['PENDING_APPROVAL', 'ACTIVE', 'REJECTED'];
const PAGE = 25;

export default function OnboardingList({ lang }) {
  const t = messages[lang];
  const [status, setStatus] = useState('PENDING_APPROVAL');
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | failed
  const [busyMore, setBusyMore] = useState(false);
  const latest = useRef(0);

  const load = useCallback(
    async (cursor) => {
      const ticket = ++latest.current;
      const res = await apiGet(`/admin/onboarding${query({ status, limit: PAGE, cursor })}`);
      if (ticket !== latest.current) return;
      if (!res.ok) {
        setState(res.status === 403 ? 'denied' : 'failed');
        return;
      }
      const items = res.page?.items ?? [];
      setRows((prev) => (cursor ? [...prev, ...items] : items));
      setNext(res.page?.nextCursor ?? null);
      setState('ready');
    },
    [status],
  );

  useEffect(() => {
    // Fetching when the filter changes is the point of this effect; the setters run after the answer arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(null);
  }, [load]);

  const change = (e) => {
    setState('loading');
    setRows([]);
    setNext(null);
    setStatus(e.target.value);
  };
  async function more() {
    setBusyMore(true);
    await load(next);
    setBusyMore(false);
  }

  return (
    <section aria-labelledby="onb-h">
      <h1 id="onb-h">{t.onb_title}</h1>
      <p>{t.onb_intro}</p>
      <p>
        <Link href="/portal/onboarding/assisted">{t.asg_open}</Link>
      </p>
      <div className="filters">
        <label>
          {t.ord_status}
          <select value={status} onChange={change}>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {t[`onb_status_${s}`]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p role="status" aria-live="polite" className="table-note">
        {state === 'loading' && t.users_loading}
        {state === 'ready' && rows.length === 0 && t.onb_empty}
        {state === 'ready' && rows.length > 0 && `${t.users_showing}: ${rows.length}`}
      </p>
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.onb_denied}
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
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.onb_title}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.users_name}</th>
                <th scope="col">{t.onb_business}</th>
                <th scope="col">{t.users_email}</th>
                <th scope="col">{t.onb_requested}</th>
                <th scope="col">{t.ord_status}</th>
                <th scope="col">{t.onb_registered}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <th scope="row">
                    <Link href={`/portal/onboarding/${encodeURIComponent(r.id)}`}>{r.customer?.fullName || '-'}</Link>
                  </th>
                  <td>{r.customer?.businessName || '-'}</td>
                  <td>{r.customer?.email ?? '-'}</td>
                  <td>{(r.customer?.requestedCustomerTypes ?? []).map((c) => t[`ctype_${c}`] ?? c).join(', ') || '-'}</td>
                  <td>{t[`onb_status_${r.status}`] ?? r.status}</td>
                  <td>{formatWhen(r.createdAt, lang)}</td>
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
