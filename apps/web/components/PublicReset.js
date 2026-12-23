'use client';
// A customer chooses a new password with the e-mailed link (D-0232). A refused password does not use the link up.
import { useRef, useState } from 'react';
import { useLinkToken } from '../lib/use-link-token.js';
import { messages } from '../lib/i18n.js';
import { checkNewPassword, customerResetBody, publicFailure, readPublicToken } from '../lib/public-rules.js';
import { call } from './public-fetch.js';

export default function PublicReset({ lang }) {
  const t = messages[lang];
  const [step, setStep] = useState('checking'); // checking | form | nolink | done
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const token = useRef('');
  useLinkToken(readPublicToken, {
    onToken(found) {
      token.current = found;
      setError('');
      setStep('form');
    },
    onNone() {
      setStep((s) => (s === 'checking' ? 'nolink' : s));
    },
  });
  async function submit(e) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = { password: f.get('password'), confirm: f.get('confirm') };
    const [problem] = checkNewPassword(v);
    if (problem) return setError(t[`pub_chk_${problem}`]);
    setBusy(true);
    setError('');
    const res = await call('/bff/auth/customer-reset', { body: customerResetBody({ token: token.current, password: v.password }) });
    setBusy(false);
    if (res.ok) {
      token.current = '';
      setStep('done');
    } else setError(t[`pub_err_${publicFailure(res.status, res.code)}`]);
  }
  if (step === 'checking') return <p role="status">{t.pub_checking}</p>;
  if (step === 'nolink') return <p>{t.pub_noLink}</p>;
  if (step === 'done') return <p role="status">{t.pub_resetDone}</p>;
  return (
    <form method="post" onSubmit={submit} noValidate>
      <h2 className="form-title">{t.pub_resetTitle}</h2>
      <div role="alert" className={error ? 'form-error' : undefined}>
        {error ? <p>{error}</p> : null}
      </div>
      <label htmlFor="pr-password">{t.pub_newPassword}</label>
      <input id="pr-password" name="password" type="password" autoComplete="new-password" maxLength={257} aria-describedby="pr-help" />
      <p id="pr-help" className="hint">
        {t.pub_passwordHelp}
      </p>
      <label htmlFor="pr-confirm">{t.pub_confirmPassword}</label>
      <input id="pr-confirm" name="confirm" type="password" autoComplete="new-password" maxLength={257} />
      <button type="submit" disabled={busy}>
        {busy ? t.pub_sending : t.pub_resetSubmit}
      </button>
    </form>
  );
}
