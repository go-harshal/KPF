'use client';
// Stock counts (screen A14, fifth part). Someone counts the shelf and records what was found, line by line (zero is allowed). The count
// is a draft until it is SUBMITTED; stock changes only when a DIFFERENT person RECONCILES it, which compares each line with what the
// books held at the count time and posts the difference. A submitted count cannot be edited: to correct one, make another.
// Super Admin and General Manager create and submit; Super Admin and General Manager reconcile (never their own); Assistant Manager reads.
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, formatWhen, query } from '../lib/api-client.js';
import { scheduleIso } from '../lib/content-rules.js';
import { messages } from '../lib/i18n.js';
import { loadAll } from '../lib/lookups.js';
import { indexProducts, productLabel, quantityText } from '../lib/product-names.js';
import { activeVariants, checkCountForm, hasVariants, stockProducts } from '../lib/stock-entry.js';
import StockNav from './StockNav.js';

const PAGE = 25;
const STATUSES = ['DRAFT', 'SUBMITTED', 'RECONCILED', 'CANCELLED'];
const newKey = () =>
  globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}-kpf`;
let lineSeq = 0;
const blankLine = () => ({ key: ++lineSeq, productId: '', variantId: '', countedQuantity: '' });

export default function StockCounts({ lang, canCreate = false, canDecide = false }) {
  const t = messages[lang];
  const [products, setProducts] = useState([]);
  const [units, setUnits] = useState([]);
  const [status, setStatus] = useState('SUBMITTED');
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | failed
  const [open, setOpen] = useState(null); // the count whose lines are shown
  const [acting, setActing] = useState(null); // { count, kind: 'submit' | 'reconcile' }
  const [note, setNote] = useState('');
  const [form, setForm] = useState(null); // null = closed
  const [problems, setProblems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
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
      const res = await apiGet(`/admin/inventory/stock-counts${query({ status, limit: PAGE, cursor })}`);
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
  const precisionOf = (code) => units.find((u) => u.code === code)?.precision ?? 0;
  const refresh = () => {
    setState('loading');
    setRows([]);
    setOpen(null);
    load(null);
  };
  const setLine = (key, name) => (e) => {
    const value = e.target.value;
    setProblems([]);
    setForm((f) => ({
      ...f,
      lines: f.lines.map((l) => (l.key === key ? { ...l, [name]: value, ...(name === 'productId' ? { variantId: '' } : {}) } : l)),
    }));
  };

  async function create(e) {
    e.preventDefault();
    const { body, problems: found } = checkCountForm(form, index, precisionOf, scheduleIso, new Date());
    if (found.length > 0) return setProblems(found);
    setBusy(true);
    setProblems([]);
    const sig = JSON.stringify(body);
    if (attempt.current.sig !== sig) attempt.current = { sig, key: newKey() };
    const res = await apiSend('POST', '/admin/inventory/stock-counts', body, { idempotencyKey: attempt.current.key });
    setBusy(false);
    if (res.ok) {
      attempt.current = { sig: '', key: '' };
      setForm(null);
      setResult('created');
      setStatus('DRAFT');
      if (status === 'DRAFT') refresh();
    } else if (res.status === 422) {
      const codes = [...new Set((res.errors ?? []).map((x) => x.message))];
      setProblems(codes.map((code) => ({ code, line: 0 })));
      setResult(codes.length ? '' : 'invalid');
    } else setResult(res.status === 403 ? 'denied' : 'failed');
  }

  async function act(e) {
    e.preventDefault();
    if (note.length > 500) return setProblems([{ code: 'NOTE_LENGTH', line: 0 }]);
    const { count, kind } = acting;
    setBusy(true);
    const body = { expectedVersion: count.version, ...(note.trim() ? { note: note.trim() } : {}) };
    const sig = `${count.id}:${kind}:${JSON.stringify(body)}`;
    if (attempt.current.sig !== sig) attempt.current = { sig, key: newKey() };
    const res = await apiSend('POST', `/admin/inventory/stock-counts/${encodeURIComponent(count.id)}/${kind}`, body, {
      idempotencyKey: attempt.current.key,
      ifMatch: `"${count.version}"`,
    });
    setBusy(false);
    if (res.ok) {
      attempt.current = { sig: '', key: '' };
      setActing(null);
      setNote('');
      setResult(kind === 'submit' ? 'submitted' : 'reconciled');
      refresh();
      return;
    }
    const code = res.code ?? '';
    if (res.status === 412) setResult('stale');
    else if (res.status === 403) setResult(code === 'SELF_APPROVAL' ? 'SELF_APPROVAL' : 'denied');
    else if (res.status === 409)
      setResult(['INSUFFICIENT_STOCK', 'STOCK_COUNT_NOT_DRAFT', 'STOCK_COUNT_NOT_SUBMITTED'].includes(code) ? code : 'conflict');
    else if (res.status === 404) setResult('gone');
    else setResult('failed');
    if (res.status === 412 || res.status === 409 || res.status === 404) {
      setActing(null);
      refresh();
    }
  }

  const good = ['created', 'submitted', 'reconciled'].includes(result);
  const lineText = (p) =>
    (p.line > 0 ? `${t.sc_line} ${p.line}: ` : '') + (t[`sc_problem_${p.code}`] ?? t[`sr_problem_${p.code}`] ?? p.code);
  return (
    <section aria-labelledby="sc-h">
      <h1 id="sc-h">{t.sc_title}</h1>
      <StockNav lang={lang} current="counts" />
      <p>{t.sc_intro}</p>

      {canCreate && !form && (
        <div className="actions">
          <button
            type="button"
            onClick={() => {
              setForm({ countedAt: '', lines: [blankLine()] });
              setProblems([]);
              setResult('');
            }}
          >
            {t.sc_new}
          </button>
        </div>
      )}
      {form && (
        <form method="post" className="panel" onSubmit={create} noValidate aria-labelledby="sc-form-h">
          <h2 id="sc-form-h" tabIndex={-1} ref={(el) => el?.focus()}>
            {t.sc_formTitle}
          </h2>
          <p>{t.sc_formHelp}</p>
          <label>
            {t.sc_countedAt}
            <input
              type="datetime-local"
              value={form.countedAt}
              onChange={(e) => {
                setProblems([]);
                setForm({ ...form, countedAt: e.target.value });
              }}
            />
          </label>
          {form.lines.map((l, i) => {
            const product = index.get(l.productId);
            return (
              <fieldset key={l.key} className="panel">
                <legend>
                  {t.sc_line} {i + 1}
                </legend>
                <label>
                  {t.sr_product}
                  <select value={l.productId} onChange={setLine(l.key, 'productId')}>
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
                    <select value={l.variantId} onChange={setLine(l.key, 'variantId')}>
                      <option value="">{t.sr_choose}</option>
                      {activeVariants(product).map((v) => (
                        <option key={v.id} value={v.id}>
                          {productLabel(index, product.id, v.id, lang).name.split(' - ').slice(1).join(' - ') || v.id}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label>
                  {t.sc_found}{' '}
                  {product && (
                    <span className="table-note">
                      ({product.unitCode}, {precisionOf(product.unitCode)} {t.sr_places})
                    </span>
                  )}
                  <input
                    type="text"
                    inputMode="decimal"
                    value={l.countedQuantity}
                    onChange={setLine(l.key, 'countedQuantity')}
                    autoComplete="off"
                  />
                </label>
                {form.lines.length > 1 && (
                  <button
                    type="button"
                    className="button--secondary"
                    onClick={() => setForm({ ...form, lines: form.lines.filter((x) => x.key !== l.key) })}
                  >
                    {t.sc_removeLine} {i + 1}
                  </button>
                )}
              </fieldset>
            );
          })}
          <div className="actions">
            <button type="button" className="button--secondary" onClick={() => setForm({ ...form, lines: [...form.lines, blankLine()] })}>
              {t.sc_addLine}
            </button>
          </div>
          {problems.length > 0 && (
            <div role="alert">
              <ul className="reasons">
                {problems.map((p, i) => (
                  <li key={`${p.code}:${p.line}:${i}`}>{lineText(p)}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="actions">
            <button type="submit" disabled={busy} aria-disabled={busy}>
              {busy ? t.users_loading : t.sc_save}
            </button>
            <button type="button" className="button--secondary" onClick={() => setForm(null)} disabled={busy}>
              {t.od_cancel}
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
        {result && t[`sc_msg_${result}`]}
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
              setOpen(null);
              setStatus(e.target.value);
            }}
          >
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {t[`sc_status_${s}`]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p role="status" aria-live="polite" className="table-note">
        {state === 'loading' && t.users_loading}
        {state === 'ready' && rows.length === 0 && t.sc_empty}
        {state === 'ready' && rows.length > 0 && `${t.users_showing}: ${rows.length}`}
      </p>
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.sc_denied}
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="form-error">
          {t.errDown}
        </p>
      )}
      {rows.length > 0 && (
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.sc_title}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.sc_countedAt}</th>
                <th scope="col">{t.users_status}</th>
                <th scope="col">{t.sc_lines}</th>
                <th scope="col">{t.sa_colAskedBy}</th>
                <th scope="col">{t.prc_col_actions}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id}>
                  <th scope="row">{formatWhen(c.countedAt, lang)}</th>
                  <td>
                    {t[`sc_status_${c.status}`] ?? c.status}
                    {c.approvedBy && <span className="table-note"> · {c.approvedBy.displayName}</span>}
                  </td>
                  <td>{c.lines.length}</td>
                  <td>{c.createdBy?.displayName ?? '-'}</td>
                  <td>
                    <button
                      type="button"
                      className="button--secondary"
                      onClick={() => setOpen(open?.id === c.id ? null : c)}
                      aria-expanded={open?.id === c.id}
                    >
                      {open?.id === c.id ? t.sc_hide : t.sc_view}
                    </button>{' '}
                    {canCreate && c.status === 'DRAFT' && (
                      <button
                        type="button"
                        className="button--secondary"
                        onClick={() => {
                          setActing({ count: c, kind: 'submit' });
                          setNote('');
                          setResult('');
                        }}
                        disabled={busy}
                      >
                        {t.sc_submit}
                      </button>
                    )}
                    {canDecide && c.status === 'SUBMITTED' && (
                      <button
                        type="button"
                        className="button--secondary"
                        onClick={() => {
                          setActing({ count: c, kind: 'reconcile' });
                          setNote('');
                          setResult('');
                        }}
                        disabled={busy}
                      >
                        {t.sc_reconcile}
                      </button>
                    )}
                  </td>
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

      {open && (
        <div className="panel" role="region" aria-labelledby="sc-open-h">
          <h2 id="sc-open-h">
            {t.sc_linesOf} {formatWhen(open.countedAt, lang)}
          </h2>
          <div className="table-wrap" tabIndex={0} role="region" aria-label={t.sc_lines}>
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">{t.sr_product}</th>
                  <th scope="col">{t.sc_found}</th>
                  <th scope="col">{t.sc_expected}</th>
                  <th scope="col">{t.sc_difference}</th>
                </tr>
              </thead>
              <tbody>
                {open.lines.map((l) => (
                  <tr key={`${l.productId}:${l.variantId ?? ''}`}>
                    <th scope="row">{productLabel(index, l.productId, l.variantId, lang).name}</th>
                    <td>
                      {quantityText(l.countedQuantity, lang)} {l.unitCode}
                    </td>
                    <td>{l.expectedQuantity !== undefined ? `${quantityText(l.expectedQuantity, lang)} ${l.unitCode}` : '-'}</td>
                    <td>{l.varianceQuantity !== undefined ? `${quantityText(l.varianceQuantity, lang)} ${l.unitCode}` : '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {acting && (
        <form method="post" className="panel" onSubmit={act} noValidate aria-labelledby="sc-act-h">
          <h2 id="sc-act-h" tabIndex={-1} ref={(el) => el?.focus()}>
            {acting.kind === 'submit' ? t.sc_submitTitle : t.sc_reconcileTitle}
          </h2>
          <p>{acting.kind === 'submit' ? t.sc_submitHelp : t.sc_reconcileHelp}</p>
          <label>
            {t.sa_note}
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={500} />
          </label>
          {problems.length > 0 && !form && (
            <div role="alert">
              <ul className="reasons">
                {problems.map((p) => (
                  <li key={p.code}>{lineText(p)}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="actions">
            <button type="submit" disabled={busy} aria-disabled={busy}>
              {busy ? t.users_loading : acting.kind === 'submit' ? t.sc_submitGo : t.sc_reconcileGo}
            </button>
            <button type="button" className="button--secondary" onClick={() => setActing(null)} disabled={busy}>
              {t.od_cancel}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
