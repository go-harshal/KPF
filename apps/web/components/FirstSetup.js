'use client';
// First-time set-up of the Super Admin: the one-time claim, then the authenticator, then the ten recovery codes.
// Nothing typed here is kept: the setup token and passwords live only in the form fields, the setup key and the recovery codes live only
// in this component's state and are dropped when the person leaves. The session token stays in the BFF's HttpOnly cookie.
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { apiSend } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import { checkClaim, claimBody, groupSecret, recoveryText, setupFailure } from '../lib/setup-rules.js';

const CLAIM_FIELD = {
  EMAIL: 'fs-email',
  TOKEN: 'fs-token',
  PASSWORD_SHORT: 'fs-password',
  PASSWORD_LONG: 'fs-password',
  PASSWORD_MATCH: 'fs-confirm',
  DEVICE: 'fs-device',
};

async function postClaim(body) {
  const csrf = /(?:^|;\s*)__Host-kpf_csrf=([^;]*)/.exec(document.cookie)?.[1];
  try {
    const res = await fetch('/bff/auth/claim', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(csrf ? { 'x-csrf-token': decodeURIComponent(csrf) } : {}) },
      body: JSON.stringify(body),
      credentials: 'same-origin',
    });
    const data = await res.json().catch(() => null);
    return { ok: res.status === 201, status: res.status, code: data?.code ?? null };
  } catch {
    return { ok: false, status: 0, code: 'NETWORK' };
  }
}

