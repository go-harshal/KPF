'use client';
// Central stock levels (screen A14, first part), read only. One central location, no reservations: what is in stock is what is
// available. The filters (product, availability) and the paging happen on the server. Quantities are shown exactly as sent.
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, formatWhen, query } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import { productLabel, quantityText } from '../lib/product-names.js';
import { useProductNames } from '../lib/use-product-names.js';
import ReceiptForm from './ReceiptForm.js';
import StockNav from './StockNav.js';

const PAGE = 25;
const AVAILABILITY = ['AVAILABLE', 'UNAVAILABLE'];

export default function StockLevels({ lang, canRecord = false }) {
  const t = messages[lang];
  const names = useProductNames();
  const [productId, setProductId] = useState('');
  const [availability, setAvailability] = useState('');
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | badFilter | failed
  const [busyMore, setBusyMore] = useState(false);
  const latest = useRef(0);

  const load = useCallback(
    async (cursor) => {
      const ticket = ++latest.current;
      const res = await apiGet(`/admin/inventory/balances${query({ productId, availability, limit: PAGE, cursor })}`);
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
    [productId, availability],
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
  const products = [...names.index.values()]
    .map((p) => ({ id: p.id, label: productLabel(names.index, p.id, undefined, lang).name }))
    .sort((a, b) => a.label.localeCompare(b.label, lang));

  return (
    <section aria-labelledby="inv-h">
      <h1 id="inv-h">{t.inv_title}</h1>
      <p>{t.inv_intro}</p>
      <StockNav lang={lang} current="levels" />
      {canRecord && <ReceiptForm lang={lang} index={names.index} ready={names.ready} onRecorded={() => load(null)} />}
      <div className="filters">
        <label>
          {t.inv_product}
          <select value={productId} onChange={change(setProductId)}>
            <option value="">{t.inv_allProducts}</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t.inv_availability}
          <select value={availability} onChange={change(setAvailability)}>
            <option value="">{t.inv_all}</option>
            {AVAILABILITY.map((a) => (
              <option key={a} value={a}>
                {t[`inv_${a}`]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {names.ready && !names.complete && <p className="table-note">{t.inv_namesMissing}</p>}
      <p role="status" aria-live="polite" className="table-note">
        {state === 'loading' && t.users_loading}
        {state === 'ready' && rows.length === 0 && t.inv_empty}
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
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.inv_title}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.inv_sku}</th>
                <th scope="col">{t.inv_product}</th>
                <th scope="col">{t.inv_unit}</th>
                <th scope="col">{t.inv_onHand}</th>
                <th scope="col">{t.inv_state}</th>
                <th scope="col">{t.inv_updated}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((b) => {
                const p = productLabel(names.index, b.productId, b.variantId, lang);
                return (
                  <tr key={`${b.productId}:${b.variantId ?? ''}`}>
                    <td>{p.sku || '-'}</td>
                    <th scope="row">{p.name}</th>
                    <td>{b.unitCode}</td>
                    <td>{quantityText(b.onHandQuantity, lang)}</td>
                    <td>
                      <span className={`status ${b.unavailable ? 'status--danger' : 'status--success'}`}>
                        {b.unavailable ? t.inv_UNAVAILABLE_short : t.inv_AVAILABLE}
                      </span>
                    </td>
                    <td>{b.updatedAt ? formatWhen(b.updatedAt, lang) : '-'}</td>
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
