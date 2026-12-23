'use client';
// Invite a new staff member (screen A03, add). The person gets a one-time activation link at the e-mail address typed here and chooses
// their own password; this page never sees, makes or shows a password or the link (PRD 7.2, D-0188). Super Admin invites General
// Manager, Assistant Manager and Marketing; General Manager only the last two. The API checks every one of these again.
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { apiSend, formatWhen } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import { loadAll } from '../lib/lookups.js';
import { managerChoices, newStaffForm, rolesTheActorMayGive, userCreate } from '../lib/user-form.js';
import useStepUp from './use-step-up.js';

const newKey = () =>
  globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}-kpf`;
const FIELD = {
  NAME_LENGTH: 'sf-name',
  EMAIL_NOT_VALID: 'sf-email',
  EMAIL_MISMATCH: 'sf-email-again',
  NOT_AN_INDIAN_MOBILE: 'sf-mobile',
  ROLE_NOT_VALID: 'sf-role',
  MANAGER_NOT_FOUND: 'sf-reports',
  NOT_SELF: 'sf-reports',
  REPORTS_TO_ROLE_NOT_ALLOWED: 'sf-reports',
};

export default function StaffInvite({ lang, actorRole }) {
  const t = messages[lang];
  const [form, setForm] = useState(newStaffForm());
  const [staff, setStaff] = useState([]);
  const [problems, setProblems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(''); // '' | sent | inUse | denied | cancelled | invalid | failed
  const [sent, setSent] = useState(null); // { email, when } of the last invitation
  const note = useRef(null);
  const attempt = useRef({ sig: '', key: '' });
  const { guard, panel: stepUp } = useStepUp(lang);
  const rolesToGive = rolesTheActorMayGive(actorRole);

  useEffect(() => {
    let live = true;
    (async () => {
      const all = await loadAll('/admin/users', { status: 'ACTIVE' });
      if (live) setStaff(all.ok === false ? [] : all.items);
    })();
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (result || problems.length) note.current?.focus();
  }, [result, problems]);

  const managers = managerChoices(form.role, staff, null);
  const setField = (name) => (e) => {
    const value = e.target.value;
    setProblems([]);
    setResult('');
    setForm((f) => {
      const next = { ...f, [name]: value };
      // A new role may not allow the person the box held; clear it rather than send a line the API refuses.
      if (name === 'role' && !managerChoices(value, staff, null).some((s) => s.id === f.reportsToUserId)) next.reportsToUserId = '';
      return next;
    });
  };

  function finish(res, body) {
    setBusy(false);
    if (res.ok) {
      attempt.current = { sig: '', key: '' }; // the next invitation is a new request, not a replay of this one
      setSent({ email: body.email, when: res.data?.activationExpiresAt ? formatWhen(res.data.activationExpiresAt, lang) : '' });
      setForm(newStaffForm());
      setProblems([]);
      setResult('sent');
      return;
    }
    const code = res.code ?? '';
    if (res.status === 403) setResult(code === 'STEP_UP_CANCELLED' ? 'cancelled' : 'denied');
    else if (res.status === 409) setResult(code === 'USER_DETAILS_IN_USE' ? 'inUse' : 'failed');
    else if (res.status === 422) {
      const codes = [...new Set((res.errors ?? []).map((x) => x.message))];
      setProblems(codes);
      setResult(codes.length ? '' : 'invalid');
    } else setResult('failed');
  }

  function submit(e) {
    e.preventDefault();
    const { body, problems: found } = userCreate(form, actorRole);
    setResult('');
    if (found.length > 0) return setProblems(found);
    setProblems([]);
    setBusy(true);
    const sig = JSON.stringify(body);
    if (attempt.current.sig !== sig) attempt.current = { sig, key: newKey() }; // the same details sent again are the same request
    const send = () => apiSend('POST', '/admin/users', body, { idempotencyKey: attempt.current.key });
    guard(send, (res) => finish(res, body));
  }

  const bad = (code) => problems.includes(code);
  const good = result === 'sent';
  return (
    <section aria-labelledby="sf-h">
      <p>
        <Link href="/portal/users">{t.ud_back}</Link>
      </p>
      <h1 id="sf-h">{t.sf_title}</h1>
      {rolesToGive.length === 0 ? (
        <p role="alert" className="form-error">
          {t.users_denied}
        </p>
      ) : (
        <form method="post" className="panel" onSubmit={submit} noValidate aria-labelledby="sf-h">
          <p>{t.sf_help}</p>
          <label htmlFor="sf-name">{t.sf_name}</label>
          <input
            id="sf-name"
            type="text"
            value={form.fullName}
            onChange={setField('fullName')}
            maxLength={120}
            autoComplete="off"
            aria-invalid={bad('NAME_LENGTH')}
          />
          <label htmlFor="sf-email">{t.sf_email}</label>
          <input
            id="sf-email"
            type="email"
            value={form.email}
            onChange={setField('email')}
            maxLength={254}
            autoComplete="off"
            spellCheck="false"
            aria-invalid={bad('EMAIL_NOT_VALID')}
            aria-describedby="sf-email-h"
          />
          <p id="sf-email-h" className="hint">
            {t.sf_emailHelp}
          </p>
          <label htmlFor="sf-email-again">{t.sf_emailAgain}</label>
          <input
            id="sf-email-again"
            type="email"
            value={form.emailAgain}
            onChange={setField('emailAgain')}
            maxLength={254}
            autoComplete="off"
            spellCheck="false"
            aria-invalid={bad('EMAIL_MISMATCH')}
          />
          <label htmlFor="sf-mobile">{t.sf_mobile}</label>
          <input
            id="sf-mobile"
            type="text"
            inputMode="tel"
            value={form.mobile}
            onChange={setField('mobile')}
            maxLength={13}
            autoComplete="off"
            aria-invalid={bad('NOT_AN_INDIAN_MOBILE')}
            aria-describedby="sf-mobile-h"
          />
          <p id="sf-mobile-h" className="hint">
            {t.sf_mobileHelp}
          </p>
          <label htmlFor="sf-role">{t.sf_role}</label>
          <select
            id="sf-role"
            value={form.role}
            onChange={setField('role')}
            aria-invalid={bad('ROLE_NOT_VALID')}
            aria-describedby="sf-role-h"
          >
            <option value="">{t.sf_roleChoose}</option>
            {rolesToGive.map((r) => (
              <option key={r} value={r}>
                {t[`role_${r}`]}
              </option>
            ))}
          </select>
          <p id="sf-role-h" className="hint">
            {t.sf_roleNote}
          </p>
          <label htmlFor="sf-reports">{t.sf_reportsTo}</label>
          <select
            id="sf-reports"
            value={form.reportsToUserId}
            onChange={setField('reportsToUserId')}
            disabled={managers.length === 0 && !form.reportsToUserId}
          >
            <option value="">{t.sf_noOne}</option>
            {managers.map((m) => (
              <option key={m.id} value={m.id}>
                {m.fullName} ({t[`role_${m.managementRole}`]})
              </option>
            ))}
          </select>
          <div className="actions">
            <button type="submit" disabled={busy} aria-disabled={busy}>
              {busy ? t.sf_sending : t.sf_send}
            </button>
            <Link href="/portal/users" className="button--link">
              {t.sf_cancel}
            </Link>
          </div>
        </form>
      )}
      {stepUp}
      <div
        ref={note}
        tabIndex={-1}
        role={good || (!result && problems.length === 0) ? 'status' : 'alert'}
        className={good || (!result && problems.length === 0) ? 'table-note' : 'form-error'}
      >
        {good && <p>{t.sf_msg_sent.replace('{email}', sent?.email ?? '').replace('{when}', sent?.when ?? '')}</p>}
        {result && !good && <p>{t[`sf_msg_${result}`]}</p>}
        {problems.length > 0 && (
          <ul className="reasons">
            {problems.map((m) => (
              <li key={m}>{FIELD[m] ? <a href={`#${FIELD[m]}`}>{t[`ud_problem_${m}`] ?? m}</a> : (t[`ud_problem_${m}`] ?? m)}</li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
