'use client';
// Sign-in for management users: email and password, then the two-step code when the account has one. Talks only to /bff/auth/*;
// the page never receives a token (the BFF keeps it in an HttpOnly cookie).
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { apiSend } from '../lib/api-client.js';
import { browserName } from '../lib/browser-name.js';
import { errorKey, messages } from '../lib/i18n.js';
import { languageAfterSignIn, setLanguageCookie, takePick } from '../lib/lang-choice.js';

async function post(path, body) {
  try {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => null);
    return { status: res.status, data };
  } catch {
    return { status: 503, data: null };
  }
}

export default function SignInForm({ lang }) {
  const t = messages[lang];
  const router = useRouter();
  const [step, setStep] = useState('password'); // password | code
  const [challenge, setChallenge] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const errorRef = useRef(null);
  const codeRef = useRef(null);

  // Move focus to the message when one appears, and to the code box when that step opens, so keyboard and screen-reader users land on it.
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);
  useEffect(() => {
    if (step === 'code') codeRef.current?.focus();
  }, [step]);

  const fail = (res) => {
    setError(t[errorKey(res.status, res.data?.code)]);
  };

  function done(result) {
    if (result?.resultType === 'MFA_CHALLENGE') {
      setChallenge(result.challenge.challengeId);
      setStep('code');
      return;
    }
    if (result?.session?.activationOnly) {
      // The account exists but has no authenticator yet: go on with the set-up from where it stopped.
      router.replace('/setup/authenticator');
      return;
    }
    const next = languageAfterSignIn({ picked: takePick(), current: lang, saved: result?.session?.user?.preferredLanguage });
    if (next.apply) setLanguageCookie(next.apply);
    if (next.save) apiSend('PUT', '/me/language', { language: next.save });
    router.replace('/portal');
    router.refresh();
  }

  async function submitPassword(e) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    const res = await post('/bff/auth/login', {
      email: String(form.get('email')).trim(),
      password: String(form.get('password')),
      deviceName: browserName(navigator.userAgent),
    });
    setBusy(false);
    if (res.status === 200) done(res.data?.data);
    else fail(res);
  }

  async function submitCode(e) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError('');
    const res = await post('/bff/auth/mfa', { challengeId: challenge, code: String(form.get('code')).trim() });
    setBusy(false);
    if (res.status === 200) done(res.data?.data);
    else fail(res);
  }

  const errorBox = (
    <p ref={errorRef} tabIndex={-1} role="alert" className="form-error" hidden={!error}>
      {error}
    </p>
  );

  if (step === 'code')
    return (
      <form method="post" onSubmit={submitCode} noValidate={false}>
        <h2 className="form-title">{t.mfaTitle}</h2>
        <p id="mfa-help">{t.mfaHelp}</p>
        {errorBox}
        <label htmlFor="code">{t.mfaCode}</label>
        <input
          id="code"
          name="code"
          inputMode="text"
          autoComplete="one-time-code"
          required
          maxLength={12}
          aria-describedby="mfa-help"
          ref={codeRef}
        />
        <button type="submit" disabled={busy} aria-disabled={busy}>
          {busy ? t.verifying : t.verify}
        </button>
        <button
          type="button"
          className="button--quiet"
          onClick={() => {
            setStep('password');
            setChallenge(null);
            setError('');
          }}
        >
          {t.back}
        </button>
      </form>
    );

  return (
    <form method="post" onSubmit={submitPassword}>
      {errorBox}
      <label htmlFor="email">{t.email}</label>
      <input id="email" name="email" type="email" autoComplete="username" required maxLength={254} />
      <label htmlFor="password">{t.password}</label>
      <input id="password" name="password" type="password" autoComplete="current-password" required maxLength={256} />
      <button type="submit" disabled={busy} aria-disabled={busy}>
        {busy ? t.signingIn : t.signIn}
      </button>
      <p>
        <Link href="/forgot-password">{t.fp_link}</Link>
      </p>
    </form>
  );
}
