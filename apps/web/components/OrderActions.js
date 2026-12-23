'use client';
// What staff can do with an order after approval (screen A15): change quantities of an approved unpaid order, cancel it, put it on hold
// and resume it, and the pickup steps (ready, collected, completed). Super Admin and General Manager only; the API decides each step again.
// Each attempt carries one Idempotency-Key, kept after a failure so pressing again cannot do the step twice, and dropped when the
// attempt ends. A changed quantity does not change the price at once: the new price waits for the customer to accept it.
import { useEffect, useRef, useState } from 'react';
import { apiSend } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import {
  actionPath,
  checkActual,
  checkEdit,
  checkPartial,
  unitChoices,
  failureKey,
  needsReason,
  orderActions,
  startQuantities,
  transitionBody,
  lineKey,
} from '../lib/order-actions.js';

const newKey = () =>
  globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}-kpf`;
const GOOD = ['done', 'edited'];

export default function OrderActions({ lang, order, canWrite = false, canWeigh = false, onChanged, productName }) {
  const t = messages[lang];
  const [kind, setKind] = useState(null);
  const [text, setText] = useState('');
  const [quantities, setQuantities] = useState({});
  const [unit, setUnit] = useState('');
  const [measured, setMeasured] = useState('');
  const [problems, setProblems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const key = useRef({ sig: '', key: '' });
  const panel = useRef(null);
  const note = useRef(null);
  const actions = orderActions(order, { canWrite, canWeigh });

  useEffect(() => {
    if (kind) panel.current?.focus();
  }, [kind]);
  useEffect(() => {
    if (result) note.current?.focus();
  }, [result]);

  if (actions.length === 0 && !result) return null;
  const begin = (next) => {
    setKind(next);
    setText('');
    setProblems([]);
    setResult('');
    setUnit('');
    setMeasured('');
    if (next === 'edit' || next === 'partial') setQuantities(startQuantities(order));
  };
  const close = () => {
    setKind(null);
    setProblems([]);
  };

  async function submit(e) {
    e.preventDefault();
    let body;
    let path;
    const BASE = '/admin/orders/' + encodeURIComponent(order.id);
    if (kind === 'actual' || kind === 'partial') {
      const checked = kind === 'actual' ? checkActual(order, unit, measured, text) : checkPartial(order, quantities, text);
      if (checked.problems.length) return setProblems(checked.problems);
      body = checked.body;
      path = `${BASE}/${kind === 'actual' ? 'set-actual-quantity' : 'partial-fulfilment'}`;
    } else if (kind === 'edit') {
      const checked = checkEdit(order, quantities, text);
      if (checked.problems.length) return setProblems(checked.problems);
      body = checked.body;
      path = '/admin/orders/' + encodeURIComponent(order.id);
    } else {
      const checked = transitionBody(kind, order, text);
      if (checked.problem) return setProblems([{ code: checked.problem, line: 0 }]);
      body = checked.body;
      path = `/admin/orders/${encodeURIComponent(order.id)}/${actionPath(kind)}`;
    }
    setBusy(true);
    setProblems([]);
    const sig = `${kind}:${JSON.stringify(body)}`;
    if (key.current.sig !== sig) key.current = { sig, key: newKey() };
    const res = await apiSend(kind === 'edit' ? 'PATCH' : 'POST', path, body, { idempotencyKey: key.current.key });
    setBusy(false);
    if (res.ok) {
      key.current = { sig: '', key: '' };
      onChanged(res.data);
      setKind(null);
      setResult(['edit', 'partial', 'actual', 'reprice'].includes(kind) ? 'edited' : 'done');
      return;
    }
    if (res.status === 422 && ['edit', 'partial', 'actual'].includes(kind)) {
      const lines = (res.errors ?? []).map((x) => ({ code: x.message, line: Number(/lines\[(\d+)\]/.exec(x.path ?? '')?.[1] ?? -1) + 1 }));
      if (lines.length) return setProblems(lines);
    }
    setResult(failureKey(res.status, res.code));
  }

  const label = (k) => (k === 'processing' ? (order.status === 'STOCK_EXCEPTION' ? t.oa_resumeStock : t.oa_resume) : t[`oa_${k}`]);
  const line = (p) => (p.line > 0 ? `${t.sc_line} ${p.line}: ` : '') + (t[`oa_problem_${p.code}`] ?? t[`sr_problem_${p.code}`] ?? p.code);
  const good = GOOD.includes(result);
  const quantityKinds = kind === 'edit' || kind === 'partial';
  return (
    <div>
      {actions.length > 0 && !kind && (
        <div className="actions">
          {actions.map((k) => (
            <button key={k} type="button" className={k === 'cancel' ? 'button--secondary' : undefined} onClick={() => begin(k)}>
              {label(k)}
            </button>
          ))}
        </div>
      )}
      {kind && (
        <form method="post" className="panel" onSubmit={submit} noValidate aria-labelledby="oa-h">
          <h2 id="oa-h" tabIndex={-1} ref={panel}>
            {label(kind)}
          </h2>
          <p>{t[`oa_help_${kind}`]}</p>
          {kind === 'processing' && order.status === 'ON_HOLD' && <p className="table-note">{t.oa_helpResumeHold}</p>}
          {kind === 'actual' && (
            <>
              <label>
                {t.oa_unit}
                <select
                  value={unit}
                  onChange={(e) => {
                    setUnit(e.target.value);
                    setProblems([]);
                  }}
                >
                  <option value="">{t.oa_chooseUnit}</option>
                  {unitChoices(order).map((u) => (
                    <option key={u.unitCode} value={u.unitCode} disabled={!u.usable}>
                      {u.unitCode}
                      {u.usable ? '' : ` (${t.oa_unitShared})`}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t.oa_measured}
                <input
                  type="text"
                  inputMode="decimal"
                  value={measured}
                  onChange={(e) => {
                    setMeasured(e.target.value);
                    setProblems([]);
                  }}
                  autoComplete="off"
                />
              </label>
            </>
          )}
          {quantityKinds &&
            order.lines.map((l, i) => (
              <label key={lineKey(l)}>
                {productName(l)} ({l.unitCode}) {t.oa_wasQuantity} {l.quantity}
                <input
                  type="text"
                  inputMode="decimal"
                  value={quantities[lineKey(l)] ?? ''}
                  onChange={(e) => {
                    setProblems([]);
                    setQuantities({ ...quantities, [lineKey(l)]: e.target.value });
                  }}
                  autoComplete="off"
                  aria-label={`${t.sc_line} ${i + 1}: ${productName(l)}`}
                />
              </label>
            ))}
          <label>
            {kind === 'partial'
              ? t.oa_consent
              : kind === 'actual'
                ? t.oa_reasonOptional
                : kind === 'edit' || needsReason(kind)
                  ? t.oa_reason
                  : t.oa_noteOptional}
            <textarea
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setProblems([]);
              }}
              rows={2}
              maxLength={500}
            />
          </label>
          {problems.length > 0 && (
            <div role="alert">
              <ul className="reasons">
                {problems.map((p, i) => (
                  <li key={`${p.code}:${p.line}:${i}`}>{line(p)}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="actions">
            <button type="submit" disabled={busy} aria-disabled={busy}>
              {busy ? t.users_loading : t[`oa_go_${kind}`]}
            </button>
            <button type="button" className="button--secondary" onClick={close} disabled={busy}>
              {t.od_cancel}
            </button>
          </div>
        </form>
      )}
      <p role={result && !good ? 'alert' : 'status'} ref={note} tabIndex={-1} className={result && !good ? 'form-error' : 'table-note'}>
        {result && t[`oa_msg_${result}`]}
      </p>
    </div>
  );
}
