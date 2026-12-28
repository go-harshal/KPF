'use client';
// One customer (screen A05, detail). Facts, customer types and saved addresses. Super Admin and General Manager can also edit the
// name, alternate mobile, GSTIN and notes. The API does not return the saved alternate mobile, GSTIN or notes, so those boxes start
// empty and an empty box keeps what is saved. The change is sent with the version read with the page (If-Match).
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, formatWhen } from '../lib/api-client.js';
import { CORRECTABLE_STATUSES } from '../lib/correction-rules.js';
import { customerPatch, reasonProblem, statusActions } from '../lib/customer-rules.js';
import CustomerAccountDetails from './CustomerAccountDetails.js';
import CustomerClassification from './CustomerClassification.js';
import CustomerDelete from './CustomerDelete.js';
import CustomerOffers from './CustomerOffers.js';
import useStepUp from './use-step-up.js';
import { messages } from '../lib/i18n.js';

const EMPTY = { fullName: '', alternateMobile: '', gstin: '', additionalInformation: '' };

export default function CustomerDetail({
  lang,
  id,
  canWrite = false,
  canClassify = false,
  canDelete = false,
  canAssign = false,
  isSuper = false,
}) {
  const t = messages[lang];
  const [c, setC] = useState(null);
  const [etag, setEtag] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | missing | failed | deleted | closed
  const [editing, setEditing] = useState(false);
  const [fields, setFields] = useState(EMPTY);
  const [problems, setProblems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const panel = useRef(null);
  const { guard, panel: stepUp } = useStepUp(lang);
  const [verb, setVerb] = useState(null);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState('');
  const note = useRef(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await apiGet(`/admin/customers/${encodeURIComponent(id)}`);
      if (!live) return;
      if (res.ok) {
        setC(res.data);
        setEtag(res.etag);
        setState('ready');
      } else setState(res.status === 403 ? 'denied' : res.status === 404 ? 'missing' : 'failed');
    })();
    return () => {
      live = false;
    };
  }, [id]);
  useEffect(() => {
    if (editing) panel.current?.focus();
  }, [editing]);
  useEffect(() => {
    if (result) note.current?.focus();
  }, [result]);

  const typeNames = (list) => (list ?? []).map((x) => t[`ctype_${x}`] ?? x).join(', ') || '-';
  const edit = (name) => (e) => {
    const value = e.target.value;
    setFields((f) => ({ ...f, [name]: value }));
    setProblems([]);
  };
  function begin() {
    setFields({ ...EMPTY, fullName: c.fullName });
    setProblems([]);
    setResult('');
    setEditing(true);
  }

  async function save(e) {
    e.preventDefault();
    const { body, problems: found } = customerPatch(c, fields);
    if (found.length > 0) {
      setProblems(found);
      return;
    }
    if (Object.keys(body).length === 0) {
      setEditing(false);
      setResult('unchanged');
      return;
    }
    setBusy(true);
    setProblems([]);
    const res = await apiSend('PATCH', `/admin/customers/${encodeURIComponent(id)}`, body, { ifMatch: etag });
    setBusy(false);
    if (res.ok) {
      setC(res.data);
      setEtag(res.etag);
      setEditing(false);
      setResult('saved');
    } else if (res.status === 412) setResult('stale');
    else if (res.status === 404) setResult('gone');
    else if (res.status === 403) setResult('denied');
    else if (res.status === 422) {
      const codes = [...new Set((res.errors ?? []).map((x) => x.message))];
      setProblems(codes);
      setResult(codes.length ? '' : 'invalid');
    } else setResult('failed');
  }

  async function changeStatus(e) {
    e.preventDefault();
    const bad = reasonProblem(reason);
    if (bad) {
      setReasonError(bad);
      return;
    }
    setReasonError('');
    setBusy(true);
    guard(
      () => apiSend('POST', `/admin/customers/${encodeURIComponent(id)}/${verb}`, { reason: reason.trim(), expectedVersion: c.version }),
      (res) => {
        setBusy(false);
        if (res.ok) {
          setC(res.data);
          setEtag(res.etag);
          setVerb(null);
          setReason('');
          setResult(`status_${verb}`);
        } else if (res.status === 412) setResult('stale');
        else if (res.status === 409) setResult(res.code === 'NEVER_APPROVED' ? 'neverApproved' : 'statusNotAllowed');
        else if (res.status === 404) setResult('gone');
        else if (res.status === 403) setResult(res.code === 'STEP_UP_CANCELLED' ? 'stepCancelled' : 'denied');
        else if (res.status === 422) setReasonError('INVALID');
        else setResult('failed');
      },
    );
  }

  const fact = (label, value) => (
    <div className="fact">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
  const isActive = c?.status === 'ACTIVE';
  const good = result === 'saved' || result === 'unchanged' || result.startsWith('status_');

  return (
    <section aria-labelledby="custd-h">
      <p>
        <Link href="/portal/customers">{t.custd_back}</Link>
      </p>
      <h1 id="custd-h">{c ? c.fullName : t.custd_title}</h1>
      {(state === 'deleted' || state === 'closed') && (
        <p role="status" className="table-note">
          {state === 'closed' ? t.custdel_closed : t.custdel_done}
        </p>
      )}
      {state === 'loading' && <p role="status">{t.users_loading}</p>}
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.cust_denied}
        </p>
      )}
      {state === 'missing' && (
        <p role="alert" className="form-error">
          {t.custd_missing}
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="form-error">
          {t.errDown}
        </p>
      )}
      {state === 'ready' && c && (
        <>
          <dl className="facts">
            {fact(t.users_status, t[`cust_status_${c.status}`] ?? c.status)}
            {fact(t.onb_business, c.businessName || '-')}
            {fact(t.users_email, c.email)}
            {fact(t.users_mobile, c.mobileMasked ?? '-')}
            {fact(t.onb_requested, typeNames(c.requestedCustomerTypes))}
            {isActive && fact(t.onbd_approvedTypes, typeNames(c.approvedCustomerTypes))}
            {c.pricingClassId && fact(t.custd_pricingClass, <code>{c.pricingClassId}</code>)}
            {c.status === 'REJECTED' && c.rejectionReason && fact(t.od_reason, c.rejectionReason)}
            {fact(t.onb_registered, c.createdAt ? formatWhen(c.createdAt, lang) : '-')}
            {c.approvedAt && fact(t.custd_approvedOn, formatWhen(c.approvedAt, lang))}
            {c.approvedBy && fact(t.custd_approvedBy, c.approvedBy.displayName)}
          </dl>

          {canWrite && !editing && (
            <div className="actions">
              <button type="button" onClick={begin}>
                {t.custd_edit}
              </button>
            </div>
          )}
          {canWrite && !editing && statusActions(c.status).length > 0 && (
            <div className="actions" role="group" aria-label={t.custd_statusGroup}>
              {statusActions(c.status).map((v) => (
                <button
                  key={v}
                  type="button"
                  className="button--secondary"
                  aria-pressed={verb === v}
                  onClick={() => {
                    setVerb(v);
                    setReason('');
                    setReasonError('');
                    setResult('');
                  }}
                >
                  {t[`custd_do_${v}`]}
                </button>
              ))}
            </div>
          )}
          {canWrite && verb && statusActions(c.status).includes(verb) && (
            <form method="post" className="panel" onSubmit={changeStatus} noValidate aria-labelledby="custd-status-h">
              <h2 id="custd-status-h">{t[`custd_do_${verb}`]}</h2>
              <p>{t[`custd_help_${verb}`]}</p>
              <label>
                {t.custd_reason}
                <textarea
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value);
                    setReasonError('');
                  }}
                  rows={3}
                  maxLength={500}
                  aria-invalid={reasonError ? 'true' : undefined}
                />
              </label>
              {reasonError && (
                <p role="alert" className="form-error">
                  {t[`custd_reason_${reasonError}`] ?? t.custd_msg_invalid}
                </p>
              )}
              <div className="actions">
                <button type="submit" disabled={busy} aria-disabled={busy}>
                  {busy ? t.users_loading : t[`custd_confirm_${verb}`]}
                </button>
                <button type="button" className="button--secondary" onClick={() => setVerb(null)} disabled={busy}>
                  {t.od_cancel}
                </button>
              </div>
            </form>
          )}
          {stepUp}
          {canWrite && !editing && CORRECTABLE_STATUSES.includes(c.status) && (
            <CustomerAccountDetails
              lang={lang}
              id={id}
              customer={c}
              isSuper={isSuper}
              onSaved={(data, tag) => {
                setC(data);
                setEtag(tag);
              }}
            />
          )}
          {canAssign && c.status === 'ACTIVE' && <CustomerOffers lang={lang} customerId={id} />}
          {canDelete && (c.status === 'DEACTIVATED' || c.status === 'REJECTED') && (
            <CustomerDelete lang={lang} id={id} onDeleted={(kept) => setState(kept ? 'closed' : 'deleted')} />
          )}
          {canClassify && c.approvedAt && (
            <CustomerClassification
              lang={lang}
              customer={c}
              onSaved={(data, tag) => {
                setC(data);
                setEtag(tag);
              }}
            />
          )}
          {editing && (
            <form method="post" className="panel" onSubmit={save} noValidate aria-labelledby="custd-edit-h">
              <h2 id="custd-edit-h" tabIndex={-1} ref={panel}>
                {t.custd_editTitle}
              </h2>
              <p>{t.custd_editHelp}</p>
              <label>
                {t.custd_fullName}
                <input type="text" value={fields.fullName} onChange={edit('fullName')} maxLength={120} autoComplete="off" />
              </label>
              <label>
                {t.custd_altMobile}
                <input
                  type="text"
                  inputMode="tel"
                  value={fields.alternateMobile}
                  onChange={edit('alternateMobile')}
                  maxLength={16}
                  autoComplete="off"
                />
              </label>
              <label>
                {t.custd_gstin}
                <input type="text" value={fields.gstin} onChange={edit('gstin')} maxLength={15} autoComplete="off" />
              </label>
              <label>
                {t.custd_info}
                <textarea value={fields.additionalInformation} onChange={edit('additionalInformation')} rows={3} maxLength={1000} />
              </label>
              <div className="actions">
                <button type="submit" disabled={busy} aria-disabled={busy}>
                  {busy ? t.users_loading : t.custd_save}
                </button>
                <button type="button" className="button--secondary" onClick={() => setEditing(false)} disabled={busy}>
                  {t.od_cancel}
                </button>
              </div>
            </form>
          )}
          <p role={result && !good ? 'alert' : 'status'} ref={note} tabIndex={-1} className={result && !good ? 'form-error' : 'table-note'}>
            {result && t[`custd_msg_${result}`]}
          </p>
          {problems.length > 0 && (
            <div role="alert">
              <ul className="reasons">
                {problems.map((m) => (
                  <li key={m}>{t[`custd_problem_${m}`] ?? m}</li>
                ))}
              </ul>
            </div>
          )}

          <h2>{t.onbd_addresses}</h2>
          {(c.addresses ?? []).length === 0 ? (
            <p>{t.onbd_noAddress}</p>
          ) : (
            <ul className="address-list">
              {c.addresses.map((a) => (
                <li key={a.id} className="panel">
                  <strong>{a.businessName || c.businessName || c.fullName}</strong>
                  {a.isDefault && <> · {t.custd_default}</>}
                  {a.isActive === false && <> · {t.custd_inactive}</>}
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
        </>
      )}
    </section>
  );
}
