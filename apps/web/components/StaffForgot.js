'use client';
// "Forgot your password?" for management users (D-0189). Public: no session is needed. The API answers the same whether or not a staff
// account uses the address, so this page says only that a message was sent IF one does. It never says which, and it never shows what the
// server said beyond success or failure.
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { messages } from '../lib/i18n.js';
import { checkForgot, forgotBody, forgotFailure, waitFrom } from '../lib/recovery-rules.js';

async function postForgot(body) {
  try {
    const res = await fetch('/bff/auth/forgot', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'same-origin',
    });
    await res.json().catch(() => null);
    return { ok: res.status === 200, status: res.status, retryAfter: res.headers.get('retry-after') };
  } catch {
    return { ok: false, status: 0, retryAfter: null };
  }
}

export default function StaffForgot({ lang }) {
  const t = messages[lang];
  const [step, setStep] = useState('form'); // form | done
  const [problems, setProblems] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const headingRef = useRef(null);
  const errorRef = useRef(null);

  useEffect(() => {
    if (step === 'done') headingRef.current?.focus();
  }, [step]);
  useEffect(() => {
    if (error || problems.length) errorRef.current?.focus();
  }, [error, problems]);

  async function submit(e) {
    e.preventDefault();
    const v = { email: new FormData(e.currentTarget).get('email') };
    const found = checkForgot(v);
    setError('');
    setProblems(found);
    if (found.length) return;
    setBusy(true);
    const res = await postForgot(forgotBody(v));
    setBusy(false);
    if (res.ok) {
      setStep('done');
      return;
    }
    const kind = forgotFailure(res.status);
    const wait = kind === 'slow' ? waitFrom(res.retryAfter) : null;
    setError(wait ? t[`fp_err_wait_${wait.unit}`].replace('{n}', String(wait.n)) : t[`fp_err_${kind}`]);
  }

  if (step === 'done')
    return (
      <div>
        <h2 className="form-title" tabIndex={-1} ref={headingRef}>
          {t.fp_doneTitle}
        </h2>
        <p role="status">{t.fp_done}</p>
        <p>{t.fp_doneNote}</p>
        <p>
          <button type="button" className="button--quiet button--alone" onClick={() => setStep('form')}>
            {t.fp_another}
          </button>
        </p>
        <p>
          <Link href="/login">{t.fp_back}</Link>
        </p>
      </div>
    );

  return (
    <form method="post" onSubmit={submit} noValidate>
      <h2 className="form-title">{t.fp_title}</h2>
      <p>{t.fp_help}</p>
      <div ref={errorRef} tabIndex={-1} role="alert" className={error || problems.length ? 'form-error' : undefined}>
        {error ? <p>{error}</p> : null}
        {problems.length ? (
          <ul className="reasons">
            {problems.map((p) => (
              <li key={p}>
                <a href="#fp-email">{t[`fp_chk_${p}`]}</a>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <label htmlFor="fp-email">{t.fp_email}</label>
      <input
        id="fp-email"
        name="email"
        type="email"
        autoComplete="username"
        maxLength={254}
        spellCheck="false"
        aria-invalid={problems.includes('EMAIL')}
      />
      <button type="submit" disabled={busy} aria-disabled={busy}>
        {busy ? t.fp_submitting : t.fp_submit}
      </button>
      <p>
        <Link href="/login">{t.fp_back}</Link>
      </p>
    </form>
  );
}
