'use client';
// The page a new staff member reaches from the e-mailed link (D-0188). The one-time token is in the part of the address after "#", which a
// browser never sends to any server, so it is in no access log and no Referer. It is read once, taken out of the address bar and the
// browser history, held only in this component, and sent once to the portal's own relay. The page never makes, shows or keeps a password.
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { messages } from '../lib/i18n.js';
import { activationBody, activationFailure, checkActivation, readActivationToken } from '../lib/activation-rules.js';

const FIELD = { EMAIL: 'ac-email', PASSWORD_SHORT: 'ac-password', PASSWORD_LONG: 'ac-password', PASSWORD_MATCH: 'ac-confirm' };

async function postActivation(body) {
  try {
    const res = await fetch('/bff/auth/activate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => null);
    return { ok: res.status === 200, status: res.status, code: data?.code ?? null, data: data?.data ?? null };
  } catch {
    return { ok: false, status: 0, code: 'NETWORK', data: null };
  }
}

export default function StaffActivate({ lang }) {
  const t = messages[lang];
  const [step, setStep] = useState('checking'); // checking | form | nolink | done
  const [problems, setProblems] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [needsAuthenticator, setNeedsAuthenticator] = useState(false);
  const token = useRef('');
  const headingRef = useRef(null);
  const errorRef = useRef(null);

  useEffect(() => {
    // Take the token out of the address bar and the history entry, usable or not, and keep only one that looks like a token.
    // A link pasted into a tab already showing this page changes only the "#" part, so the page is not reloaded: listen for that too.
    // Any other "#" (the links in the list of problems point at the fields) is left alone and does not touch the form.
    function take() {
      const found = readActivationToken(window.location.hash);
      if (/^#token=/.test(window.location.hash)) window.history.replaceState(null, '', window.location.pathname + window.location.search);
      if (found) {
        token.current = found;
        setError('');
        setProblems([]);
        setStep('form');
      } else setStep((s) => (s === 'checking' ? 'nolink' : s));
    }
    take();
    window.addEventListener('hashchange', take);
    return () => window.removeEventListener('hashchange', take);
  }, []);
  useEffect(() => {
    if (step !== 'checking') headingRef.current?.focus();
  }, [step]);
  useEffect(() => {
    if (error || problems.length) errorRef.current?.focus();
  }, [error, problems]);

  async function submit(e) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = { email: f.get('email'), password: f.get('password'), confirm: f.get('confirm') };
    const found = checkActivation(v);
    setError('');
    setProblems(found);
    if (found.length) return;
    setBusy(true);
    const res = await postActivation(activationBody({ ...v, token: token.current }));
    setBusy(false);
    if (res.ok) {
      token.current = ''; // used up; nothing to keep
      setNeedsAuthenticator(res.data?.mfaSetupRequired === true);
      setStep('done');
    } else setError(t[`ac_err_${activationFailure(res.status, res.code)}`]);
  }

  const heading = (key) => (
    <h2 className="form-title" tabIndex={-1} ref={headingRef}>
      {t[key]}
    </h2>
  );

  if (step === 'checking')
    return (
      <p role="status" className="table-note">
        {t.users_loading}
      </p>
    );

  if (step === 'nolink')
    return (
      <div>
        {heading('ac_noLinkTitle')}
        <p>{t.ac_noLink}</p>
        <p>
          <Link href="/login">{t.ac_signIn}</Link>
        </p>
      </div>
    );

  if (step === 'done')
    return (
      <div>
        {heading('ac_doneTitle')}
        <p role="status">{t.ac_done}</p>
        {needsAuthenticator && <p>{t.ac_doneMfa}</p>}
        <p>
          <Link href="/login">{t.ac_signIn}</Link>
        </p>
      </div>
    );

  return (
    <form onSubmit={submit} noValidate>
      {heading('ac_title')}
      <p>{t.ac_help}</p>
      <div ref={errorRef} tabIndex={-1} role="alert" className={error || problems.length ? 'form-error' : undefined}>
        {error ? <p>{error}</p> : null}
        {problems.length ? (
          <ul className="reasons">
            {problems.map((p) => (
              <li key={p}>
                <a href={`#${FIELD[p]}`}>{t[`ac_chk_${p}`]}</a>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <label htmlFor="ac-email">{t.ac_email}</label>
      <input
        id="ac-email"
        name="email"
        type="email"
        autoComplete="username"
        maxLength={254}
        spellCheck="false"
        aria-invalid={problems.includes('EMAIL')}
      />
      <label htmlFor="ac-password">{t.ac_password}</label>
      <input
        id="ac-password"
        name="password"
        type="password"
        autoComplete="new-password"
        maxLength={257}
        aria-invalid={problems.includes('PASSWORD_SHORT') || problems.includes('PASSWORD_LONG')}
        aria-describedby="ac-pw-h"
      />
      <p id="ac-pw-h" className="hint">
        {t.ac_passwordHelp}
      </p>
      <label htmlFor="ac-confirm">{t.ac_confirm}</label>
      <input
        id="ac-confirm"
        name="confirm"
        type="password"
        autoComplete="new-password"
        maxLength={257}
        aria-invalid={problems.includes('PASSWORD_MATCH')}
      />
      <button type="submit" disabled={busy} aria-disabled={busy}>
        {busy ? t.ac_submitting : t.ac_submit}
      </button>
    </form>
  );
}
