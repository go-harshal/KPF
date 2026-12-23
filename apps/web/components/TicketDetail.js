'use client';
// Ticket detail (screen A21, detail view): the ticket and its message thread, as the API returns them for this role, and the staff
// actions: reply, resolve, reopen, escalate and assign. A button is shown only when the role may use it on a ticket at this level
// (lib/ticket-rules.js); the server still decides. After every change the ticket is read again, so the thread and the status shown
// are what the server holds. A reply has no idempotency key in the contract, so the button is locked while a request is out.
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, formatWhen, query } from '../lib/api-client.js';
import { assigneeRolesFor, canActOnTicket, canAssignTickets, escalationTargets } from '../lib/ticket-rules.js';
import { messages } from '../lib/i18n.js';
import TicketFilePicker, { TicketFileLinks } from './TicketFiles.js';

// The 409 codes the contract names for these operations, and the message each one gets.
const CONFLICTS = {
  TICKET_RESOLVED: 'resolved',
  TICKET_NOT_RESOLVED: 'notResolved',
  TICKET_THREAD_FULL: 'full',
  LEVEL_NOT_HIGHER: 'levelNotHigher',
  LEVEL_CANNOT_GO_DOWN: 'levelNotHigher',
  REOPEN_WINDOW_PASSED: 'windowPassed',
};

const GOOD = ['staged', 'replied', 'resolvedOk', 'reopened', 'escalated', 'assigned']; // results that are good news; the rest are shown as errors

