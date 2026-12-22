'use client';
// Customers (screen A05, list), read only: oldest registration first, 25 at a time, with a search by name, business, e-mail or
// mobile. Marketing sees only its own customers (the server decides).
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, formatWhen, query } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import SearchBox from './SearchBox.js';

const PAGE = 25;

const typeNames = (list, t) => (list ?? []).map((x) => t[`ctype_${x}`] ?? x).join(', ') || '-';

export default function CustomersList({ lang }) {
  const t = messages[lang];
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | failed
  const [busyMore, setBusyMore] = useState(false);
  const [q, setQ] = useState(''); // what was searched for, set when the form is sent
  const latest = useRef(0);

  const load = useCallback(
    async (cursor) => {
      const ticket = ++latest.current;
      const res = await apiGet(`/admin/customers${query({ q, limit: PAGE, cursor })}`);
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
    [q],
  );

  useEffect(() => {
    // Fetching on first show is the point of this effect; the setters run after the answer arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(null);
  }, [load]);

  async function more() {
    setBusyMore(true);
    await load(next);
    setBusyMore(false);
  }

  return (
    <section aria-labelledby="cust-h">
      <h1 id="cust-h">{t.cust_title}</h1>
      <p>{t.cust_intro}</p>
      <SearchBox
        lang={lang}
        label={t.srch_customer}
        onSearch={(value) => {
          if (value === q) return;
          setState('loading');
          setRows([]);
          setNext(null);
          setQ(value);
        }}
      />
      <p role="status" aria-live="polite" className="table-note">
        {state === 'loading' && t.users_loading}
        {state === 'ready' && rows.length === 0 && (q ? t.srch_none : t.cust_empty)}
        {state === 'ready' && rows.length > 0 && `${t.users_showing}: ${rows.length}`}
      </p>
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.cust_denied}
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
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.cust_title}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.users_name}</th>
                <th scope="col">{t.onb_business}</th>
                <th scope="col">{t.users_email}</th>
                <th scope="col">{t.cust_types}</th>
                <th scope="col">{t.users_status}</th>
                <th scope="col">{t.onb_registered}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <th scope="row">
                    <Link href={`/portal/customers/${encodeURIComponent(c.id)}`}>{c.fullName}</Link>
                  </th>
                  <td>{c.businessName || '-'}</td>
                  <td>{c.email}</td>
                  <td>{typeNames(c.status === 'ACTIVE' ? c.approvedCustomerTypes : c.requestedCustomerTypes, t)}</td>
                  <td>{t[`cust_status_${c.status}`] ?? c.status}</td>
                  <td>{c.createdAt ? formatWhen(c.createdAt, lang) : '-'}</td>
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
