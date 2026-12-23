'use client';
// Allowed types and pricing class of an approved customer (A05; PRD 7.5, 10.1; D-0245). Super Admin only; the server decides again.
import { useEffect, useState } from 'react';
import { apiSend } from '../lib/api-client.js';
import { classificationBody, CUSTOMER_TYPES } from '../lib/customer-rules.js';
import { loadAll } from '../lib/lookups.js';
import { messages } from '../lib/i18n.js';
import useStepUp from './use-step-up.js';

export default function CustomerClassification({ lang, customer, onSaved }) {
  const t = messages[lang];
  const { guard, panel: stepUp } = useStepUp(lang);
  const [open, setOpen] = useState(false);
  const [classes, setClasses] = useState(null);
  const [form, setForm] = useState({ types: [], pricingClassId: '', reason: '' });
  const [problems, setProblems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');

  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    loadAll('/admin/pricing/classes', {}).then((r) => {
      if (live) setClasses(r.items);
    });
    return () => {
      live = false;
    };
  }, [open]);

  function begin() {
    setForm({ types: [...(customer.approvedCustomerTypes ?? [])], pricingClassId: customer.pricingClassId ?? '', reason: '' });
    setProblems([]);
    setResult('');
    setOpen(true);
  }
  const toggle = (type) => () =>
    setForm((f) => ({ ...f, types: f.types.includes(type) ? f.types.filter((x) => x !== type) : [...f.types, type] }));

  function save(e) {
    e.preventDefault();
    const { body, problems: found } = classificationBody(customer, form);
    setProblems(found);
    setResult('');
    if (found.length > 0) return;
    if (!body) {
      setOpen(false);
      setResult('unchanged');
      return;
    }
    setBusy(true);
    guard(
      () => apiSend('PUT', `/admin/customers/${encodeURIComponent(customer.id)}/classification`, body),
      (res) => {
        setBusy(false);
        if (res.ok) {
          setOpen(false);
          setResult('saved');
          onSaved(res.data, res.etag);
        } else if (res.status === 412) setResult('stale');
        else if (res.status === 403) setResult(res.code === 'STEP_UP_CANCELLED' ? 'stepCancelled' : 'denied');
        else if (res.status === 422) setResult('invalid');
        else setResult('failed');
      },
    );
  }

  // An inactive class can stay on the account, but cannot be newly chosen.
  const choices = (classes ?? []).filter((x) => x.status === 'ACTIVE' || x.id === customer.pricingClassId);
  const good = result === 'saved' || result === 'unchanged';

  return (
    <>
      {!open && (
        <div className="actions">
          <button type="button" className="button--secondary" onClick={begin}>
            {t.custd_class_open}
          </button>
        </div>
      )}
      {open && (
        <form method="post" className="panel" onSubmit={save} noValidate aria-labelledby="custd-class-h">
          <h2 id="custd-class-h">{t.custd_class_open}</h2>
          <p>{t.custd_class_help}</p>
          <fieldset>
            <legend>{t.onbd_approvedTypes}</legend>
            {CUSTOMER_TYPES.map((type) => (
              <label key={type} className="check">
                <input type="checkbox" checked={form.types.includes(type)} onChange={toggle(type)} />
                {t[`ctype_${type}`]}
              </label>
            ))}
          </fieldset>
          <label>
            {t.custd_class_label}
            <select
              value={form.pricingClassId}
              onChange={(e) => setForm((f) => ({ ...f, pricingClassId: e.target.value }))}
              disabled={classes === null}
            >
              <option value="">{t.custd_class_none}</option>
              {choices.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.code}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t.custd_class_reason}
            <textarea value={form.reason} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} rows={3} maxLength={500} />
          </label>
          {problems.length > 0 && (
            <ul className="reasons" role="alert">
              {problems.map((p) => (
                <li key={p}>{t[`custd_class_problem_${p}`]}</li>
              ))}
            </ul>
          )}
          <div className="actions">
            <button type="submit" disabled={busy || classes === null} aria-disabled={busy || classes === null}>
              {busy || classes === null ? t.users_loading : t.custd_save}
            </button>
            <button type="button" className="button--secondary" onClick={() => setOpen(false)} disabled={busy}>
              {t.od_cancel}
            </button>
          </div>
        </form>
      )}
      {stepUp}
      <p role={result && !good ? 'alert' : 'status'} className={result && !good ? 'form-error' : 'table-note'}>
        {result && t[`custd_class_msg_${result}`]}
      </p>
    </>
  );
}
