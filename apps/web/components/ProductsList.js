'use client';
// Product catalogue list (screen A08), read only for now. Filters (status, visibility, category) and cursor paging happen on the
// server. Creating and editing a product come later. Names are shown in the person's language, with the other as a fallback.
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, formatWhen, query } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import { CatalogueNav, WaitingMarks } from './CatalogueUi.js';

const STATUSES = ['DRAFT', 'PUBLISHED', 'ARCHIVED'];
const VISIBILITIES = ['VISIBLE', 'HIDDEN'];
const PAGE = 25;

export const textIn = (bilingual, lang) => bilingual?.[lang] || bilingual?.en || bilingual?.hi || '-';

export default function ProductsList({ lang, canWrite = false }) {
  const t = messages[lang];
  const [status, setStatus] = useState('');
  const [visibility, setVisibility] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [categories, setCategories] = useState([]);
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | badFilter | failed
  const [busyMore, setBusyMore] = useState(false);
  const latest = useRef(0);

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await apiGet(`/admin/catalogue/categories${query({ limit: 100 })}`);
      if (live && res.ok) setCategories(res.page?.items ?? []);
    })();
    return () => {
      live = false;
    };
  }, []);

  const load = useCallback(
    async (cursor) => {
      const ticket = ++latest.current;
      const res = await apiGet(`/admin/catalogue/products${query({ status, visibility, categoryId, limit: PAGE, cursor })}`);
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
    [status, visibility, categoryId],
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
    <section aria-labelledby="prd-h">
      <CatalogueNav lang={lang} current="products" />
      <h1 id="prd-h">{t.prd_title}</h1>
      {canWrite && (
        <p>
          <Link href="/portal/products/new" className="button--link">
            {t.prdf_new}
          </Link>
        </p>
      )}
      <p>{t.prd_intro}</p>
      <div className="filters">
        <label>
          {t.ord_status}
          <select value={status} onChange={change(setStatus)}>
            <option value="">{t.users_any}</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {t[`pstatus_${s}`]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t.prd_visibility}
          <select value={visibility} onChange={change(setVisibility)}>
            <option value="">{t.users_any}</option>
            {VISIBILITIES.map((v) => (
              <option key={v} value={v}>
                {t[`pvis_${v}`]}
              </option>
            ))}
          </select>
        </label>
        {categories.length > 0 && (
          <label>
            {t.prd_category}
            <select value={categoryId} onChange={change(setCategoryId)}>
              <option value="">{t.users_any}</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {textIn(c.name, lang)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <p role="status" aria-live="polite" className="table-note">
        {state === 'loading' && t.users_loading}
        {state === 'ready' && rows.length === 0 && t.prd_empty}
        {state === 'ready' && rows.length > 0 && `${t.users_showing}: ${rows.length}`}
      </p>
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.prd_denied}
        </p>
      )}
      {state === 'badFilter' && (
        <p role="alert" className="form-error">
          {t.prd_badFilter}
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
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.prd_title}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.prd_name}</th>
                <th scope="col">{t.prd_sku}</th>
                <th scope="col">{t.prd_unit}</th>
                <th scope="col">{t.ord_status}</th>
                <th scope="col">{t.prd_visibility}</th>
                <th scope="col">{t.prd_variants}</th>
                <th scope="col">{t.prd_published}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id}>
                  <th scope="row">
                    <Link href={`/portal/products/${encodeURIComponent(p.id)}`}>{textIn(p.name, lang)}</Link>
                  </th>
                  <td>{p.sku}</td>
                  <td>{p.unitCode}</td>
                  <td>
                    {t[`pstatus_${p.status}`] ?? p.status}
                    <WaitingMarks lang={lang} record={p} />
                  </td>
                  <td>{t[`pvis_${p.visibility}`] ?? p.visibility}</td>
                  <td>{(p.variants ?? []).length}</td>
                  <td>{p.publishedAt ? formatWhen(p.publishedAt, lang) : '-'}</td>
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
