'use client';
// Opening stock (screen A14, third part). Two things on one page:
//  1. the farm location. The Super Admin types its name and address and confirms them; opening stock cannot be posted before that;
//  2. the opening balance (Super Admin only, once per product or variant, authenticator re-check). Receipts after that are recorded on the
//     stock levels page.
// Every post carries one Idempotency-Key per attempt, so a second tap or a retry cannot add the stock twice.
import { useEffect, useRef, useState } from 'react';
import { apiGet, apiSend } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import { loadAll } from '../lib/lookups.js';
import { indexProducts, productLabel } from '../lib/product-names.js';
import { activeVariants, checkLocationForm, checkOpeningForm, hasVariants, locationRequest, stockProducts } from '../lib/stock-entry.js';
import StockNav from './StockNav.js';
import useStepUp from './use-step-up.js';

const newKey = () =>
  globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}-kpf`;
const EMPTY = { productId: '', variantId: '', quantity: '', reference: '', reason: '' };

export default function StockOpening({ lang, canConfigure = false }) {
  const t = messages[lang];
  const [products, setProducts] = useState([]);
  const [units, setUnits] = useState([]);
  const [loc, setLoc] = useState(null); // null until read; false when it cannot be read
  const [locForm, setLocForm] = useState(null);
  const [locProblems, setLocProblems] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [problems, setProblems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const [locResult, setLocResult] = useState('');
  const note = useRef(null);
  const locNote = useRef(null);
  const attempt = useRef({ sig: '', key: '' });
  const { guard, panel: stepUp } = useStepUp(lang);

  useEffect(() => {
    let live = true;
    (async () => {
      const [p, u, l] = await Promise.all([
        loadAll('/admin/catalogue/products', {}),
        loadAll('/admin/catalogue/units', {}),
        apiGet('/admin/inventory/location'),
      ]);
      if (!live) return;
      setProducts(stockProducts(p.items));
      setUnits(u.items);
      setLoc(l.ok ? { ...l.data } : false);
    })();
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (result) note.current?.focus();
  }, [result]);
  useEffect(() => {
    if (locResult) locNote.current?.focus();
  }, [locResult]);

  const index = indexProducts(products);
  const product = index.get(form.productId);
  const precision = units.find((u) => u.code === product?.unitCode)?.precision ?? 0;
  const set = (name) => (e) => {
    const value = e.target.value;
    setProblems([]);
    setResult('');
    setForm((f) => ({ ...f, [name]: value, ...(name === 'productId' ? { variantId: '' } : {}) }));
  };

  function failure(res) {
    const code = res.code ?? '';
    if (res.status === 403 && code === 'STEP_UP_CANCELLED') return 'cancelled';
    if (res.status === 403) return 'denied';
    if (res.status === 409) return ['LOCATION_NOT_VALIDATED', 'OPENING_BALANCE_ALREADY_POSTED'].includes(code) ? code : 'conflict';
    if (res.status === 422) return 'invalid';
    return 'failed';
  }

  async function submit(e) {
    e.preventDefault();
    const { body, problems: found } = checkOpeningForm(form, product, precision);
    if (found.length > 0) return setProblems(found);
    setBusy(true);
    setProblems([]);
    setResult('');
    const sig = JSON.stringify(body);
    if (attempt.current.sig !== sig) attempt.current = { sig, key: newKey() };
    const send = () => apiSend('POST', '/admin/inventory/opening-balance', body, { idempotencyKey: attempt.current.key });
    const done = (res) => {
      setBusy(false);
      if (res.ok) {
        attempt.current = { sig: '', key: '' };
        setForm({ ...EMPTY, productId: form.productId, variantId: form.variantId });
        setResult('opening');
        return;
      }
      if (res.status === 422) {
        const codes = [...new Set((res.errors ?? []).map((x) => x.message))];
        if (codes.length) setProblems(codes);
      }
      setResult(failure(res));
    };
    guard(send, done);
  }

  const editLocation = () => {
    setLocResult('');
    setLocProblems([]);
    setLocForm({ name: loc.name ?? '', address: loc.address ?? '', validated: true });
  };
  async function saveLocation(e) {
    e.preventDefault();
    const { body, problems: found } = checkLocationForm(locForm);
    if (found.length > 0) return setLocProblems(found);
    setBusy(true);
    const send = () => apiSend('PUT', '/admin/inventory/location', locationRequest(body, loc.version));
    guard(send, (res) => {
      setBusy(false);
      if (res.ok) {
        setLoc(res.data);
        setLocForm(null);
        setLocResult('saved');
      } else
        setLocResult(
          res.status === 412
            ? 'stale'
            : res.status === 422
              ? 'invalid'
              : res.status === 403 && res.code === 'STEP_UP_CANCELLED'
                ? 'cancelled'
                : 'failed',
        );
    });
  }

  const good = result === 'opening';
  const variants = activeVariants(product);
  return (
    <section aria-labelledby="sr-h">
      <h1 id="sr-h">{t.sr_title}</h1>
      <StockNav lang={lang} current="opening" />

      <h2>{t.sr_locTitle}</h2>
      {loc === null && <p role="status">{t.users_loading}</p>}
      {loc === false && (
        <p role="alert" className="form-error">
          {t.sr_locDenied}
        </p>
      )}
      {loc && (
        <>
          <dl className="facts">
            <div className="fact">
              <dt>{t.sr_locName}</dt>
              <dd>{loc.name || '-'}</dd>
            </div>
            <div className="fact">
              <dt>{t.sr_locAddress}</dt>
              <dd>{loc.address || '-'}</dd>
            </div>
            <div className="fact">
              <dt>{t.sr_locStatus}</dt>
              <dd>{loc.validated ? t.sr_locConfirmed : t.sr_locNotConfirmed}</dd>
            </div>
            {loc.validated && loc.validatedBy && (
              <div className="fact">
                <dt>{t.sr_locBy}</dt>
                <dd>{loc.validatedBy.displayName}</dd>
              </div>
            )}
          </dl>
          {canConfigure && !locForm && (
            <div className="actions">
              <button type="button" className="button--secondary" onClick={editLocation}>
                {loc.validated ? t.sr_locEdit : t.sr_locConfirm}
              </button>
            </div>
          )}
          {locForm && (
            <form method="post" className="panel" onSubmit={saveLocation} noValidate aria-labelledby="sr-loc-h">
              <h3 id="sr-loc-h">{t.sr_locFormTitle}</h3>
              <p>{t.sr_locHelp}</p>
              <label>
                {t.sr_locName}
                <input
                  type="text"
                  value={locForm.name}
                  onChange={(e) => setLocForm({ ...locForm, name: e.target.value })}
                  maxLength={150}
                />
              </label>
              <label>
                {t.sr_locAddress}
                <textarea
                  value={locForm.address}
                  onChange={(e) => setLocForm({ ...locForm, address: e.target.value })}
                  rows={3}
                  maxLength={500}
                />
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={locForm.validated}
                  onChange={(e) => setLocForm({ ...locForm, validated: e.target.checked })}
                />{' '}
                {t.sr_locCheck}
              </label>
              {locProblems.length > 0 && (
                <div role="alert">
                  <ul className="reasons">
                    {locProblems.map((m) => (
                      <li key={m}>{t[`sr_problem_${m}`] ?? m}</li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="actions">
                <button type="submit" disabled={busy} aria-disabled={busy}>
                  {busy ? t.users_loading : t.sr_locSave}
                </button>
                <button type="button" className="button--secondary" onClick={() => setLocForm(null)} disabled={busy}>
                  {t.od_cancel}
                </button>
              </div>
            </form>
          )}
          <p
            role={locResult && locResult !== 'saved' ? 'alert' : 'status'}
            ref={locNote}
            tabIndex={-1}
            className={locResult && locResult !== 'saved' ? 'form-error' : 'table-note'}
          >
            {locResult && t[`sr_locmsg_${locResult}`]}
          </p>
        </>
      )}

      {canConfigure ? (
        <>
          <h2>{t.sr_formTitle}</h2>
          <form method="post" className="panel" onSubmit={submit} noValidate aria-labelledby="sr-form-h">
            <h3 id="sr-form-h">{t.sr_openingTitle}</h3>
            <p>{t.sr_openingHelp}</p>
            {loc && !loc.validated && <p className="form-error">{t.sr_needLocation}</p>}
            <label>
              {t.sr_product}
              <select value={form.productId} onChange={set('productId')}>
                <option value="">{t.sr_choose}</option>
                {products.map((p) => (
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
              {t.sr_quantity}{' '}
              {product && (
                <span className="table-note">
                  ({product.unitCode}, {precision} {t.sr_places})
                </span>
              )}
              <input type="text" inputMode="decimal" value={form.quantity} onChange={set('quantity')} autoComplete="off" />
            </label>
            <label>
              {t.sr_reference} {t.sr_optional}
              <input type="text" value={form.reference} onChange={set('reference')} maxLength={100} autoComplete="off" />
            </label>
            <label>
              {t.sr_reason}
              <textarea value={form.reason} onChange={set('reason')} rows={2} maxLength={500} />
            </label>
            {problems.length > 0 && (
              <div role="alert">
                <ul className="reasons">
                  {problems.map((m) => (
                    <li key={m}>{t[`sr_problem_${m}`] ?? m}</li>
                  ))}
                </ul>
              </div>
            )}
            <div className="actions">
              <button type="submit" disabled={busy} aria-disabled={busy}>
                {busy ? t.users_loading : t.sr_openingGo}
              </button>
            </div>
          </form>
          {stepUp}
          <p role={result && !good ? 'alert' : 'status'} ref={note} tabIndex={-1} className={result && !good ? 'form-error' : 'table-note'}>
            {result && t[`sr_msg_${result}`]}
          </p>
        </>
      ) : (
        <p>{t.sr_readOnly}</p>
      )}
    </section>
  );
}
