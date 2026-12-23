'use client';
// One grievance (A26) or one data-rights request (A27) with the steps staff may take. A grievance: acknowledge (which queues the
// complaint copy to the customer by email), resolve, escalate. A data-rights request, Super Admin only: verify identity, start,
// fulfil, partly fulfil, reject. Every step sends the version it was read at, so a change made meanwhile is refused (412). Resolve and
// the privacy steps carry an Idempotency-Key, kept for a retry after a failure. Text is never trusted: the server checks it again.
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, formatWhen } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import {
  grievanceActions,
  grievanceBody,
  isOverdue,
  privacyActions,
  privacyBody,
  privacyNeedsReason,
  privacyTakesOutcome,
  rightsFailure,
} from '../lib/rights-rules.js';

const newKey = () =>
  globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}-kpf`;
const GOOD = ['done'];

export default function RightsDetail({ lang, kind, id, canAct = false }) {
  const t = messages[lang];
  const privacy = kind === 'privacy';
  const base = privacy ? '/admin/privacy-requests' : '/admin/grievances';
  const [item, setItem] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | missing | failed
  const [action, setAction] = useState(null);
  const [text, setText] = useState('');
  const [hold, setHold] = useState('');
  const [outcome, setOutcome] = useState('');
  const [problems, setProblems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const [now] = useState(() => Date.now());
  const key = useRef({ sig: '', key: '' });
  const panel = useRef(null);
  const note = useRef(null);

  const read = useCallback(async () => {
    const res = await apiGet(`${base}/${encodeURIComponent(id)}`);
    if (res.ok) {
      setItem(res.data);
      setState('ready');
    } else setState(res.status === 403 ? 'denied' : res.status === 404 ? 'missing' : 'failed');
  }, [base, id]);
  useEffect(() => {
    // Reading the record when the page opens is the point of this effect; the setters run after the answer arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    read();
  }, [read]);
  useEffect(() => {
    if (action) panel.current?.focus();
  }, [action]);
  useEffect(() => {
    if (result) note.current?.focus();
  }, [result]);

  const actions = privacy ? privacyActions(item, { canDecide: canAct }) : grievanceActions(item, { canWrite: canAct });
  const begin = (a) => {
    setAction(a);
    setText('');
    setHold('');
    setOutcome('');
    setProblems([]);
    setResult('');
  };

  async function submit(e) {
    e.preventDefault();
    let body;
    let path;
    if (privacy) {
      const c = privacyBody(action, item, { reason: text, legalHold: hold, outcome });
      if (c.problems.length) return setProblems(c.problems);
      body = c.body;
      path = `${base}/${encodeURIComponent(id)}/process`;
    } else {
      const c = grievanceBody(action, item, text);
      if (c.problem) return setProblems([c.problem]);
      body = c.body;
      path = `${base}/${encodeURIComponent(id)}/${action}`;
    }
    setBusy(true);
    setProblems([]);
    const sig = JSON.stringify(body);
    if (key.current.sig !== sig) key.current = { sig, key: newKey() };
    const needsKey = privacy || action === 'resolve';
    const res = await apiSend('POST', path, body, needsKey ? { idempotencyKey: key.current.key } : {});
    setBusy(false);
    if (res.ok) {
      key.current = { sig: '', key: '' };
      setItem(res.data);
      setAction(null);
      return setResult('done');
    }
    setResult(rightsFailure(res.status, res.code));
  }

  const fact = (label, value) => (
    <div className="fact">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
  const when = (v) => (v ? formatWhen(v, lang) : '-');
  const label = (a) => t[`rt_act_${a}`];
  const open = item && (privacy ? ['RECEIVED', 'IDENTITY_VERIFICATION', 'IN_PROGRESS'].includes(item.status) : item.status !== 'RESOLVED');
  const good = GOOD.includes(result);
  const textLabel = privacy
    ? privacyNeedsReason(action)
      ? t.rt_reason
      : null
    : { acknowledge: t.rt_noteOptional, resolve: t.rt_resolution, escalate: t.rt_reason }[action];
  return (
    <section aria-labelledby="rd-h">
      <p>
        <Link href={`/portal/${privacy ? 'privacy' : 'grievances'}`}>{t.rt_back}</Link>
      </p>
      {state === 'loading' && <p role="status">{t.users_loading}</p>}
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.rt_denied}
        </p>
      )}
      {state === 'missing' && (
        <p role="alert" className="form-error">
          {t.rt_missing}
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="form-error">
          {t.errDown}{' '}
          <button type="button" onClick={read}>
            {t.retry}
          </button>
        </p>
      )}
      {state === 'ready' && item && (
        <>
          <h1 id="rd-h">{privacy ? `${t.rt_privOne} ${item.id.slice(-8)}` : item.referenceNumber}</h1>
          <dl className="facts">
            {fact(
              t.ord_status,
              privacy ? (t[`rt_pstatus_${item.status}`] ?? item.status) : (t[`rt_gstatus_${item.status}`] ?? item.status),
            )}
            {privacy
              ? fact(t.rt_type, t[`rt_ptype_${item.requestType}`] ?? item.requestType)
              : fact(t.rt_level, `${item.escalationLevel ?? 1} / 3`)}
            {fact(
              t.rt_due,
              `${when(item.dueAt)}${open && isOverdue({ dueAt: item.dueAt, status: 'OPEN' }, now) ? ` - ${t.rt_overdue}` : ''}`,
            )}
            {fact(t.rt_received, when(privacy ? item.receivedAt : item.createdAt))}
            {!privacy && item.category && fact(t.rt_category, item.category)}
            {!privacy && item.priority && fact(t.rt_priority, t[`rt_prio_${item.priority}`] ?? item.priority)}
            {!privacy && item.acknowledgedAt && fact(t.rt_ackAt, when(item.acknowledgedAt))}
            {!privacy && item.complaintCopyIssuedAt && fact(t.rt_copyAt, when(item.complaintCopyIssuedAt))}
            {privacy &&
              item.customerId &&
              fact(
                t.rt_customer,
                <Link href={`/portal/customers/${encodeURIComponent(item.customerId)}`}>{item.customerId.slice(-8)}</Link>,
              )}
            {privacy && fact(t.rt_hold, item.legalHoldApplied ? t.rt_yes : t.rt_no)}
            {item.completedAt && fact(t.rt_doneAt, when(item.completedAt))}
            {item.resolvedAt && fact(t.rt_doneAt, when(item.resolvedAt))}
          </dl>
          {!privacy && item.description && (
            <>
              <h2>{t.rt_what}</h2>
              <p className="message__body">{item.description}</p>
            </>
          )}
          {item.resolution && (
            <>
              <h2>{t.rt_resolutionIs}</h2>
              <p className="message__body">{item.resolution}</p>
            </>
          )}
          {privacy && item.outcomeSummary && (
            <>
              <h2>{t.rt_outcomeIs}</h2>
              <p className="message__body">{item.outcomeSummary}</p>
            </>
          )}
          {privacy && item.reason && <p className="table-note">{`${t.rt_reasonIs}: ${item.reason}`}</p>}

          {actions.length > 0 && !action && (
            <div className="actions">
              {actions.map((a) => (
                <button
                  key={a}
                  type="button"
                  className={a === 'REJECT' || a === 'escalate' ? 'button--secondary' : undefined}
                  onClick={() => begin(a)}
                >
                  {label(a)}
                </button>
              ))}
            </div>
          )}
          {action && (
            <form method="post" className="panel" onSubmit={submit} noValidate aria-labelledby="rd-ph">
              <h2 id="rd-ph" tabIndex={-1} ref={panel}>
                {label(action)}
              </h2>
              <p>{t[`rt_help_${action}`]}</p>
              {textLabel && (
                <label>
                  {textLabel}
                  <textarea
                    value={text}
                    onChange={(e) => {
                      setText(e.target.value);
                      setProblems([]);
                    }}
                    rows={3}
                    maxLength={action === 'resolve' ? 2000 : 500}
                  />
                </label>
              )}
              {privacy && privacyNeedsReason(action) && (
                <label>
                  {t.rt_holdReason}
                  <textarea
                    value={hold}
                    onChange={(e) => {
                      setHold(e.target.value);
                      setProblems([]);
                    }}
                    rows={2}
                    maxLength={500}
                  />
                </label>
              )}
              {privacy && privacyTakesOutcome(action) && (
                <label>
                  {t.rt_outcome}
                  <textarea
                    value={outcome}
                    onChange={(e) => {
                      setOutcome(e.target.value);
                      setProblems([]);
                    }}
                    rows={3}
                    maxLength={1000}
                  />
                </label>
              )}
              {problems.length > 0 && (
                <div role="alert">
                  <ul className="reasons">
                    {problems.map((p) => (
                      <li key={p}>{t[`rt_problem_${p}`] ?? p}</li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="actions">
                <button type="submit" disabled={busy} aria-disabled={busy}>
                  {busy ? t.users_loading : t.rt_send}
                </button>
                <button
                  type="button"
                  className="button--secondary"
                  onClick={() => {
                    setAction(null);
                    setProblems([]);
                  }}
                  disabled={busy}
                >
                  {t.od_cancel}
                </button>
              </div>
            </form>
          )}
          <p role={result && !good ? 'alert' : 'status'} ref={note} tabIndex={-1} className={result && !good ? 'form-error' : 'table-note'}>
            {result && (t[`rt_msg_${result}`] ?? t.rt_msg_conflict)}
          </p>
        </>
      )}
    </section>
  );
}
