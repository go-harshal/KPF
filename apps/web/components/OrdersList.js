'use client';
// Orders list (screen A15), read only. Filters and cursor paging happen on the server; the page asks for 25 at a time. Approving,
// rejecting, editing and recording payment come later, with their own screens. Marketing sees only the orders its scope allows:
// the server decides, this screen only shows what comes back.
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { apiGet, formatWhen, query } from '../lib/api-client.js';
import { dayStart, formatPaise } from '../lib/format.js';
import { messages } from '../lib/i18n.js';
import SearchBox from './SearchBox.js';

const STATUSES = [
  'PLACED',
  'PENDING_APPROVAL',
  'CONFIRMED',
  'PROCESSING',
  'ON_HOLD',
  'STOCK_EXCEPTION',
  'PAYMENT_PENDING',
  'READY_FOR_PICKUP',
  'COLLECTED',
  'COMPLETED',
  'REJECTED',
  'CANCELLED',
];
const PAGE = 25;

export default function OrdersList({ lang }) {
  const t = messages[lang];
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [q, setQ] = useState(''); // what was searched for, set when the form is sent
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | badFilter | failed
  const [busyMore, setBusyMore] = useState(false);
  const latest = useRef(0);

  const load = useCallback(
    async (cursor) => {
      const ticket = ++latest.current;
      const res = await apiGet(`/admin/orders${query({ q, status, from: dayStart(from), to: dayStart(to, 1), limit: PAGE, cursor })}`);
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
    [q, status, from, to],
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
    <section aria-labelledby="orders-h">
      <h1 id="orders-h">{t.ordl_title}</h1>
      <p>{t.ordl_intro}</p>
      <SearchBox lang={lang} label={t.srch_order} onSearch={(value) => value !== q && change(setQ)({ target: { value } })} />
      <div className="filters">
        <label>
          {t.ord_status}
          <select value={status} onChange={change(setStatus)}>
            <option value="">{t.users_any}</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {t[`ostatus_${s}`]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t.ordl_from}
          <input type="date" value={from} max={to || undefined} onChange={change(setFrom)} />
        </label>
        <label>
          {t.ordl_to}
          <input type="date" value={to} min={from || undefined} onChange={change(setTo)} />
        </label>
      </div>

      <p role="status" aria-live="polite" className="table-note">
        {state === 'loading' && t.users_loading}
        {state === 'ready' && rows.length === 0 && (q ? t.srch_none : t.ordl_empty)}
        {state === 'ready' && rows.length > 0 && `${t.users_showing}: ${rows.length}`}
      </p>
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.ordl_denied}
        </p>
      )}
      {state === 'badFilter' && (
        <p role="alert" className="form-error">
          {t.ordl_badFilter}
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
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.ordl_title}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.ord_number}</th>
                <th scope="col">{t.ordl_customer}</th>
                <th scope="col">{t.ord_status}</th>
                <th scope="col">{t.ordl_type}</th>
                <th scope="col">{t.ord_pin}</th>
                <th scope="col">{t.ord_total}</th>
                <th scope="col">{t.ordl_payment}</th>
                <th scope="col">{t.ord_placed}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((o) => (
                <tr key={o.id}>
                  <th scope="row">
                    <Link href={`/portal/orders/${encodeURIComponent(o.id)}`}>{o.orderNumber}</Link>
                  </th>
                  <td>
                    {o.customerName ? (o.customerBusinessName ? `${o.customerName} (${o.customerBusinessName})` : o.customerName) : '-'}
                  </td>
                  <td>{t[`ostatus_${o.status}`] ?? o.status}</td>
                  <td>{o.selectedCustomerType ? (t[`ctype_${o.selectedCustomerType}`] ?? o.selectedCustomerType) : '-'}</td>
                  <td>{o.pinCode ?? '-'}</td>
                  <td>{formatPaise(o.totalPaise, lang)}</td>
                  <td>{o.paymentStatus ? (t[`pay_${o.paymentStatus}`] ?? o.paymentStatus) : '-'}</td>
                  <td>{formatWhen(o.createdAt, lang)}</td>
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
