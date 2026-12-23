'use client';
// Asks the signed-in person for a fresh authenticator (or recovery) code before a sensitive action goes through (step-up).
// The screen shows this when an action is refused with STEP_UP_REQUIRED, and repeats that action once `onDone` is called.
// The code is sent only to the portal's own relay, is never kept in state after sending and is never logged.
import { useEffect, useRef, useState } from 'react';
import { reauthenticate } from '../lib/api-client.js';
import { cleanCode, codeProblem, stepUpFailure } from '../lib/stepup-rules.js';
import { messages } from '../lib/i18n.js';

export default function StepUpPanel({ lang, onDone, onCancel }) {
  const t = messages[lang];
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const heading = useRef(null);
  const input = useRef(null);

  useEffect(() => {
    heading.current?.focus();
  }, []);

  async function submit(e) {
    e.preventDefault();
    const raw = input.current?.value ?? '';
    const bad = codeProblem(raw);
    if (bad) {
      setProblem(t[`su_p_${bad}`]);
      input.current?.focus();
      return;
    }
    setBusy(true);
    setProblem('');
    const res = await reauthenticate(cleanCode(raw));
    if (input.current) input.current.value = '';
    setBusy(false);
    if (res.ok) {
      onDone();
      return;
    }
    setProblem(t[`su_f_${stepUpFailure(res)}`]);
    input.current?.focus();
  }

  return (
    <form method="post" className="panel" onSubmit={submit} noValidate>
      <h2 ref={heading} tabIndex={-1}>
        {t.su_title}
      </h2>
      <p id="su-help">{t.su_help}</p>
      <label>
        {t.su_code}
        <input
          ref={input}
          type="text"
          inputMode="text"
          autoComplete="one-time-code"
          maxLength={24}
          aria-describedby="su-help"
          aria-invalid={problem ? 'true' : undefined}
        />
      </label>
      <div role="alert">{problem && <p className="form-error">{problem}</p>}</div>
      <div className="actions">
        <button type="submit" disabled={busy} aria-disabled={busy}>
          {busy ? t.su_checking : t.su_confirm}
        </button>
        <button type="button" onClick={onCancel}>
          {t.su_cancel}
        </button>
      </div>
    </form>
  );
}
