'use client';
// Stock movement history (screen A14, second part), read only. Newest first. Every change to stock is one row; the rows cannot be
// edited. The date range is in India days: "to" is the day AFTER the chosen end day, because the API reads it as "before this
// moment". Quantities are signed: a sale or a removal is negative.
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, formatWhen, query } from '../lib/api-client.js';
import { dayStart } from '../lib/format.js';
import { messages } from '../lib/i18n.js';
import { productLabel, quantityText } from '../lib/product-names.js';
import { useProductNames } from '../lib/use-product-names.js';
import StockNav from './StockNav.js';

const PAGE = 25;
const actor = (a, t) => (a ? `${a.displayName}${a.role ? ` (${t[`role_${a.role}`] ?? a.role})` : ''}` : '-');

export default function StockMovements({ lang }) {
  const t = messages[lang];
  const names = useProductNames();
  const [draft, setDraft] = useState({ productId: '', from: '', to: '' });
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | badFilter | failed
  const [busyMore, setBusyMore] = useState(false);
  const latest = useRef(0);

  const load = useCallback(
    async (cursor) => {
      const ticket = ++latest.current;
      const res = await apiGet(
        `/admin/inventory/movements${query({
          productId: draft.productId,
          from: dayStart(draft.from),
          to: dayStart(draft.to, 1),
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
    [draft],
  );

  useEffect(() => {
    // Fetching when a filter changes is the point of this effect; the setters run after the answer arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(null);
  }, [load]);

  const change = (name) => (e) => {
    setState('loading');
    setRows([]);
    setNext(null);
    setDraft((d) => ({ ...d, [name]: e.target.value }));
  };
  async function more() {
    setBusyMore(true);
    await load(next);
    setBusyMore(false);
  }
  const products = [...names.index.values()]
    .map((p) => ({ id: p.id, label: productLabel(names.index, p.id, undefined, lang).name }))
    .sort((a, b) => a.label.localeCompare(b.label, lang));

  return (
    <section aria-labelledby="mv-h">
      <h1 id="mv-h">{t.mv_title}</h1>
      <p>{t.mv_intro}</p>
      <StockNav lang={lang} current="movements" />
      <div className="filters">
        <label>
          {t.inv_product}
          <select value={draft.productId} onChange={change('productId')}>
            <option value="">{t.inv_allProducts}</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t.aud_from}
          <input type="date" value={draft.from} max={draft.to || undefined} onChange={change('from')} />
        </label>
        <label>
          {t.aud_to}
          <input type="date" value={draft.to} min={draft.from || undefined} onChange={change('to')} />
        </label>
      </div>
      {names.ready && !names.complete && <p className="table-note">{t.inv_namesMissing}</p>}
      <p role="status" aria-live="polite" className="table-note">
        {state === 'loading' && t.users_loading}
        {state === 'ready' && rows.length === 0 && t.mv_empty}
        {state === 'ready' && rows.length > 0 && `${t.users_showing}: ${rows.length}`}
      </p>
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.inv_denied}
        </p>
      )}
      {state === 'badFilter' && (
        <p role="alert" className="form-error">
          {t.inv_badFilter}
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
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.mv_title}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.aud_when}</th>
                <th scope="col">{t.inv_product}</th>
                <th scope="col">{t.mv_type}</th>
                <th scope="col">{t.mv_qty}</th>
                <th scope="col">{t.inv_unit}</th>
                <th scope="col">{t.aud_reason}</th>
                <th scope="col">{t.mv_by}</th>
                <th scope="col">{t.mv_approvedBy}</th>
                <th scope="col">{t.mv_ref}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.id}>
                  <th scope="row">{formatWhen(m.postedAt, lang)}</th>
                  <td>{productLabel(names.index, m.productId, m.variantId, lang).name}</td>
                  <td>{t[`mvt_${m.movementType}`] ?? m.movementType}</td>
                  <td>{quantityText(m.quantity, lang)}</td>
                  <td>{m.unitCode}</td>
                  <td>{m.reason ?? '-'}</td>
                  <td>{actor(m.createdBy, t)}</td>
                  <td>{actor(m.approvedBy, t)}</td>
                  <td>{m.referenceId ? `${m.referenceType ?? ''} ${m.referenceId}`.trim() : '-'}</td>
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
