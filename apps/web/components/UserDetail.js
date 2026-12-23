'use client';
// One staff account (screen A03, detail). Everyone who may open the Staff users list sees the facts. Super Admin and General Manager may also
// edit the name, mobile, role and reporting line of people BELOW their own role, and deactivate or reactivate them. Only Super Admin may
// reset someone's two-step verification, and delete an account that is already deactivated (permanent, D-0265). The API checks every one of
// these again; the page only hides what would be refused.
// The saved mobile number is never returned, so its box starts empty and an empty box keeps the saved number.
// A person invited but not yet active (PENDING_ACTIVATION) shows when the e-mailed link ends; "Send a new link" replaces it (D-0188).
// Super Admin alone is told whether an Assistant Manager or Marketing user must use two-step verification, and may switch that on or off (D-0190).
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, formatWhen } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import { loadAll } from '../lib/lookups.js';
import { etagFromVersion, mfaAction, mfaFact, mfaWords } from '../lib/mfa-rule.js';
import { actorOutranks, managerChoices, rolesTheActorMayGive, startForm, userPatch } from '../lib/user-form.js';
import useStepUp from './use-step-up.js';

const STATUS_TONE = { ACTIVE: 'success', SUSPENDED: 'warning', DEACTIVATED: 'danger', REJECTED: 'danger' };
const newKey = () =>
  globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}-kpf`;

export default function UserDetail({
  lang,
  id,
  actorRole,
  canWrite = false,
  canResetMfa = false,
  canSwitchMfa = false,
  canDelete = false,
}) {
  const t = messages[lang];
  const [u, setU] = useState(null);
  const [etag, setEtag] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | missing | failed | deleted
  const [staff, setStaff] = useState([]);
  const [mode, setMode] = useState(null); // null | edit | deactivate | reactivate | mfa | mfaOn | mfaOff | resend | remove
  const [sure, setSure] = useState(false);
  const [form, setForm] = useState(startForm(null));
  const [reason, setReason] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [problems, setProblems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const panel = useRef(null);
  const note = useRef(null);
  const attempt = useRef({ sig: '', key: '' });
  const { guard, panel: stepUp } = useStepUp(lang);

  useEffect(() => {
    let live = true;
    (async () => {
      const [res, all] = await Promise.all([
        apiGet(`/admin/users/${encodeURIComponent(id)}`),
        loadAll('/admin/users', { status: 'ACTIVE' }),
      ]);
      if (!live) return;
      setStaff(all.ok === false ? [] : all.items);
      if (res.ok) {
        setU(res.data);
        setEtag(res.etag);
        setState('ready');
      } else setState(res.status === 403 ? 'denied' : res.status === 404 ? 'missing' : 'failed');
    })();
    return () => {
      live = false;
    };
  }, [id]);
  useEffect(() => {
    if (mode) panel.current?.focus();
  }, [mode]);
  useEffect(() => {
    if (result) note.current?.focus();
  }, [result]);

  const may = canWrite && u && actorOutranks(actorRole, u.managementRole);
  const nameOf = (uid) => staff.find((s) => s.id === uid)?.fullName ?? uid;
  const begin = (next) => {
    setForm(startForm(u));
    setReason('');
    setNewEmail('');
    setSure(false);
    setProblems([]);
    setResult('');
    setMode(next);
  };
  const close = () => {
    setMode(null);
    setProblems([]);
  };
  const setField = (name) => (e) => {
    const value = e.target.value;
    setProblems([]);
    setForm((f) => {
      const next = { ...f, [name]: value };
      // A new role may not allow the person the box held; clear it rather than send a line the API refuses.
      if (name === 'role' && !managerChoices(value, staff, id).some((s) => s.id === f.reportsToUserId)) next.reportsToUserId = '';
      return next;
    });
  };

  // Read the account again. A reset answers with a smaller record than the page needs (no two-step verification fields, no version).
  async function reload() {
    const res = await apiGet(`/admin/users/${encodeURIComponent(id)}`);
    if (res.ok) {
      setU(res.data);
      setEtag(res.etag);
    }
  }

  function finish(res, okResult) {
    setBusy(false);
    if (res.ok) {
      attempt.current = { sig: '', key: '' }; // a later reset is a new request, not a replay of this one
      if (okResult === 'mfaReset') reload();
      else if (res.data) {
        setU(res.data);
        // The two-step verification switch answers with the new version but no ETag header; the next change must carry that version.
        const next = res.etag ?? etagFromVersion(res.data.version);
        if (next) setEtag(next);
      }
      setMode(null);
      setResult(okResult);
      return;
    }
    const code = res.code ?? '';
    if (res.status === 412) setResult('stale');
    else if (res.status === 404) setResult('gone');
    else if (res.status === 403 && code === 'STEP_UP_CANCELLED') setResult('cancelled');
    else if (res.status === 403) setResult(code === 'SELF_MFA_RESET_REFUSED' ? 'selfMfa' : 'denied');
    else if (res.status === 409 && mode === 'email' && code === 'USER_DETAILS_IN_USE') setResult('emailInUse');
    else if (res.status === 409)
      setResult(
        [
          'SELF_ACTION_REFUSED',
          'SUPER_ADMIN_PROTECTED',
          'STATUS_NOT_ALLOWED',
          'USER_DETAILS_IN_USE',
          'MFA_NOT_ENROLLED',
          'MFA_ENROLLED',
          'MFA_ALWAYS_REQUIRED',
          'ACCOUNT_NOT_IN_USE',
        ].includes(code)
          ? code
          : code === 'NOT_PENDING_ACTIVATION'
            ? 'notWaiting'
            : 'conflict',
      );
    else if (res.status === 422) {
      const codes = [...new Set((res.errors ?? []).map((x) => x.message))];
      setProblems(codes);
      setResult(codes.length ? '' : 'invalid');
    } else setResult('failed');
  }

  async function save(e) {
    e.preventDefault();
    const { body, problems: found } = userPatch(u, form);
    if (found.length > 0) return setProblems(found);
    if (Object.keys(body).length === 0) {
      setMode(null);
      return setResult('unchanged');
    }
    setBusy(true);
    finish(await apiSend('PATCH', `/admin/users/${encodeURIComponent(id)}`, body, { ifMatch: etag }), 'saved');
  }

  async function changeStatus(e) {
    e.preventDefault();
    const text = reason.trim();
    if (text.length < 3 || text.length > 500) return setProblems(['REASON_LENGTH']);
    setBusy(true);
    const path = `/admin/users/${encodeURIComponent(id)}/${mode}`;
    const body = { expectedVersion: u.version, reason: text };
    const send = () => apiSend('POST', path, body, { ifMatch: etag });
    // An account nobody ever activated goes back to waiting, with a new link, instead of becoming active.
    const done = (res) => finish(res, mode === 'reactivate' && res.data?.status === 'PENDING_ACTIVATION' ? 'reactivatePending' : mode);
    if (mode === 'reactivate') guard(send, done);
    else done(await send());
  }

  // Permanent. The account is gone afterwards, so the page says so instead of reading it again.
  async function remove(e) {
    e.preventDefault();
    const text = reason.trim();
    if (text.length < 5 || text.length > 500) return setProblems(['DELETE_REASON_LENGTH']);
    if (!sure) return setProblems(['NOT_CONFIRMED']);
    setBusy(true);
    const send = () => apiSend('POST', `/admin/users/${encodeURIComponent(id)}/delete`, { reason: text, confirmed: true });
    guard(send, (res) => {
      if (!res.ok) return finish(res, 'deleted');
      setBusy(false);
      setMode(null);
      setState('deleted');
    });
  }

  async function resetMfa(e) {
    e.preventDefault();
    const text = reason.trim();
    if (text.length < 3 || text.length > 500) return setProblems(['REASON_LENGTH']);
    setBusy(true);
    const sig = `${id}:${text}`;
    if (attempt.current.sig !== sig) attempt.current = { sig, key: newKey() };
    const send = () =>
      apiSend('POST', `/admin/users/${encodeURIComponent(id)}/mfa/reset`, { reason: text }, { idempotencyKey: attempt.current.key });
    guard(send, (res) => finish(res, 'mfaReset'));
  }

  // Require or stop requiring two-step verification (Assistant Manager and Marketing only). A repeat of the same wording and direction is the
  // same request, so a network retry cannot switch it twice.
  async function changeRule(e) {
    e.preventDefault();
    const text = reason.trim();
    if (text.length < 3 || text.length > 500) return setProblems(['REASON_LENGTH']);
    setBusy(true);
    const required = mode === 'mfaOn';
    const sig = `${id}:rule:${required}:${text}`;
    if (attempt.current.sig !== sig) attempt.current = { sig, key: newKey() };
    const send = () =>
      apiSend(
        'POST',
        `/admin/users/${encodeURIComponent(id)}/mfa/requirement`,
        { required, reason: text },
        { idempotencyKey: attempt.current.key },
      );
    guard(send, (res) => finish(res, required ? 'mfaOn' : 'mfaOff'));
  }

  async function resend(e) {
    e.preventDefault();
    setBusy(true);
    const sig = `${id}:resend`;
    if (attempt.current.sig !== sig) attempt.current = { sig, key: newKey() };
    const send = () =>
      apiSend('POST', `/admin/users/${encodeURIComponent(id)}/activation/resend`, {}, { idempotencyKey: attempt.current.key });
    guard(send, (res) => finish(res, 'resent'));
  }

  async function changeEmail(e) {
    e.preventDefault();
    const address = newEmail.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) || address.length > 254) return setProblems(['EMAIL_NOT_VALID']);
    setProblems([]);
    setBusy(true);
    const sig = `${id}:email:${address.toLowerCase()}`;
    if (attempt.current.sig !== sig) attempt.current = { sig, key: newKey() };
    const send = () =>
      apiSend('POST', `/admin/users/${encodeURIComponent(id)}/email`, { email: address }, { idempotencyKey: attempt.current.key });
    guard(send, (res) => finish(res, 'emailChanged'));
  }

  const fact = (label, value) => (
    <div className="fact">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
  const good = [
    'saved',
    'unchanged',
    'deactivate',
    'reactivate',
    'reactivatePending',
    'mfaReset',
    'mfaOn',
    'mfaOff',
    'resent',
    'emailChanged',
  ].includes(result);
  const mfa = u ? mfaFact(u) : null;
  const ruleAction = canSwitchMfa && u ? mfaAction(u) : null;
  const rolesToGive = rolesTheActorMayGive(actorRole);
  const managers = managerChoices(form.role, staff, id);
  const reasonForm = (onSubmit, label, submit) => (
    <form method="post" className="panel" onSubmit={onSubmit} noValidate aria-labelledby="ud-act-h">
      <h2 id="ud-act-h" tabIndex={-1} ref={panel}>
        {label}
      </h2>
      <p>{t[mode === 'deactivate' && u.status === 'PENDING_ACTIVATION' ? 'ud_help_deactivatePending' : `ud_help_${mode}`]}</p>
      <label>
        {t.ud_reason}
        <textarea
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
            setProblems([]);
          }}
          rows={3}
          maxLength={500}
        />
      </label>
      <div className="actions">
        <button type="submit" disabled={busy} aria-disabled={busy}>
          {busy ? t.users_loading : submit}
        </button>
        <button type="button" className="button--secondary" onClick={close} disabled={busy}>
          {t.od_cancel}
        </button>
      </div>
    </form>
  );

  return (
    <section aria-labelledby="ud-h">
      <p>
        <Link href="/portal/users">{t.ud_back}</Link>
      </p>
      <h1 id="ud-h">{u ? u.fullName || u.email : t.ud_title}</h1>
      {state === 'loading' && <p role="status">{t.users_loading}</p>}
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.users_denied}
        </p>
      )}
      {state === 'missing' && (
        <p role="alert" className="form-error">
          {t.ud_missing}
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="form-error">
          {t.errDown}
        </p>
      )}
      {state === 'deleted' && (
        <p role="status" className="table-note">
          {t.ud_msg_deleted}
        </p>
      )}
      {state === 'ready' && u && (
        <>
          <dl className="facts">
            {fact(
              t.users_status,
              <span className={`status status--${STATUS_TONE[u.status] ?? 'info'}`}>{t[`status_${u.status}`] ?? u.status}</span>,
            )}
            {fact(t.users_role, u.managementRole ? (t[`role_${u.managementRole}`] ?? u.managementRole) : '-')}
            {fact(t.users_email, u.email)}
            {fact(t.users_mobile, u.mobileMasked ?? '-')}
            {u.status === 'PENDING_ACTIVATION' &&
              fact(
                t.sf_link,
                u.activationExpiresAt ? t.sf_linkUntil.replace('{when}', formatWhen(u.activationExpiresAt, lang)) : t.sf_linkNone,
              )}
            {mfa && fact(t.mq_fact, mfaWords(mfa, t))}
            {fact(t.ud_reportsTo, u.reportsToUserId ? nameOf(u.reportsToUserId) : '-')}
            {fact(t.users_created, u.createdAt ? formatWhen(u.createdAt, lang) : '-')}
            {u.updatedAt && fact(t.ud_updated, formatWhen(u.updatedAt, lang))}
          </dl>

          {!mode && (may || canResetMfa || ruleAction) && (
            <div className="actions">
              {may && (
                <button type="button" onClick={() => begin('edit')}>
                  {t.ud_edit}
                </button>
              )}
              {may && u.status === 'PENDING_ACTIVATION' && (
                <button type="button" onClick={() => begin('resend')}>
                  {t.sf_resend}
                </button>
              )}
              {may && u.status === 'PENDING_ACTIVATION' && (
                <button type="button" className="button--secondary" onClick={() => begin('email')}>
                  {t.sf_changeEmail}
                </button>
              )}
              {may && (u.status === 'ACTIVE' || u.status === 'PENDING_ACTIVATION') && (
                <button type="button" className="button--secondary" onClick={() => begin('deactivate')}>
                  {t.ud_deactivate}
                </button>
              )}
              {may && u.status === 'DEACTIVATED' && (
                <button type="button" className="button--secondary" onClick={() => begin('reactivate')}>
                  {t.ud_reactivate}
                </button>
              )}
              {may && canDelete && u.status === 'DEACTIVATED' && (
                <button type="button" className="button--secondary" onClick={() => begin('remove')}>
                  {t.ud_delete}
                </button>
              )}
              {canResetMfa && u.managementRole && u.managementRole !== 'SUPER_ADMIN' && (
                <button type="button" className="button--secondary" onClick={() => begin('mfa')}>
                  {t.ud_mfa}
                </button>
              )}
              {ruleAction === 'on' && (
                <button type="button" className="button--secondary" onClick={() => begin('mfaOn')}>
                  {t.mq_goOn}
                </button>
              )}
              {ruleAction === 'off' && (
                <button type="button" className="button--secondary" onClick={() => begin('mfaOff')}>
                  {t.mq_goOff}
                </button>
              )}
            </div>
          )}
          {!mode && ruleAction === 'needsReset' && <p className="table-note">{t.mq_needsReset}</p>}

          {mode === 'edit' && (
            <form method="post" className="panel" onSubmit={save} noValidate aria-labelledby="ud-edit-h">
              <h2 id="ud-edit-h" tabIndex={-1} ref={panel}>
                {t.ud_editTitle}
              </h2>
              <p>{t.ud_editHelp}</p>
              <label>
                {t.users_name}
                <input type="text" value={form.fullName} onChange={setField('fullName')} maxLength={120} autoComplete="off" />
              </label>
              <label>
                {t.ud_newMobile}
                <input type="text" inputMode="tel" value={form.mobile} onChange={setField('mobile')} maxLength={13} autoComplete="off" />
              </label>
              <label>
                {t.users_role}
                <select value={form.role} onChange={setField('role')}>
                  {rolesToGive.map((r) => (
                    <option key={r} value={r}>
                      {t[`role_${r}`]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t.ud_reportsTo}
                <select
                  value={form.reportsToUserId}
                  onChange={setField('reportsToUserId')}
                  disabled={managers.length === 0 && !form.reportsToUserId}
                >
                  <option value="">{t.ud_noOne}</option>
                  {managers.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.fullName} ({t[`role_${m.managementRole}`]})
                    </option>
                  ))}
                </select>
              </label>
              <p className="table-note">{t.ud_roleNote}</p>
              <div className="actions">
                <button type="submit" disabled={busy} aria-disabled={busy}>
                  {busy ? t.users_loading : t.ud_save}
                </button>
                <button type="button" className="button--secondary" onClick={close} disabled={busy}>
                  {t.od_cancel}
                </button>
              </div>
            </form>
          )}
          {mode === 'deactivate' && reasonForm(changeStatus, t.ud_deactivateTitle, t.ud_deactivateGo)}
          {mode === 'reactivate' && reasonForm(changeStatus, t.ud_reactivateTitle, t.ud_reactivateGo)}
          {mode === 'remove' && (
            <form method="post" className="panel" onSubmit={remove} noValidate aria-labelledby="ud-del-h">
              <h2 id="ud-del-h" tabIndex={-1} ref={panel}>
                {t.ud_deleteTitle}
              </h2>
              <p>{t.ud_help_delete}</p>
              <label>
                {t.ud_reason}
                <textarea
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value);
                    setProblems([]);
                  }}
                  rows={3}
                  maxLength={500}
                />
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={sure}
                  onChange={(e) => {
                    setSure(e.target.checked);
                    setProblems([]);
                  }}
                />
                {t.ud_deleteSure}
              </label>
              <div className="actions">
                <button type="submit" disabled={busy} aria-disabled={busy}>
                  {busy ? t.users_loading : t.ud_deleteGo}
                </button>
                <button type="button" className="button--secondary" onClick={close} disabled={busy}>
                  {t.od_cancel}
                </button>
              </div>
            </form>
          )}
          {mode === 'mfa' && reasonForm(resetMfa, t.ud_mfaTitle, t.ud_mfaGo)}
          {mode === 'mfaOn' && reasonForm(changeRule, t.mq_goOn, t.mq_goOn)}
          {mode === 'mfaOff' && reasonForm(changeRule, t.mq_goOff, t.mq_goOff)}
          {mode === 'resend' && (
            <form method="post" className="panel" onSubmit={resend} aria-labelledby="ud-act-h">
              <h2 id="ud-act-h" tabIndex={-1} ref={panel}>
                {t.sf_resend}
              </h2>
              <p>{t.sf_resendHelp}</p>
              <div className="actions">
                <button type="submit" disabled={busy} aria-disabled={busy}>
                  {busy ? t.sf_resending : t.sf_resend}
                </button>
                <button type="button" className="button--secondary" onClick={close} disabled={busy}>
                  {t.od_cancel}
                </button>
              </div>
            </form>
          )}
          {mode === 'email' && (
            <form method="post" className="panel" onSubmit={changeEmail} noValidate aria-labelledby="ud-email-h">
              <h2 id="ud-email-h" tabIndex={-1} ref={panel}>
                {t.sf_changeEmail}
              </h2>
              <p>{t.sf_changeEmailHelp}</p>
              <label>
                {t.sf_newEmail}
                <input
                  type="email"
                  value={newEmail}
                  onChange={(ev) => setNewEmail(ev.target.value)}
                  maxLength={254}
                  autoComplete="off"
                  aria-invalid={problems.length > 0}
                />
              </label>
              <div className="actions">
                <button type="submit" disabled={busy} aria-disabled={busy}>
                  {busy ? t.sf_resending : t.sf_changeEmailGo}
                </button>
                <button type="button" className="button--secondary" onClick={close} disabled={busy}>
                  {t.od_cancel}
                </button>
              </div>
            </form>
          )}
          {stepUp}

          <p role={result && !good ? 'alert' : 'status'} ref={note} tabIndex={-1} className={result && !good ? 'form-error' : 'table-note'}>
            {result && (t[`ud_msg_${result}`] ?? t[`sf_msg_${result}`])}
          </p>
          {problems.length > 0 && (
            <div role="alert">
              <ul className="reasons">
                {problems.map((m) => (
                  <li key={m}>{t[`ud_problem_${m}`] ?? m}</li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}
