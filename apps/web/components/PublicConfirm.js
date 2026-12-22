'use client';
// Confirm an e-mail address from the link (D-0232). The person presses a button: opening the link alone uses nothing up, so a mail
// scanner that opens links cannot spend it. The token is read from after "#", which no server or log ever receives.
import { useRef, useState } from 'react';
import { useLinkToken } from '../lib/use-link-token.js';
import { messages } from '../lib/i18n.js';
import { publicFailure, readPublicToken } from '../lib/public-rules.js';
import { call } from './public-fetch.js';

export default function PublicConfirm({ lang, path, doneText }) {
  const t = messages[lang];
  const [step, setStep] = useState('checking'); // checking | ready | nolink | done
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const token = useRef('');
  useLinkToken(readPublicToken, {
    onToken(found) {
      token.current = found;
      setError('');
      setStep('ready');
    },
    onNone() {
      setStep((s) => (s === 'checking' ? 'nolink' : s));
    },
  });
  async function confirm() {
    setBusy(true);
    setError('');
    const res = await call(path, { body: { token: token.current } });
    setBusy(false);
    if (res.ok) {
      token.current = '';
      setStep('done');
    } else setError(t[`pub_err_${publicFailure(res.status, res.code)}`]);
  }
  if (step === 'checking') return <p role="status">{t.pub_checking}</p>;
  if (step === 'nolink') return <p>{t.pub_noLink}</p>;
  if (step === 'done') return <p role="status">{doneText}</p>;
  return (
    <section>
      <h2 className="form-title">{t.pub_verifyTitle}</h2>
      <div role="alert" className={error ? 'form-error' : undefined}>
        {error ? <p>{error}</p> : null}
      </div>
      <button type="button" onClick={confirm} disabled={busy}>
        {busy ? t.pub_sending : t.pub_verify}
      </button>
    </section>
  );
}
