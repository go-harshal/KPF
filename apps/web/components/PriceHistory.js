'use client';
// Price history (next to the price rules, screen A10): every change to a price rule, newest first, with when, who and what. Read only.
// Each row is the rule as it stood after that change. Narrow it by product and by a date range (India time). The name of the person comes
// from the staff list when this person may read it; otherwise the row shows the user id.
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, formatWhen, query } from '../lib/api-client.js';
import { scheduleIso } from '../lib/content-rules.js';
import { messages } from '../lib/i18n.js';
import { loadAll } from '../lib/lookups.js';
import { rateText, windowText } from '../lib/price-display.js';
import { PricingNav } from './PricingUi.js';
import { textIn } from './ProductsList.js';

const PAGE = 50;

export default function PriceHistory({ lang }) {
  const t = messages[lang];
  const [filters, setFilters] = useState({ productId: '', from: '', to: '' });
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | badFilter | failed
  const [lookups, setLookups] = useState({ products: [], pins: [], classes: [], users: [] });
  const latest = useRef(0);

  useEffect(() => {
    let live = true;
    (async () => {
      const [products, pins, classes, users] = await Promise.all([
        loadAll('/admin/catalogue/products', {}),
        loadAll('/admin/geo/nodes', { level: 'PIN_CODE' }),
        loadAll('/admin/pricing/classes', {}),
        loadAll('/admin/users', {}),
      ]);
      if (live)
        setLookups({ products: products.items, pins: pins.items, classes: classes.items, users: users.ok === false ? [] : users.items });
    })();
    return () => {
      live = false;
    };
  }, []);

  const load = useCallback(
    async (cursor) => {
      const ticket = ++latest.current;
      const from = filters.from ? scheduleIso(filters.from) : '';
      const to = filters.to ? scheduleIso(filters.to) : '';
      if ((filters.from && !from) || (filters.to && !to)) {
        setState('badFilter');
        return;
      }
      const res = await apiGet(`/admin/pricing/history${query({ productId: filters.productId, from, to, limit: PAGE, cursor })}`);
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
    [filters],
  );
  useEffect(() => {
    // Fetching when a filter changes is the point of this effect; the setters run after the answer arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(null);
  }, [load]);

  const setFilter = (name) => (e) => {
    setState('loading');
    setRows([]);
    setNext(null);
    setFilters((f) => ({ ...f, [name]: e.target.value }));
  };
  const productName = (id) => {
    const p = lookups.products.find((x) => x.id === id);
    return p ? textIn(p.name, lang) : id;
  };
  const pinName = (id) => lookups.pins.find((p) => p.id === id)?.code ?? id;
  const className = (id) => {
    const c = lookups.classes.find((x) => x.id === id);
    return c ? textIn(c.name, lang) : '-';
  };
  const whoName = (id) => lookups.users.find((u) => u.id === id)?.fullName ?? id;

  return (
    <section aria-labelledby="ph-h">
      <h1 id="ph-h">{t.ph_title}</h1>
      <PricingNav lang={lang} current="history" />
      <p>{t.ph_intro}</p>
      <div className="filters" role="group" aria-label={t.ph_filters}>
        <label>
          {t.prc_col_product}
          <select value={filters.productId} onChange={setFilter('productId')}>
            <option value="">{t.prc_f_any}</option>
            {lookups.products.map((p) => (
              <option key={p.id} value={p.id}>
                {textIn(p.name, lang)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t.ph_from}
          <input type="datetime-local" value={filters.from} onChange={setFilter('from')} />
        </label>
        <label>
          {t.ph_to}
          <input type="datetime-local" value={filters.to} onChange={setFilter('to')} />
        </label>
      </div>
      <p role="status" aria-live="polite" className="table-note">
        {state === 'loading' && t.users_loading}
        {state === 'ready' && rows.length === 0 && t.ph_none}
        {state === 'ready' && rows.length > 0 && `${t.users_showing}: ${rows.length}`}
      </p>
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.cf_no_access}
        </p>
      )}
      {state === 'badFilter' && (
        <p role="alert" className="form-error">
          {t.cf_invalid}
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="form-error">
          {t.cf_load_failed}
        </p>
      )}
      {state === 'ready' && rows.length > 0 && (
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.ph_title}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.ph_col_when}</th>
                <th scope="col">{t.ph_col_who}</th>
                <th scope="col">{t.ph_col_change}</th>
                <th scope="col">{t.prc_col_product}</th>
                <th scope="col">{t.prc_col_type}</th>
                <th scope="col">{t.prc_col_pin}</th>
                <th scope="col">{t.prc_col_class}</th>
                <th scope="col">{t.prc_col_rate}</th>
                <th scope="col">{t.prc_col_window}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={`${r.id}:${r.changedAt}:${i}`}>
                  <th scope="row">{r.changedAt ? formatWhen(r.changedAt, lang) : ''}</th>
                  <td>{r.changedByUserId ? whoName(r.changedByUserId) : '-'}</td>
                  <td>
                    {t[`ph_action_${r.changeAction}`] ?? r.changeAction}
                    {r.changeReason && <span className="table-note"> · {r.changeReason}</span>}
                  </td>
                  <td>{productName(r.productId)}</td>
                  <td>{t[`ctype_${r.customerType}`] ?? r.customerType}</td>
                  <td>{pinName(r.pinCodeId)}</td>
                  <td>{r.pricingClassId ? className(r.pricingClassId) : '-'}</td>
                  <td>{rateText(t, r, lang)}</td>
                  <td>{windowText(t, r, lang)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {next && (
        <div className="actions">
          <button type="button" className="button--secondary" onClick={() => load(next)}>
            {t.cf_load_more}
          </button>
        </div>
      )}
    </section>
  );
}
