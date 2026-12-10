'use client';
// Stock exceptions (screen A14, third part), read only. An exception is raised when an approved and paid order cannot be fully
// served from stock. Resolving one is not offered here: the API does not allow it yet.
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, formatWhen, query } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import { productLabel, quantityText } from '../lib/product-names.js';
import { useProductNames } from '../lib/use-product-names.js';
import StockNav from './StockNav.js';

const PAGE = 25;
const STATUSES = ['OPEN', 'RESOLVED'];

export default function StockExceptions({ lang }) {
  const t = messages[lang];
  const names = useProductNames();
  const [status, setStatus] = useState('');
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | badFilter | failed
  const [busyMore, setBusyMore] = useState(false);
  const latest = useRef(0);

  const load = useCallback(
    async (cursor) => {
      const ticket = ++latest.current;
      const res = await apiGet(`/admin/inventory/exceptions${query({ status, limit: PAGE, cursor })}`);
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
    [status],
  );

  useEffect(() => {
    // Fetching when the filter changes is the point of this effect; the setters run after the answer arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(null);
  }, [load]);

  function changeStatus(e) {
    setState('loading');
    setRows([]);
    setNext(null);
    setStatus(e.target.value);
  }
  async function more() {
    setBusyMore(true);
    await load(next);
    setBusyMore(false);
  }

  return (
    <section aria-labelledby="ex-h">
      <h1 id="ex-h">{t.ex_title}</h1>
      <p>{t.ex_intro}</p>
      <StockNav lang={lang} current="exceptions" />
      <div className="filters">
        <label>
          {t.ord_status}
          <select value={status} onChange={changeStatus}>
            <option value="">{t.inv_all}</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {t[`exs_${s}`]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {names.ready && !names.complete && <p className="table-note">{t.inv_namesMissing}</p>}
      <p role="status" aria-live="polite" className="table-note">
        {state === 'loading' && t.users_loading}
        {state === 'ready' && rows.length === 0 && t.ex_empty}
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
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.ex_title}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.ex_raised}</th>
                <th scope="col">{t.inv_product}</th>
                <th scope="col">{t.ex_needed}</th>
                <th scope="col">{t.ex_had}</th>
                <th scope="col">{t.inv_unit}</th>
                <th scope="col">{t.ord_status}</th>
                <th scope="col">{t.ex_outcome}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id}>
                  <th scope="row">
                    <Link href={`/portal/inventory/exceptions/${encodeURIComponent(e.id)}`}>{formatWhen(e.createdAt, lang)}</Link>
                  </th>
                  <td>{productLabel(names.index, e.productId, e.variantId, lang).name}</td>
                  <td>{quantityText(e.requiredQuantity, lang)}</td>
                  <td>{quantityText(e.availableQuantity, lang)}</td>
                  <td>{e.unitCode}</td>
                  <td>
                    <span className={`status ${e.status === 'OPEN' ? 'status--warning' : 'status--success'}`}>
                      {t[`exs_${e.status}`] ?? e.status}
                    </span>
                  </td>
                  <td>{e.resolution ? (t[`exr_${e.resolution}`] ?? e.resolution) : '-'}</td>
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
