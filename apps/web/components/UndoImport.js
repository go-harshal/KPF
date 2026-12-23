'use client';
// Undo what a committed import made (D-0325): products, prices and customer drafts, and only those nobody has used since. A reason and a
// fresh authenticator check are needed. What is kept comes back in the answer, line by line.
import { useState } from 'react';
import { apiSend, formatWhen } from '../lib/api-client.js';
import { importFailure } from '../lib/import-rules.js';
import { messages } from '../lib/i18n.js';
import useStepUp from './use-step-up.js';

const newKey = () =>
  globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}-kpf`;

export default function UndoImport({ lang, job, onDone, onClose }) {
  const t = messages[lang];
  const { guard, panel } = useStepUp(lang);
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [failed, setFailed] = useState('');
  const ready = reason.trim().length >= 3 && confirmed && !busy;

  function undo(e) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setFailed('');
    const key = newKey();
    guard(
      () =>
        apiSend(
          'POST',
          `/admin/imports/${encodeURIComponent(job.id)}/rollback`,
          { confirmed: true, reason: reason.trim() },
          { idempotencyKey: key },
        ),
      (res) => {
        setBusy(false);
        if (!res.ok) return setFailed(`im_msg_${importFailure(res.status, res.code)}`);
        setResult(res.data);
        onDone();
      },
    );
  }

  const kept = (result?.errors ?? []).filter((er) => er.field === 'rollback');
  return (
    <div aria-labelledby="im-undo">
      <h3 id="im-undo">
        {t.im_undo_title.replace('{kind}', t[`im_kind_${job.importType}`] ?? job.importType)} ({formatWhen(job.createdAt, lang)})
      </h3>
      {!result && (
        <form method="post" onSubmit={undo} noValidate aria-labelledby="im-undo">
          <p>{t[`im_undo_intro_${job.importType.toLowerCase()}`]}</p>
          <label>
            {t.im_undo_reason}
            <input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} disabled={busy} />
          </label>
          <label className="check">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} disabled={busy} />
            {t.im_undo_confirm}
          </label>
          <div className="actions">
            <button type="submit" disabled={!ready} aria-disabled={!ready}>
              {busy ? t.users_loading : t.im_undo_go}
            </button>
            <button type="button" className="button--quiet" onClick={onClose} disabled={busy}>
              {t.im_undo_close}
            </button>
          </div>
        </form>
      )}
      {failed && (
        <p role="alert" className="form-error">
          {t[failed]}
        </p>
      )}
      {result && (
        <>
          <p role="status">
            {t.im_undo_done.replace('{n}', String(result.rolledBackRows ?? 0)).replace('{kept}', String(result.keptRows ?? 0))}
          </p>
          {kept.length > 0 && (
            <ul className="reasons">
              {kept.map((er) => (
                <li key={`${er.line}-${er.code}`}>
                  {t.im_line} {er.line}: {t[`im_code_${er.code}`] ?? er.code}
                </li>
              ))}
            </ul>
          )}
          <div className="actions">
            <button type="button" className="button--quiet" onClick={onClose}>
              {t.im_undo_close}
            </button>
          </div>
        </>
      )}
      {panel}
    </div>
  );
}