export default function TicketDetail({ lang, id, role }) {
  const t = messages[lang];
  const [data, setData] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | missing | failed
  const [mode, setMode] = useState(null); // null | resolve | reopen | escalate | assign
  const [text, setText] = useState(''); // the text of the open form (resolution, reason)
  const [reply, setReply] = useState('');
  const [files, setFiles] = useState([]); // uploaded, to go with the reply
  const [sending, setSending] = useState(false);
  const [toLevel, setToLevel] = useState('');
  const [assignee, setAssignee] = useState('');
  const [people, setPeople] = useState(null); // null = not loaded; otherwise [{id, name}]
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const note = useRef(null);
  const panel = useRef(null);

  const read = useCallback(async () => {
    const res = await apiGet(`/admin/tickets/${encodeURIComponent(id)}`);
    if (res.ok) {
      setData(res.data);
      setState('ready');
    } else setState(res.status === 403 ? 'denied' : res.status === 404 ? 'missing' : 'failed');
    return res.ok;
  }, [id]);

  useEffect(() => {
    // Reading the ticket when the page opens is the point of this effect; the setters run after the answer arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    read();
  }, [read]);
  useEffect(() => {
    if (mode) panel.current?.focus();
  }, [mode]);
  useEffect(() => {
    if (result) note.current?.focus();
  }, [result]);

  const level = data?.ticket?.escalationLevel;
  const resolved = data?.ticket?.status === 'RESOLVED';
  const mayAct = state === 'ready' && canActOnTicket(role, level);
  const mayAssign = state === 'ready' && mayAct && !resolved && canAssignTickets(role);
  const targets = escalationTargets(level);

  function open(next) {
    setText('');
    setToLevel(String(targets[0] ?? ''));
    setAssignee('');
    setResult('');
    setMode(next);
    if (next === 'assign' && people === null) loadPeople();
  }
  function close() {
    setMode(null);
    setResult('');
  }
  async function loadPeople() {
    const lists = await Promise.all(
      assigneeRolesFor(level).map((r) => apiGet(`/admin/users${query({ role: r, status: 'ACTIVE', limit: 100 })}`)),
    );
    const rows = lists.flatMap((r) => (r.ok ? (r.page?.items ?? []) : []));
    setPeople(rows.map((u) => ({ id: u.id, name: u.fullName })));
  }

  // One place for every staff action: send, read the ticket again, show one message.
  async function act(path, body, okKey, { clear, method = 'POST' } = {}) {
    setBusy(true);
    setResult('');
    const res = await apiSend(method, `/admin/tickets/${encodeURIComponent(id)}/${path}`, body);
    if (res.ok) {
      const fresh = await read();
      clear?.();
      setMode(null);
      setResult(fresh ? okKey : 'refreshFailed');
    } else if (res.status === 409) setResult(CONFLICTS[res.code] ?? 'conflict');
    else if (res.status === 403) setResult('denied');
    else if (res.status === 404) setResult('gone');
    else if (res.status === 422) setResult('invalid');
    else setResult('failed');
    setBusy(false);
  }

  const send = (e) => {
    e.preventDefault();
    if (reply.trim().length < 1 || reply.length > 5000) return setResult('replyInvalid');
    const body = { message: reply.trim(), ...(files.length > 0 ? { attachmentAssetIds: files.map((f) => f.id) } : {}) };
    const clear = () => {
      setReply('');
      setFiles([]);
    };
    act('messages', body, 'replied', { clear });
  };
  const submit = (e) => {
    e.preventDefault();
    const v = text.trim();
    if (mode === 'resolve') {
      if (v.length < 3 || v.length > 1000) return setResult('resolutionInvalid');
      return act('resolve', { resolution: v }, 'resolvedOk');
    }
    if (mode === 'reopen') {
      if (v.length < 3) return setResult('reasonInvalid');
      return act('reopen', { reason: v }, 'reopened');
    }
    if (mode === 'escalate') {
      if (!toLevel) return setResult('invalid');
      if (v.length < 3 || v.length > 500) return setResult('escReasonInvalid');
      return act('escalate', { toLevel: Number(toLevel), reason: v }, 'escalated');
    }
    if (mode === 'assign') {
      if (!assignee) return setResult('noAssignee');
      return act('assign', { assigneeUserId: assignee, ...(v ? { reason: v } : {}) }, 'assigned');
    }
  };

  const k = data?.ticket;
  const stageName = (s) => (lang === 'hi' && s.hi ? s.hi : s.en);

  const fact = (label, value) => (
    <div className="fact">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );

  return (
    <section aria-labelledby="ticket-h">
      <p>
        <Link href="/portal/tickets">{t.td_back}</Link>
      </p>
      <h1 id="ticket-h">{k ? k.title : t.td_title}</h1>
      {state === 'loading' && <p role="status">{t.users_loading}</p>}
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.tk_denied}
        </p>
      )}
      {state === 'missing' && (
        <p role="alert" className="form-error">
          {t.td_missing}
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="form-error">
          {t.errDown}
        </p>
      )}
      {state === 'ready' && k && (
        <>
          <dl className="facts">
            {fact(t.ord_status, t[`tstatus_${k.status}`] ?? k.status)}
            {k.stage && fact(t.ts_stage, stageName(k.stage))}
            {fact(t.tk_priority, t[`tprio_${k.priority}`] ?? k.priority)}
            {fact(t.tk_category, k.category ?? '-')}
            {fact(
              t.ordl_customer,
              k.customerName ? (k.customerBusinessName ? `${k.customerName} (${k.customerBusinessName})` : k.customerName) : '-',
            )}
            {fact(t.tk_assignee, k.assignee?.displayName ?? t.tk_unassigned)}
            {fact(t.tk_level, k.escalationLevel ?? '-')}
            {fact(t.tk_created, formatWhen(k.createdAt, lang))}
            {k.responseDueAt &&
              fact(t.tt_answerBy, `${formatWhen(k.responseDueAt, lang)}${k.responseOverdue ? ` · ${t.tt_answerLate}` : ''}`)}
            {k.resolutionDueAt &&
              fact(t.tt_resolveBy, `${formatWhen(k.resolutionDueAt, lang)}${k.resolutionOverdue ? ` · ${t.tt_resolveLate}` : ''}`)}
            {k.escalatesAt && fact(t.tk_escalates, formatWhen(k.escalatesAt, lang))}
            {k.orderId && (
              <div className="fact">
                <dt>{t.td_order}</dt>
                <dd>
                  <Link href={`/portal/orders/${encodeURIComponent(k.orderId)}`}>{t.td_openOrder}</Link>
                </dd>
              </div>
            )}
          </dl>
          {k.description && (
            <>
              <h2>{t.td_description}</h2>
              <p className="message__body">{k.description}</p>
            </>
          )}
          <TicketFileLinks lang={lang} ids={k.attachmentAssetIds} />
          <h2>{t.td_thread}</h2>
          {data.messages.length === 0 ? (
            <p>{t.td_noMessages}</p>
          ) : (
            <ol className="thread" aria-label={t.td_thread}>
              {data.messages.map((m) => (
                <li key={m.id} className={`message message--${m.authorType === 'STAFF' ? 'staff' : 'customer'}`}>
                  <p className="message__meta">
                    <strong>{m.authorType === 'STAFF' ? t.td_staff : t.td_customer}</strong> · {formatWhen(m.createdAt, lang)}
                  </p>
                  <p className="message__body">{m.body}</p>
                  <TicketFileLinks lang={lang} ids={m.attachmentAssetIds} />
                </li>
              ))}
            </ol>
          )}

          {mayAct && !resolved && !mode && data.stageChoices?.length > 0 && (
            <label>
              {t.ts_stage}
              <select
                value={k.stage?.en ?? ''}
                disabled={busy}
                onChange={(e) => act('stage', { stage: e.target.value || null }, 'staged', { method: 'PUT' })}
              >
                <option value="">{t.ts_none}</option>
                {/* a stage removed from the list since it was given still shows as the current one */}
                {k.stage && !data.stageChoices.some((s) => s.en === k.stage.en) && <option value={k.stage.en}>{stageName(k.stage)}</option>}
                {data.stageChoices.map((s) => (
                  <option key={s.en} value={s.en}>
                    {stageName(s)}
                    {s.customerSees ? '' : ` (${t.ts_staffOnly})`}
                  </option>
                ))}
              </select>
            </label>
          )}

          {mayAct && !resolved && !mode && (
            <form method="post" onSubmit={send} noValidate>
              <h2>{t.tact_replyTitle}</h2>
              <label>
                {t.tact_replyLabel}
                <textarea value={reply} onChange={(e) => setReply(e.target.value)} rows={4} maxLength={5000} />
              </label>
              <p className="table-note">{t.tact_replyHelp}</p>
              <TicketFilePicker lang={lang} files={files} onChange={setFiles} onBusy={setSending} />
              <div className="actions">
                <button type="submit" disabled={busy || sending} aria-disabled={busy || sending}>
                  {t.tact_send}
                </button>
              </div>
            </form>
          )}

          {mayAct && !mode && (
            <div className="actions">
              {!resolved && (
                <button type="button" className="button--secondary" onClick={() => open('resolve')}>
                  {t.tact_resolve}
                </button>
              )}
              {!resolved && targets.length > 0 && (
                <button type="button" className="button--secondary" onClick={() => open('escalate')}>
                  {t.tact_escalate}
                </button>
              )}
              {mayAssign && (
                <button type="button" className="button--secondary" onClick={() => open('assign')}>
                  {t.tact_assign}
                </button>
              )}
              {resolved && (
                <button type="button" className="button--secondary" onClick={() => open('reopen')}>
                  {t.tact_reopen}
                </button>
              )}
            </div>
          )}

          {mode && (
            <form method="post" className="panel" onSubmit={submit} noValidate>
              <h2 ref={panel} tabIndex={-1}>
                {t[`tact_${mode}Title`]}
              </h2>
              <p>{t[`tact_${mode}Help`]}</p>
              {mode === 'escalate' && (
                <label>
                  {t.tact_toLevel}
                  <select value={toLevel} onChange={(e) => setToLevel(e.target.value)}>
                    {targets.map((l) => (
                      <option key={l} value={l}>
                        {t[`tact_level${l}`]}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {mode === 'assign' && (
                <label>
                  {t.tact_assignee}
                  <select value={assignee} onChange={(e) => setAssignee(e.target.value)} disabled={people === null}>
                    <option value="">{people === null ? t.users_loading : t.tact_pick}</option>
                    {(people ?? []).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {mode === 'assign' && people !== null && people.length === 0 && <p className="table-note">{t.tact_noPeople}</p>}
              <label>
                {t[`tact_${mode}Field`]}
                <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={mode === 'resolve' ? 1000 : 500} />
              </label>
              <div className="actions">
                <button type="submit" disabled={busy} aria-disabled={busy}>
                  {t[`tact_${mode}Confirm`]}
                </button>
                <button type="button" className="button--secondary" onClick={close} disabled={busy}>
                  {t.od_cancel}
                </button>
              </div>
            </form>
          )}
          <p
            role={result && !GOOD.includes(result) ? 'alert' : 'status'}
            ref={note}
            tabIndex={-1}
            className={result && !GOOD.includes(result) ? 'form-error' : 'table-note'}
          >
            {result && t[`tact_msg_${result}`]}
          </p>
        </>
      )}
    </section>
  );
}
