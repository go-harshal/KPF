'use client';
// Permanent deletion of a closed customer account (D-0266; PRD 7.6). Where records may have to be kept, the API refuses and the screen
// then offers to close the account and keep them (D-0355).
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
  const [keep, setKeep] = useState(false);
  const [left, setLeft] = useState([]);
  const [busy, setBusy] = useState(false);
  const { guard, panel: stepUp } = useStepUp(lang);

  function submit(e) {
    e.preventDefault();
    const text = reason.trim();
    if (text.length < 5 || text.length > 500) return setProblem('custdel_reasonLength');
    if (!sure) return setProblem('custdel_notConfirmed');
    setProblem('');
    setLeft([]);
    setBusy(true);
    const body = { reason: text, confirmed: true, ...(keep ? { keepRecords: true } : {}) };
    guard(
      () => apiSend('POST', `/admin/customers/${encodeURIComponent(id)}/delete`, body),
      (res) => {
        setBusy(false);
        if (res.ok) return onDeleted(Boolean(res.data?.recordsKept));
        if (res.status === 409) {
          if (res.code === 'CUSTOMER_HAS_RECORDS') {
            // the box is ticked again for the different thing now on offer
            setKeep(true);
            setSure(false);
          }
          if (res.code === 'CUSTOMER_HAS_OPEN_ITEMS') {
            setLeft(res.errors.map((e) => e.message));
            return setProblem('custdel_openItems');
          }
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
          <p>{keep ? t.custdel_keepHelp : t.custdel_help}</p>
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
            <div role="alert" className="form-error">
              <p>{t[problem]}</p>
              {left.length > 0 && problem === 'custdel_openItems' && (
                <ul>
                  {left.map((word) => (
                    <li key={word}>{t[`custdel_left_${word}`] ?? word}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <div className="actions">
            <button type="submit" disabled={busy} aria-disabled={busy}>
              {busy ? t.users_loading : keep ? t.custdel_keepGo : t.custdel_go}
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