export default function FirstSetup({ lang, start = 'claim' }) {
  const t = messages[lang];
  const router = useRouter();
  const [step, setStep] = useState(start); // claim | enrol | confirm | codes
  const [problems, setProblems] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [challengeId, setChallengeId] = useState('');
  const [provision, setProvision] = useState(null);
  const [codes, setCodes] = useState([]);
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const headingRef = useRef(null);
  const errorRef = useRef(null);

  // Each step has its own heading; focus goes there when the step changes, and to the message when one appears.
  useEffect(() => {
    headingRef.current?.focus();
  }, [step]);
  useEffect(() => {
    if (error || problems.length) errorRef.current?.focus();
  }, [error, problems]);

  const say = (res) => setError(setupFailure(res.status, res.code));

  async function submitClaim(e) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const v = {
      email: f.get('email'),
      token: f.get('token'),
      password: f.get('password'),
      confirm: f.get('confirm'),
      device: f.get('device'),
    };
    const found = checkClaim(v);
    setError('');
    setProblems(found);
    if (found.length) return;
    setBusy(true);
    const res = await postClaim(claimBody(v));
    setBusy(false);
    if (res.ok) setStep('enrol');
    else say(res);
  }

  async function startEnrol() {
    setBusy(true);
    setError('');
    const res = await apiSend('POST', '/auth/admin/mfa/enrol', { factor: 'TOTP' });
    setBusy(false);
    if (!res.ok) return say(res);
    setChallengeId(res.data.challengeId);
    setProvision(res.data.provisioning);
    setStep('confirm');
  }

  async function submitConfirm(e) {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget).get('code')).trim();
    setBusy(true);
    setError('');
    const res = await apiSend('POST', '/auth/admin/mfa/confirm', { challengeId, code });
    setBusy(false);
    if (!res.ok) return say(res);
    setProvision(null); // the setup key is not needed again and is not kept
    setCodes(res.data.recoveryCodes);
    setStep('codes');
  }

  function download() {
    const url = URL.createObjectURL(new Blob([recoveryText(codes, t.fs_codesFileTitle)], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'kpf-recovery-codes.txt';
    a.click();
    URL.revokeObjectURL(url);
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(codes.join('\n'));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  const errorBox = (
    <div ref={errorRef} tabIndex={-1} role="alert" className={error || problems.length ? 'form-error' : undefined}>
      {error ? (
        <p>
          {t[`fs_err_${error}`]} {(error === 'signedOut' || error === 'signInAgain') && <Link href="/login">{t.ac_signIn}</Link>}
        </p>
      ) : null}
      {problems.length ? (
        <ul className="reasons">
          {problems.map((p) => (
            <li key={p}>
              <a href={`#${CLAIM_FIELD[p]}`}>{t[`fs_chk_${p}`]}</a>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
  const heading = (key) => (
    <h2 className="form-title" tabIndex={-1} ref={headingRef}>
      {t[key]}
    </h2>
  );
  const steps = (
    <p className="hint" aria-live="polite">
      {t.fs_progress.replace('{n}', { claim: 1, enrol: 2, confirm: 2, codes: 3 }[step]).replace('{total}', '3')}
    </p>
  );

  if (step === 'claim')
    return (
      <form method="post" onSubmit={submitClaim} noValidate>
        {heading('fs_claimTitle')}
        {steps}
        <p>{t.fs_claimHelp}</p>
        {errorBox}
        <label htmlFor="fs-email">{t.fs_email}</label>
        <input id="fs-email" name="email" type="email" autoComplete="username" maxLength={254} aria-invalid={problems.includes('EMAIL')} />
        <label htmlFor="fs-token">{t.fs_token}</label>
        <input
          id="fs-token"
          name="token"
          type="password"
          autoComplete="off"
          spellCheck="false"
          maxLength={512}
          aria-invalid={problems.includes('TOKEN')}
          aria-describedby="fs-token-h"
        />
        <p id="fs-token-h" className="hint">
          {t.fs_tokenHelp}
        </p>
        <label htmlFor="fs-password">{t.fs_password}</label>
        <input
          id="fs-password"
          name="password"
          type="password"
          autoComplete="new-password"
          maxLength={257}
          aria-invalid={problems.includes('PASSWORD_SHORT') || problems.includes('PASSWORD_LONG')}
          aria-describedby="fs-pw-h"
        />
        <p id="fs-pw-h" className="hint">
          {t.fs_passwordHelp}
        </p>
        <label htmlFor="fs-confirm">{t.fs_confirm}</label>
        <input
          id="fs-confirm"
          name="confirm"
          type="password"
          autoComplete="new-password"
          maxLength={257}
          aria-invalid={problems.includes('PASSWORD_MATCH')}
        />
        <label htmlFor="fs-device">{t.fs_device}</label>
        <input id="fs-device" name="device" defaultValue="" maxLength={100} autoComplete="off" aria-invalid={problems.includes('DEVICE')} />
        <button type="submit" disabled={busy} aria-disabled={busy}>
          {busy ? t.fs_claiming : t.fs_claim}
        </button>
      </form>
    );

  if (step === 'enrol')
    return (
      <div>
        {heading('fs_enrolTitle')}
        {steps}
        <p>{t.fs_enrolHelp}</p>
        {errorBox}
        <button type="button" onClick={startEnrol} disabled={busy} aria-disabled={busy}>
          {busy ? t.fs_starting : t.fs_start}
        </button>
      </div>
    );

  if (step === 'confirm')
    return (
      <form method="post" onSubmit={submitConfirm}>
        {heading('fs_confirmTitle')}
        {steps}
        <p>{t.fs_confirmHelp}</p>
        <p>{t.fs_keyLabel}</p>
        <p>
          <code className="setup-key" data-testid="setup-key">
            {groupSecret(provision?.secret)}
          </code>
        </p>
        <details>
          <summary>{t.fs_uriSummary}</summary>
          <p className="hint">{t.fs_uriHelp}</p>
          <p>
            <code className="setup-key setup-key--uri">{provision?.otpauthUri}</code>
          </p>
        </details>
        <p className="hint">{t.fs_keyOnce}</p>
        {errorBox}
        <label htmlFor="fs-code">{t.mfaCode}</label>
        <input id="fs-code" name="code" inputMode="numeric" autoComplete="one-time-code" required maxLength={12} />
        <button type="submit" disabled={busy} aria-disabled={busy}>
          {busy ? t.verifying : t.fs_confirmBtn}
        </button>
      </form>
    );

  return (
    <div>
      {heading('fs_codesTitle')}
      {steps}
      <p>{t.fs_codesHelp}</p>
      <ol className="recovery-codes" aria-label={t.fs_codesTitle}>
        {codes.map((c) => (
          <li key={c}>
            <code>{c}</code>
          </li>
        ))}
      </ol>
      <p>
        <button type="button" onClick={download}>
          {t.fs_download}
        </button>
        <button type="button" className="button--quiet" onClick={copy}>
          {t.fs_copy}
        </button>
      </p>
      <p role="status" className="hint">
        {copied ? t.fs_copied : ''}
      </p>
      <label className="check">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} /> {t.fs_saved}
      </label>
      <button
        type="button"
        disabled={!saved}
        aria-disabled={!saved}
        onClick={() => {
          setCodes([]);
          router.replace('/portal');
          router.refresh();
        }}
      >
        {t.fs_finish}
      </button>
    </div>
  );
}
