'use client';
// A customer finishes the sign-up a staff member started for them (D-0232): open the link, check the details, confirm the e-mail address,
// choose a password, accept the Terms and the Privacy Notice, send it for approval. The session is an HttpOnly cookie the page cannot read.
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { newKey } from '../lib/api-client.js';
import { useLinkToken } from '../lib/use-link-token.js';
import { messages } from '../lib/i18n.js';
import { EDITABLE, checkNewPassword, draftPatch, publicFailure, readPublicToken, submitBody } from '../lib/public-rules.js';
import { call } from './public-fetch.js';

export default function Handoff({ lang, termsVersion, privacyVersion }) {
  const t = messages[lang];
  const [step, setStep] = useState('checking'); // checking | start | form | closed | done
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const token = useRef('');

  const fail = useCallback(
    (res) => {
      const key = publicFailure(res.status, res.code);
      if (key === 'ended' || (key === 'dead' && !token.current)) setStep('closed');
      setError(t[`pub_err_${key}`]);
    },
    [t],
  );
  const read = useCallback(async () => {
    const res = await call('/bff/handoff/draft', { method: 'GET' });
    if (res.ok) {
      setDraft(res.data);
      setStep('form');
    }
    return res.ok;
  }, []);

  useLinkToken(readPublicToken, {
    onToken(found) {
      token.current = found;
      setError('');
      setStep('start');
    },
    onNone() {
      // Reopened without the link part (for example after a reload): carry on with the session if there still is one.
      if (!token.current) read().then((ok) => ok || setStep('closed'));
    },
  });
  // Coming back from the e-mail tab: read again so "confirmed" shows.
  useEffect(() => {
    if (step !== 'form') return undefined;
    window.addEventListener('focus', read);
    return () => window.removeEventListener('focus', read);
  }, [step, read]);

  async function start() {
    setBusy(true);
    setError('');
    const res = await call('/bff/handoff/redeem', { body: { token: token.current } });
    setBusy(false);
    token.current = '';
    if (!res.ok) return fail(res);
    setDraft(res.data.draft);
    setStep('form');
  }

  async function save(e) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const patch = draftPatch(draft, Object.fromEntries(EDITABLE.map((n) => [n, f.get(n)])));
    setError('');
    setNote('');
    if (!patch) return setNote(t.pub_nothingChanged);
    setBusy(true);
    const res = await call('/bff/handoff/draft', { method: 'PATCH', body: patch });
    setBusy(false);
    if (!res.ok) {
      fail(res);
      if (res.status === 412) await read();
      return undefined;
    }
    setDraft(res.data);
    setNote(t.pub_saved);
    return undefined;
  }

  async function submit(e) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = { password: f.get('password'), confirm: f.get('confirm') };
    setError('');
    const [problem] = checkNewPassword(v);
    if (problem) return setError(t[`pub_chk_${problem}`]);
    if (!f.get('accept')) return setError(t.pub_chk_ACCEPT);
    setBusy(true);
    const res = await call('/bff/handoff/submit', {
      idempotencyKey: newKey(),
      body: submitBody({ password: v.password, termsVersion, privacyVersion, language: lang, version: draft.version }),
    });
    setBusy(false);
    if (res.ok) return setStep('done');
    fail(res);
    if (res.status === 412 || res.code === 'EMAIL_NOT_VERIFIED') await read();
    return undefined;
  }

  const alert = (
    <div role="alert" className={error ? 'form-error' : undefined}>
      {error ? <p>{error}</p> : null}
    </div>
  );
  if (step === 'checking') return <p role="status">{t.pub_checking}</p>;
  if (step === 'done') return <p role="status">{t.pub_handoffDone}</p>;
  if (step === 'closed')
    return (
      <section>
        {alert}
        <p>{t.pub_handoffClosed}</p>
      </section>
    );
  if (step === 'start')
    return (
      <section>
        <h2 className="form-title">{t.pub_handoffTitle}</h2>
        <p>{t.pub_handoffIntro}</p>
        {alert}
        <button type="button" onClick={start} disabled={busy}>
          {busy ? t.pub_sending : t.pub_handoffStart}
        </button>
      </section>
    );
  return (
    <section>
      <h2 className="form-title">{t.pub_handoffTitle}</h2>
      {alert}
      <form method="post" onSubmit={save} noValidate key={draft.version}>
        <h3>{t.pub_yourDetails}</h3>
        {EDITABLE.map((name) => (
          <p key={name}>
            <label htmlFor={`ho-${name}`}>{t[`pub_f_${name}`]}</label>
            <input id={`ho-${name}`} name={name} type={name === 'email' ? 'email' : 'text'} defaultValue={draft[name] ?? ''} />
          </p>
        ))}
        <p>
          {t.pub_address}:{' '}
          {[draft.address?.addressLine1, draft.address?.addressLine2, draft.address?.villageCity].filter(Boolean).join(', ')}
        </p>
        <p className="hint">{t.pub_addressHelp}</p>
        <p role="status">{note}</p>
        <button type="submit" disabled={busy}>
          {t.pub_saveDetails}
        </button>
      </form>
      <p role="status">{draft.emailVerified ? t.pub_emailConfirmed : t.pub_emailWaiting}</p>
      {!draft.emailVerified ? (
        <button type="button" onClick={read}>
          {t.pub_checkAgain}
        </button>
      ) : null}
      {termsVersion && privacyVersion ? (
        <form method="post" onSubmit={submit} noValidate>
          <h3>{t.pub_finish}</h3>
          <label htmlFor="ho-password">{t.pub_newPassword}</label>
          <input id="ho-password" name="password" type="password" autoComplete="new-password" maxLength={257} />
          <p className="hint">{t.pub_passwordHelp}</p>
          <label htmlFor="ho-confirm">{t.pub_confirmPassword}</label>
          <input id="ho-confirm" name="confirm" type="password" autoComplete="new-password" maxLength={257} />
          <p>
            <label>
              <input type="checkbox" name="accept" /> {t.pub_accept}
            </label>
          </p>
          <p>
            <Link href="/legal/terms" target="_blank">
              {t.pub_terms}
            </Link>
            {' · '}
            <Link href="/legal/privacy" target="_blank">
              {t.pub_privacy}
            </Link>
          </p>
          <button type="submit" disabled={busy || !draft.emailVerified}>
            {busy ? t.pub_sending : t.pub_submit}
          </button>
        </form>
      ) : (
        <p>{t.pub_noTerms}</p>
      )}
    </section>
  );
}
