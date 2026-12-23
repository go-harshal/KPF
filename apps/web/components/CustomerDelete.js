'use client';
// Permanent deletion of a closed customer account (D-0266; PRD 7.6). The API refuses an account with records that may have to be kept.
import { useState } from 'react';
import { apiSend } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import useStepUp from './use-step-up.js';

export default function CustomerDelete({ lang, id, onDeleted }) {
  const t = messages[lang];
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [sure, setSure] = useState(false);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const { guard, panel: stepUp } = useStepUp(lang);

  function submit(e) {
    e.preventDefault();
    const text = reason.trim();
    if (text.length < 5 || text.length > 500) return setProblem('custdel_reasonLength');
    if (!sure) return setProblem('custdel_notConfirmed');
    setProblem('');
    setBusy(true);
    guard(
      () => apiSend('POST', `/admin/customers/${encodeURIComponent(id)}/delete`, { reason: text, confirmed: true }),
      (res) => {
        setBusy(false);
        if (res.ok) return onDeleted();
        if (res.status === 409) {
          const known = { CUSTOMER_HAS_RECORDS: 'custdel_hasRecords', LEGAL_HOLD: 'custdel_legalHold' };
          setProblem(known[res.code] ?? 'custdel_notNow');
        } else if (res.status === 403) setProblem(res.code === 'STEP_UP_CANCELLED' ? 'custdel_cancelled' : 'custdel_denied');
        else setProblem('custdel_failed');
      },
    );
  }

  return (
    <>
      {!open && (
        <div className="actions">
          <button type="button" className="button--secondary" onClick={() => setOpen(true)}>
            {t.custdel_open}
          </button>
        </div>
      )}
      {open && (
        <form method="post" className="panel" onSubmit={submit} noValidate aria-labelledby="custdel-h">
          <h2 id="custdel-h">{t.custdel_title}</h2>
          <p>{t.custdel_help}</p>
          <label>
            {t.custd_reason}
            <textarea
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setProblem('');
              }}
              rows={3}
              maxLength={500}
            />
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={sure}
              onChange={(e) => {
                setSure(e.target.checked);
                setProblem('');
              }}
            />
            {t.custdel_sure}
          </label>
          {problem && (
            <p role="alert" className="form-error">
              {t[problem]}
            </p>
          )}
          <div className="actions">
            <button type="submit" disabled={busy} aria-disabled={busy}>
              {busy ? t.users_loading : t.custdel_go}
            </button>
            <button type="button" className="button--secondary" onClick={() => setOpen(false)} disabled={busy}>
              {t.od_cancel}
            </button>
          </div>
        </form>
      )}
      {stepUp}
    </>
  );
}
