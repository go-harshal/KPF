'use client';
// The page a staff member reaches from the e-mailed password reset link (D-0189). Like the activation page, the one-time token is in the part
// of the address after "#", which a browser never sends to any server. It is read once, taken out of the address bar and the history, held
// only in this component and sent once to the portal's own relay. The page never shows or keeps a password, and a refused password does
// not use the link up, so the person can try again.
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useLinkToken } from '../lib/use-link-token.js';
import { messages } from '../lib/i18n.js';
import { checkReset, readResetToken, resetBody, resetFailure } from '../lib/recovery-rules.js';

const FIELD = { PASSWORD_SHORT: 'rp-password', PASSWORD_LONG: 'rp-password', PASSWORD_MATCH: 'rp-confirm' };

async function postReset(body) {
  try {
    const res = await fetch('/bff/auth/reset', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => null);
    return { ok: res.status === 200, status: res.status, code: data?.code ?? null };
  } catch {
    return { ok: false, status: 0, code: 'NETWORK' };
  }
}

export default function StaffReset({ lang }) {
  const t = messages[lang];
  const [step, setStep] = useState('checking'); // checking | form | nolink | dead | done
  const [problems, setProblems] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const token = useRef('');
  const headingRef = useRef(null);
  const errorRef = useRef(null);

  // The shared reader takes the token out of the address bar and the history (see lib/use-link-token.js); a link seen later replaces the form.
  useLinkToken(readResetToken, {
    onToken(found) {
      token.current = found;
      setError('');
      setProblems([]);
      setStep('form');
    },
    onNone() {
      setStep((s) => (s === 'checking' ? 'nolink' : s));
    },
  });
  useEffect(() => {
    if (step !== 'checking') headingRef.current?.focus();
  }, [step]);
  useEffect(() => {
    if (error || problems.length) errorRef.current?.focus();
  }, [error, problems]);

  async function submit(e) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = { password: f.get('password'), confirm: f.get('confirm') };
    const found = checkReset(v);
    setError('');
    setProblems(found);
    if (found.length) return;
    setBusy(true);
    const res = await postReset(resetBody({ token: token.current, password: v.password }));
    setBusy(false);
    if (res.ok) {
      token.current = ''; // used up; nothing to keep
      setStep('done');
      return;
    }
    const kind = resetFailure(res.status, res.code);
    if (kind === 'dead') {
      token.current = '';
      setStep('dead');
    } else setError(t[`rp_err_${kind}`]);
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

  if (step === 'nolink' || step === 'dead')
    return (
      <div>
        {heading(step === 'nolink' ? 'rp_noLinkTitle' : 'rp_deadTitle')}
        <p>{step === 'nolink' ? t.rp_noLink : t.rp_dead}</p>
        <p>
          <Link href="/forgot-password">{t.rp_ask}</Link>
        </p>
        <p>
          <Link href="/login">{t.rp_signIn}</Link>
        </p>
      </div>
    );

  if (step === 'done')
    return (
      <div>
        {heading('rp_doneTitle')}
        <p role="status">{t.rp_done}</p>
        <p>
          <Link href="/login">{t.rp_signIn}</Link>
        </p>
      </div>
    );

  return (
    <form method="post" onSubmit={submit} noValidate>
      {heading('rp_title')}
      <p>{t.rp_help}</p>
      <div ref={errorRef} tabIndex={-1} role="alert" className={error || problems.length ? 'form-error' : undefined}>
        {error ? <p>{error}</p> : null}
        {problems.length ? (
          <ul className="reasons">
            {problems.map((p) => (
              <li key={p}>
                <a href={`#${FIELD[p]}`}>{t[`rp_chk_${p}`]}</a>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <label htmlFor="rp-password">{t.rp_password}</label>
      <input
        id="rp-password"
        name="password"
        type="password"
        autoComplete="new-password"
        maxLength={257}
        aria-invalid={problems.includes('PASSWORD_SHORT') || problems.includes('PASSWORD_LONG')}
        aria-describedby="rp-pw-h"
      />
      <p id="rp-pw-h" className="hint">
        {t.rp_passwordHelp}
      </p>
      <label htmlFor="rp-confirm">{t.rp_confirm}</label>
      <input
        id="rp-confirm"
        name="confirm"
        type="password"
        autoComplete="new-password"
        maxLength={257}
        aria-invalid={problems.includes('PASSWORD_MATCH')}
      />
      <button type="submit" disabled={busy} aria-disabled={busy}>
        {busy ? t.rp_submitting : t.rp_submit}
      </button>
    </form>
  );
}
