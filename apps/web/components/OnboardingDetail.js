'use client';
// One registration waiting for review (screen A04, detail). Approve picks the customer types to allow, from the ones the customer
// asked for; reject needs a reason the customer will see. The version read with the page and one Idempotency-Key per attempt go with
// every decision. Super Admin's override of a rejection is not here yet: it needs a fresh sign-in check, which the portal lacks.
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, formatWhen } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';

const newKey = () =>
  globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}-kpf`;

export default function OnboardingDetail({ lang, id, canDecide = false }) {
  const t = messages[lang];
  const [reg, setReg] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | missing | failed
  const [action, setAction] = useState(null); // null | approve | reject
  const [types, setTypes] = useState([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const key = useRef(null);
  const panel = useRef(null);
  const note = useRef(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await apiGet(`/admin/onboarding/${encodeURIComponent(id)}`);
      if (!live) return;
      if (res.ok) {
        setReg(res.data);
        setState('ready');
      } else setState(res.status === 403 ? 'denied' : res.status === 404 ? 'missing' : 'failed');
    })();
    return () => {
      live = false;
    };
  }, [id]);
  useEffect(() => {
    if (action) panel.current?.focus();
  }, [action]);
  useEffect(() => {
    if (result) note.current?.focus();
  }, [result]);

  const c = reg?.customer;
  function begin(kind) {
    key.current = newKey();
    setText('');
    setTypes(c?.requestedCustomerTypes ?? []);
    setResult('');
    setAction(kind);
  }
  function cancel() {
    key.current = null;
    setAction(null);
    setResult('');
  }
  const toggle = (ty) => setTypes((prev) => (prev.includes(ty) ? prev.filter((x) => x !== ty) : [...prev, ty]));

  async function confirm(e) {
    e.preventDefault();
    if (action === 'approve' && types.length === 0) return setResult('noTypes');
    if (action === 'approve' && text.length > 500) return setResult('remarksInvalid');
    if (action === 'reject' && (text.trim().length < 5 || text.length > 1000)) return setResult('reasonInvalid');
    setBusy(true);
    const body =
      action === 'approve'
        ? { approvedCustomerTypes: types, expectedVersion: reg.version, ...(text.trim() ? { remarks: text.trim() } : {}) }
        : { reason: text.trim(), expectedVersion: reg.version };
    const res = await apiSend('POST', `/admin/onboarding/${encodeURIComponent(id)}/${action}`, body, { idempotencyKey: key.current });
    setBusy(false);
    if (res.ok) {
      setReg((prev) => ({ ...prev, ...res.data }));
      setResult(action === 'approve' ? 'approved' : 'rejected');
      key.current = null;
      setAction(null);
    } else if (res.status === 412) setResult('stale');
    else if (res.status === 409) setResult('notAllowed');
    else if (res.status === 403) setResult('denied');
    else if (res.status === 422) setResult('invalid');
    else setResult('failed'); // the same key is kept, so pressing confirm again cannot decide twice
  }

  const fact = (label, value) => (
    <div className="fact">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
  const typeNames = (list) => (list ?? []).map((x) => t[`ctype_${x}`] ?? x).join(', ') || '-';

  return (
    <section aria-labelledby="reg-h">
      <p>
        <Link href="/portal/onboarding">{t.onbd_back}</Link>
      </p>
      <h1 id="reg-h">{c ? c.fullName : t.onbd_title}</h1>
      {state === 'loading' && <p role="status">{t.users_loading}</p>}
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.onb_denied}
        </p>
      )}
      {state === 'missing' && (
        <p role="alert" className="form-error">
          {t.onbd_missing}
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="form-error">
          {t.errDown}
        </p>
      )}
      {state === 'ready' && reg && c && (
        <>
          <dl className="facts">
            {fact(t.ord_status, t[`onb_status_${reg.status}`] ?? reg.status)}
            {fact(t.onb_business, c.businessName || '-')}
            {fact(t.users_email, c.email)}
            {fact(t.users_mobile, c.mobileMasked ?? '-')}
            {fact(t.onb_requested, typeNames(c.requestedCustomerTypes))}
            {reg.status === 'ACTIVE' && fact(t.onbd_approvedTypes, typeNames(c.approvedCustomerTypes))}
            {reg.status === 'REJECTED' && c.rejectionReason && fact(t.od_reason, c.rejectionReason)}
            {reg.marketingOwner && fact(t.onbd_owner, reg.marketingOwner.displayName)}
            {fact(t.onb_registered, formatWhen(reg.createdAt, lang))}
          </dl>

          <h2>{t.onbd_addresses}</h2>
          {(c.addresses ?? []).length === 0 ? (
            <p>{t.onbd_noAddress}</p>
          ) : (
            <ul className="address-list">
              {c.addresses.map((a) => (
                <li key={a.id} className="panel">
                  <strong>{a.businessName || c.businessName || c.fullName}</strong>
                  <br />
                  {[a.addressLine1, a.addressLine2, a.landmark, a.villageCity, a.taluka, a.district, a.state, a.pinCode]
                    .filter(Boolean)
                    .join(', ')}
                  {a.contactPerson && (
                    <>
                      <br />
                      {a.contactPerson} {a.contactMobileMasked ?? ''}
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}

          {(reg.approvalHistory ?? []).length > 0 && (
            <>
              <h2>{t.onbd_history}</h2>
              <ol className="thread">
                {reg.approvalHistory.map((h, i) => (
                  <li key={i} className="message">
                    <p className="message__meta">
                      <strong>{t[`onbd_decision_${h.decision}`] ?? h.decision}</strong> · {h.actor?.displayName} · {formatWhen(h.at, lang)}
                    </p>
                    {(h.reason || h.remarks) && <p className="message__body">{h.reason || h.remarks}</p>}
                  </li>
                ))}
              </ol>
            </>
          )}

          {canDecide && reg.status === 'PENDING_APPROVAL' && !action && (
            <div className="actions">
              <button type="button" onClick={() => begin('approve')}>
                {t.onbd_approve}
              </button>
              <button type="button" className="button--secondary" onClick={() => begin('reject')}>
                {t.onbd_reject}
              </button>
            </div>
          )}
          {action && (
            <form className="panel" onSubmit={confirm} noValidate>
              <h2 ref={panel} tabIndex={-1}>
                {action === 'approve' ? t.onbd_approveTitle : t.onbd_rejectTitle}
              </h2>
              <p>{action === 'approve' ? t.onbd_approveHelp : t.onbd_rejectHelp}</p>
              {action === 'approve' && (
                <fieldset>
                  <legend>{t.onbd_allowTypes}</legend>
                  {c.requestedCustomerTypes.map((ty) => (
                    <label key={ty} className="check">
                      <input type="checkbox" checked={types.includes(ty)} onChange={() => toggle(ty)} />
                      {t[`ctype_${ty}`] ?? ty}
                    </label>
                  ))}
                </fieldset>
              )}
              <label>
                {action === 'approve' ? t.onbd_remarks : t.onbd_reasonLabel}
                <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={action === 'approve' ? 500 : 1000} />
              </label>
              <div className="actions">
                <button type="submit" disabled={busy} aria-disabled={busy}>
                  {action === 'approve' ? t.onbd_approveConfirm : t.onbd_rejectConfirm}
                </button>
                <button type="button" className="button--secondary" onClick={cancel} disabled={busy}>
                  {t.od_cancel}
                </button>
              </div>
            </form>
          )}
          <p
            role={result === 'approved' || result === 'rejected' ? 'status' : 'alert'}
            ref={note}
            tabIndex={-1}
            className={result && result !== 'approved' && result !== 'rejected' ? 'form-error' : 'table-note'}
          >
            {result && t[`onbd_msg_${result}`]}
          </p>
        </>
      )}
    </section>
  );
}
