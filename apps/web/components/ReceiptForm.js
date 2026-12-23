'use client';
// Record a stock receipt (screen A14, "Record receipt"). Adds stock for a product (and variant) from production output or from
// reversing an adjustment. Only roles with the stock "create" grant see it; the API checks too. Opening stock, adjustments and counts
// are separate and not built here.
// Money-like care: this changes stock, so one Idempotency-Key goes with each attempt. The key stays the same while the typed values
// stay the same (pressing again after a lost answer cannot add stock twice) and changes when anything typed changes.
import { useEffect, useRef, useState } from 'react';
import { apiSend } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import { productLabel } from '../lib/product-names.js';
import { receiptProblems } from '../lib/receipt-rules.js';

const SOURCES = ['PRODUCTION_OUTPUT', 'ADJUSTMENT_REVERSAL'];
const EMPTY = { productId: '', variantId: '', quantity: '', source: 'PRODUCTION_OUTPUT', reference: '', reason: '' };
const newKey = () =>
  globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}-kpf`;

export default function ReceiptForm({ lang, index, ready, onRecorded }) {
  const t = messages[lang];
  const [open, setOpen] = useState(false);
  const [fields, setFields] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState([]);
  const [result, setResult] = useState('');
  const attempt = useRef({ sig: '', key: '' });
  const panel = useRef(null);
  const note = useRef(null);

  useEffect(() => {
    if (open) panel.current?.focus();
  }, [open]);
  useEffect(() => {
    if (result) note.current?.focus();
  }, [result]);

  const products = [...index.values()]
    .filter((p) => p.status !== 'ARCHIVED')
    .map((p) => ({ id: p.id, label: `${productLabel(index, p.id, undefined, lang).name} (${p.sku ?? p.id})` }))
    .sort((a, b) => a.label.localeCompare(b.label, lang));
  const product = index.get(fields.productId);
  const variants = product?.variants ?? [];
  const edit = (name) => (e) => {
    const value = e.target.value;
    setFields((f) => ({ ...f, [name]: value, ...(name === 'productId' ? { variantId: '' } : {}) }));
    setProblems([]);
  };
  function close() {
    setOpen(false);
    setFields(EMPTY);
    setProblems([]);
    attempt.current = { sig: '', key: '' };
  }

  async function submit(e) {
    e.preventDefault();
    const found = receiptProblems(fields, product);
    if (found.length > 0) {
      setProblems(found);
      setResult('');
      return;
    }
    const body = {
      productId: fields.productId,
      ...(variants.length > 0 ? { variantId: fields.variantId } : {}),
      quantity: fields.quantity.trim(),
      unitCode: product.unitCode,
      source: fields.source,
      ...(fields.reference.trim() ? { reference: fields.reference.trim() } : {}),
      reason: fields.reason.trim(),
    };
    const sig = JSON.stringify(body);
    if (attempt.current.sig !== sig) attempt.current = { sig, key: newKey() };
    setBusy(true);
    setProblems([]);
    setResult('');
    const res = await apiSend('POST', '/admin/inventory/receipts', body, { idempotencyKey: attempt.current.key });
    setBusy(false);
    if (res.ok) {
      const what = `${res.data?.quantity ?? body.quantity} ${body.unitCode} - ${productLabel(index, body.productId, body.variantId, lang).name}`;
      close();
      await onRecorded?.();
      setResult(`recorded:${what}`);
    } else if (res.status === 422) {
      setProblems(res.errors?.length ? [...new Set(res.errors.map((x) => x.message))] : []);
      setResult(res.errors?.length ? '' : 'invalid');
    } else if (res.status === 403) setResult('denied');
    else if (res.status === 409) setResult('busy');
    else setResult('failed'); // the same key is kept while nothing typed changes, so pressing again cannot add stock twice
  }

  const recorded = result.startsWith('recorded:');
  return (
    <div>
      {!open && (
        <button type="button" onClick={() => setOpen(true)} disabled={!ready}>
          {t.rc_open}
        </button>
      )}
      {open && (
        <form method="post" className="panel" onSubmit={submit} noValidate aria-labelledby="rc-h">
          <h2 id="rc-h" tabIndex={-1} ref={panel}>
            {t.rc_title}
          </h2>
          <p>{t.rc_help}</p>
          <label>
            {t.inv_product}
            <select value={fields.productId} onChange={edit('productId')} required>
              <option value="">{t.rc_choose}</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          {variants.length > 0 && (
            <label>
              {t.rc_variant}
              <select value={fields.variantId} onChange={edit('variantId')} required>
                <option value="">{t.rc_choose}</option>
                {variants.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name?.[lang] || v.name?.en || v.code}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            {t.rc_quantity}
            <input type="text" inputMode="decimal" value={fields.quantity} onChange={edit('quantity')} maxLength={20} autoComplete="off" />
          </label>
          {product && (
            <p className="table-note">
              {t.inv_unit}: {product.unitCode}
            </p>
          )}
          <label>
            {t.rc_source}
            <select value={fields.source} onChange={edit('source')}>
              {SOURCES.map((s) => (
                <option key={s} value={s}>
                  {t[`rcs_${s}`]}
                </option>
              ))}
            </select>
          </label>
          <label>
            {fields.source === 'ADJUSTMENT_REVERSAL' ? t.rc_referenceRequired : t.rc_reference}
            <input type="text" value={fields.reference} onChange={edit('reference')} maxLength={100} autoComplete="off" />
          </label>
          <label>
            {t.rc_reason}
            <textarea value={fields.reason} onChange={edit('reason')} rows={3} maxLength={500} />
          </label>
          <div className="actions">
            <button type="submit" disabled={busy} aria-disabled={busy}>
              {busy ? t.users_loading : t.rc_submit}
            </button>
            <button type="button" className="button--secondary" onClick={close} disabled={busy}>
              {t.od_cancel}
            </button>
          </div>
        </form>
      )}
      <p
        role={result && !recorded ? 'alert' : 'status'}
        ref={note}
        tabIndex={-1}
        className={result && !recorded ? 'form-error' : 'table-note'}
      >
        {recorded ? `${t.rc_msg_recorded} ${result.slice('recorded:'.length)}` : result && t[`rc_msg_${result}`]}
      </p>
      {problems.length > 0 && (
        <div role="alert">
          <ul className="reasons">
            {problems.map((m) => (
              <li key={m}>{t[`inv_problem_${m}`] ?? m}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
