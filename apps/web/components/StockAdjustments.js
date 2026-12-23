'use client';
// Stock adjustments (screen A14, fourth part). A change to stock that is not a receipt or a sale (spoilage, a miscount, a correction)
// is asked for here and posts only when a SECOND person approves it: the approver can never be the person who asked. Super Admin and
// General Manager ask and approve; Assistant Manager reads. A negative amount removes stock; the API refuses a removal that would take
// the stock below zero when it is approved, not when it is asked.
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, query } from '../lib/api-client.js';
import { adPictureUrl } from '../lib/ad-display.js';
import { fill } from '../lib/format.js';
import { messages } from '../lib/i18n.js';
import { loadAll } from '../lib/lookups.js';
import { indexProducts, productLabel, quantityText } from '../lib/product-names.js';
import { activeVariants, checkAdjustmentForm, hasVariants, stockProducts } from '../lib/stock-entry.js';
import PictureUpload from './PictureUpload.js';
import StockNav from './StockNav.js';

const PAGE = 25;
const STATUSES = ['PENDING_APPROVAL', 'POSTED', 'APPROVED', 'REJECTED', 'DRAFT'];
const newKey = () =>
  globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}-kpf`;
const CATEGORIES = ['ADJUSTMENT', 'WASTAGE', 'STOCK_ISSUE'];
const EMPTY = { productId: '', variantId: '', category: 'ADJUSTMENT', quantityDelta: '', reason: '' };
const MAX_EVIDENCE = 5;

/** The photographs behind a request, served by the API through the portal. A dash when there is none. */
function Photos({ t, ids, large = false }) {
  if (!ids?.length) return '-';
  return ids.map((id, i) => (
    // eslint-disable-next-line @next/next/no-img-element
    <img key={id} className={large ? 'banner-preview' : 'ad-thumb'} src={adPictureUrl(id)} alt={fill(t.sa_evidenceAlt, { n: i + 1 })} />
  ));
}

export default function StockAdjustments({ lang, canCreate = false, canDecide = false }) {
  const t = messages[lang];
  const [products, setProducts] = useState([]);
  const [units, setUnits] = useState([]);
  const [status, setStatus] = useState('PENDING_APPROVAL');
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | failed
  const [form, setForm] = useState(EMPTY);
  const [evidence, setEvidence] = useState([]); // ids of the accepted photographs for the request being typed
  const [problems, setProblems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const [approving, setApproving] = useState(null); // the adjustment being approved
  const [note, setNote] = useState('');
  const resultRef = useRef(null);
  const attempt = useRef({ sig: '', key: '' });
  const latest = useRef(0);

  useEffect(() => {
    let live = true;
    (async () => {
      const [p, u] = await Promise.all([loadAll('/admin/catalogue/products', {}), loadAll('/admin/catalogue/units', {})]);
      if (!live) return;
      setProducts(p.items);
      setUnits(u.items);
    })();
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (result) resultRef.current?.focus();
  }, [result]);

  const load = useCallback(
    async (cursor) => {
      const ticket = ++latest.current;
      const res = await apiGet(`/admin/inventory/adjustments${query({ status, limit: PAGE, cursor })}`);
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
    // Fetching on change is the point of this effect; the setters run after the answer arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(null);
  }, [load]);

  const index = indexProducts(products);
  const product = index.get(form.productId);
  const precision = units.find((u) => u.code === product?.unitCode)?.precision ?? 0;
  const set = (name) => (e) => {
    const value = e.target.value;
    setProblems([]);
    setResult('');
    setForm((f) => ({ ...f, [name]: value, ...(name === 'productId' ? { variantId: '' } : {}) }));
  };
  const refresh = () => {
    setState('loading');
    setRows([]);
    load(null);
  };

  async function ask(e) {
    e.preventDefault();
    const { body, problems: found } = checkAdjustmentForm(form, product, precision);
    if (found.length > 0) return setProblems(found);
    if (evidence.length > 0) body.evidenceAssetIds = evidence;
    setBusy(true);
    setProblems([]);
    const sig = JSON.stringify(body);
    if (attempt.current.sig !== sig) attempt.current = { sig, key: newKey() };
    const res = await apiSend('POST', '/admin/inventory/adjustments', body, { idempotencyKey: attempt.current.key });
    setBusy(false);
    if (res.ok) {
      attempt.current = { sig: '', key: '' };
      setForm(EMPTY);
      setEvidence([]);
      setResult('asked');
      if (status === 'PENDING_APPROVAL') refresh();
    } else if (res.status === 422) {
      const codes = [...new Set((res.errors ?? []).map((x) => x.message))];
      setProblems(codes);
      setResult(codes.length ? '' : 'invalid');
    } else setResult(res.status === 403 ? 'denied' : 'failed');
  }

  async function approve(e) {
    e.preventDefault();
    if (note.length > 500) return setProblems(['NOTE_LENGTH']);
    setBusy(true);
    const body = { expectedVersion: approving.version, ...(note.trim() ? { note: note.trim() } : {}) };
    const sig = `${approving.id}:${JSON.stringify(body)}`;
    if (attempt.current.sig !== sig) attempt.current = { sig, key: newKey() };
    const res = await apiSend('POST', `/admin/inventory/adjustments/${encodeURIComponent(approving.id)}/approve`, body, {
      idempotencyKey: attempt.current.key,
      ifMatch: `"${approving.version}"`,
    });
    setBusy(false);
    if (res.ok) {
      attempt.current = { sig: '', key: '' };
      setApproving(null);
      setNote('');
      setResult('approved');
      refresh();
      return;
    }
    const code = res.code ?? '';
    if (res.status === 412) setResult('stale');
    else if (res.status === 403) setResult(code === 'SELF_APPROVAL' ? 'SELF_APPROVAL' : 'denied');
    else if (res.status === 409) setResult(['INSUFFICIENT_STOCK', 'ADJUSTMENT_NOT_PENDING'].includes(code) ? code : 'conflict');
    else if (res.status === 404) setResult('gone');
    else setResult('failed');
    if (res.status === 412 || res.status === 409) {
      setApproving(null);
      refresh();
    }
  }

  const good = result === 'asked' || result === 'approved';
  const variants = activeVariants(product);
  return (
    <section aria-labelledby="sa-h">
      <h1 id="sa-h">{t.sa_title}</h1>
      <StockNav lang={lang} current="adjustments" />
      <p>{t.sa_intro}</p>

      {canCreate && (
        <form method="post" className="panel" onSubmit={ask} noValidate aria-labelledby="sa-form-h">
          <h2 id="sa-form-h">{t.sa_formTitle}</h2>
          <label>
            {t.sr_product}
            <select value={form.productId} onChange={set('productId')}>
              <option value="">{t.sr_choose}</option>
              {stockProducts(products).map((p) => (
                <option key={p.id} value={p.id}>
                  {productLabel(index, p.id, null, lang).name} ({p.sku})
                </option>
              ))}
            </select>
          </label>
          {hasVariants(product) && (
            <label>
              {t.sr_variant}
              <select value={form.variantId} onChange={set('variantId')}>
                <option value="">{t.sr_choose}</option>
                {variants.map((v) => (
                  <option key={v.id} value={v.id}>
                    {productLabel(index, product.id, v.id, lang).name.split(' - ').slice(1).join(' - ') || v.id}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            {t.sa_kind}
            <select value={form.category} onChange={set('category')}>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {t[`sa_kind_${c}`]}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t.sa_delta}{' '}
            {product && (
              <span className="table-note">
                ({product.unitCode}, {precision} {t.sr_places})
              </span>
            )}
            <input type="text" inputMode="decimal" value={form.quantityDelta} onChange={set('quantityDelta')} autoComplete="off" />
          </label>
          <p className="table-note">{t.sa_deltaHelp}</p>
          <label>
            {t.sr_reason}
            <textarea value={form.reason} onChange={set('reason')} rows={2} maxLength={500} />
          </label>
          <fieldset className="field">
            <legend>{t.sa_evidence}</legend>
            <p className="table-note">{t.sa_evidenceHelp}</p>
            {evidence.length < MAX_EVIDENCE && (
              <PictureUpload
                lang={lang}
                id="sa-evidence"
                purpose="STOCK_EVIDENCE"
                assetId=""
                onUploaded={(id) => {
                  setProblems([]);
                  setResult('');
                  setEvidence((ids) => [...ids, id].slice(0, MAX_EVIDENCE));
                }}
              />
            )}
            {evidence.map((id, i) => (
              <p key={id} className="actions">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="ad-thumb" src={adPictureUrl(id)} alt={fill(t.sa_evidenceAlt, { n: i + 1 })} />
                <button
                  type="button"
                  className="button--secondary"
                  onClick={() => setEvidence((ids) => ids.filter((x) => x !== id))}
                  disabled={busy}
                >
                  {fill(t.sa_evidenceRemove, { n: i + 1 })}
                </button>
              </p>
            ))}
          </fieldset>
          {problems.length > 0 && !approving && (
            <div role="alert">
              <ul className="reasons">
                {problems.map((m) => (
                  <li key={m}>{t[`sa_problem_${m}`] ?? t[`sr_problem_${m}`] ?? m}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="actions">
            <button type="submit" disabled={busy} aria-disabled={busy}>
              {busy && !approving ? t.users_loading : t.sa_ask}
            </button>
          </div>
        </form>
      )}

      <p
        role={result && !good ? 'alert' : 'status'}
        ref={resultRef}
        tabIndex={-1}
        className={result && !good ? 'form-error' : 'table-note'}
      >
        {result && t[`sa_msg_${result}`]}
      </p>

      <div className="filters">
        <label>
          {t.users_status}
          <select
            value={status}
            onChange={(e) => {
              setState('loading');
              setRows([]);
              setNext(null);
              setStatus(e.target.value);
            }}
          >
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {t[`sa_status_${s}`]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p role="status" aria-live="polite" className="table-note">
        {state === 'loading' && t.users_loading}
        {state === 'ready' && rows.length === 0 && t.sa_empty}
        {state === 'ready' && rows.length > 0 && `${t.users_showing}: ${rows.length}`}
      </p>
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.sa_denied}
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="form-error">
          {t.errDown}
        </p>
      )}
      {rows.length > 0 && (
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.sa_title}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.sr_product}</th>
                <th scope="col">{t.sa_kind}</th>
                <th scope="col">{t.sa_colChange}</th>
                <th scope="col">{t.sr_reason}</th>
                <th scope="col">{t.sa_evidence}</th>
                <th scope="col">{t.sa_colAskedBy}</th>
                <th scope="col">{t.users_status}</th>
                {canDecide && <th scope="col">{t.prc_col_actions}</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id}>
                  <th scope="row">{productLabel(index, a.productId, a.variantId, lang).name}</th>
                  <td>{t[`sa_kind_${a.category ?? 'ADJUSTMENT'}`]}</td>
                  <td>
                    {quantityText(a.quantityDelta, lang)} {a.unitCode}
                  </td>
                  <td>{a.reason}</td>
                  <td>
                    <Photos t={t} ids={a.evidenceAssetIds} />
                  </td>
                  <td>{a.createdBy?.displayName ?? '-'}</td>
                  <td>
                    {t[`sa_status_${a.status}`] ?? a.status}
                    {a.approvedBy && <span className="table-note"> · {a.approvedBy.displayName}</span>}
                  </td>
                  {canDecide && (
                    <td>
                      {a.status === 'PENDING_APPROVAL' && (
                        <button
                          type="button"
                          className="button--secondary"
                          onClick={() => {
                            setApproving(a);
                            setNote('');
                            setProblems([]);
                            setResult('');
                          }}
                          disabled={busy}
                        >
                          {t.sa_approve}
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {next && (
        <button type="button" onClick={() => load(next)}>
          {t.users_more}
        </button>
      )}

      {approving && (
        <form method="post" className="panel" onSubmit={approve} noValidate aria-labelledby="sa-approve-h">
          <h2 id="sa-approve-h" tabIndex={-1} ref={(el) => el?.focus()}>
            {t.sa_approveTitle}
          </h2>
          <p>
            {t[`sa_kind_${approving.category ?? 'ADJUSTMENT'}`]} ·{' '}
            {productLabel(index, approving.productId, approving.variantId, lang).name}: {quantityText(approving.quantityDelta, lang)}{' '}
            {approving.unitCode}
          </p>
          {approving.evidenceAssetIds?.length > 0 && <Photos t={t} ids={approving.evidenceAssetIds} large />}
          <p>{t.sa_approveHelp}</p>
          <label>
            {t.sa_note}
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={500} />
          </label>
          <div className="actions">
            <button type="submit" disabled={busy} aria-disabled={busy}>
              {busy ? t.users_loading : t.sa_approveGo}
            </button>
            <button type="button" className="button--secondary" onClick={() => setApproving(null)} disabled={busy}>
              {t.od_cancel}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
