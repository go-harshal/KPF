'use client';
// The day the farm expects an approved order to be collected (PRD 3.2: the farm manages the schedule). The customer sees it in the app
// and is told. Super Admin and General Manager only; the API decides again. One Idempotency-Key per attempt, kept after a failure.
import { useRef, useState } from 'react';
import { apiSend, newKey } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import { canSchedule, collectionDay, failureKey } from '../lib/order-actions.js';

export default function CollectionDate({ lang, order, canWrite = false, onChanged }) {
  const t = messages[lang];
  // starts at the day the customer asked for, so that agreeing to it is one press
  const [date, setDate] = useState(order.collectionDate ? '' : (order.requestedDate ?? ''));
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const key = useRef({ sig: '', key: '' });
  if (!canSchedule(order, canWrite)) return null;

  async function send(value) {
    const body = { expectedVersion: order.version, date: value };
    const sig = JSON.stringify(body);
    if (key.current.sig !== sig) key.current = { sig, key: newKey() };
    setBusy(true);
    setResult('');
    const res = await apiSend('PUT', `/admin/orders/${encodeURIComponent(order.id)}/collection-date`, body, {
      idempotencyKey: key.current.key,
    });
    setBusy(false);
    if (res.ok) {
      key.current = { sig: '', key: '' };
      setDate('');
      // a removed date is left out of the answer, so it is cleared by name
      onChanged({ ...res.data, collectionDate: res.data.collectionDate ?? null });
      setResult(value ? 'cd_saved' : 'cd_removed');
      return;
    }
    const reason = res.status === 422 ? res.errors?.[0]?.message : null;
    setResult(t[`cd_problem_${reason}`] ? `cd_problem_${reason}` : `oa_msg_${failureKey(res.status, res.code)}`);
  }

  const good = result === 'cd_saved' || result === 'cd_removed';
  return (
    <form
      method="post"
      className="panel"
      aria-labelledby="cd-h"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!date) return setResult('cd_problem_DATE_NOT_VALID');
        send(date);
      }}
    >
      <h2 id="cd-h">{t.cd_title}</h2>
      <p>{order.collectionDate ? `${t.cd_current} ${collectionDay(order.collectionDate, lang)}` : t.cd_none}</p>
      <label>
        {t.cd_new}
        <input
          type="date"
          value={date}
          onChange={(e) => {
            setDate(e.target.value);
            setResult('');
          }}
        />
      </label>
      <p className="table-note">{t.cd_help}</p>
      <div className="actions">
        <button type="submit" disabled={busy} aria-disabled={busy}>
          {busy ? t.users_loading : t.cd_save}
        </button>
        {order.collectionDate && (
          <button type="button" className="button--secondary" disabled={busy} onClick={() => send(null)}>
            {t.cd_remove}
          </button>
        )}
      </div>
      <p role={result && !good ? 'alert' : 'status'} className={result && !good ? 'form-error' : 'table-note'}>
        {result && t[result]}
      </p>
    </form>
  );
}
