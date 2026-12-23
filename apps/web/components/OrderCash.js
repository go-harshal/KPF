'use client';
// Counter cash on one order (screen A15; D-0281). Shown to the Super Admin. Recording needs the switch in Settings and a recent
// authenticator code; the order is paid only when the customer confirms in the app.
import { useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, newKey } from '../lib/api-client.js';
import { CASH_AWAITING, canRecordCash, cashBody, cashFailure, withdrawBody } from '../lib/cash-rules.js';
import { formatPaise } from '../lib/format.js';
import { messages } from '../lib/i18n.js';
import useStepUp from './use-step-up.js';

export default function OrderCash({ lang, order, canCash = false, onChanged }) {
  const t = messages[lang];
  const { guard, panel } = useStepUp(lang);
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const key = useRef({ sig: '', key: '' });
  const said = useRef(null);
  const offered = canRecordCash(order, { canCash });
  const waiting = canCash && order.paymentStatus === CASH_AWAITING && order.cashConfirmation;

  useEffect(() => {
    if (!offered) return undefined; // the switch matters only for an order that could take cash
    let live = true;
    (async () => {
      const res = await apiGet('/admin/settings/COUNTER_CASH');
      if (live && res.ok) setOn(res.data.value.enabled === true);
    })();
    return () => {
      live = false;
    };
  }, [offered]);
  useEffect(() => {
    if (note) said.current?.focus();
  }, [note]);

  // The order is read again after every step: the server says what it is now.
  async function reload() {
    const res = await apiGet(`/admin/orders/${encodeURIComponent(order.id)}`);
    if (res.ok) onChanged({ cashConfirmation: undefined, ...res.data });
  }
  function send(path, body, done) {
    const sig = `${path}:${JSON.stringify({ ...body, collectedAt: undefined })}`;
    if (key.current.sig !== sig) key.current = { sig, key: newKey(), body };
    const attempt = key.current;
    setBusy(true);
    setNote('');
    guard(
      () => apiSend('POST', path, attempt.body, { idempotencyKey: attempt.key }),
      async (res) => {
        setBusy(false);
        if (res.ok) {
          key.current = { sig: '', key: '' };
          await reload();
          return setNote(done);
        }
        const why = cashFailure(res);
        if (why === 'changed') await reload();
        return setNote(why);
      },
    );
  }
  function record(e) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const checked = cashBody(order, { receipt: form.get('receipt'), note: form.get('note') });
    if (checked.problem) return setNote(checked.problem);
    return send('/admin/cash-collections', checked.body, 'recorded');
  }
  function withdraw(e) {
    e.preventDefault();
    const checked = withdrawBody(new FormData(e.currentTarget).get('reason'));
    if (checked.problem) return setNote(checked.problem);
    return send(`/admin/cash-collections/${encodeURIComponent(order.cashConfirmation.id)}/withdraw`, checked.body, 'withdrawn');
  }

  if (!canCash || (!(offered && on) && !waiting && !note)) return null;
  const good = note === 'recorded' || note === 'withdrawn';
  return (
    <>
      {offered && on && (
        <form method="post" className="panel" onSubmit={record} noValidate aria-labelledby="cash-h">
          <h2 id="cash-h">{t.cash_title}</h2>
          <p>
            {t.cash_help} <strong>{formatPaise(order.totalPaise, lang)}</strong>
          </p>
          <label>
            {t.cash_receipt}
            <input name="receipt" maxLength={60} autoComplete="off" />
            <span className="table-note">{t.cash_receiptHint}</span>
          </label>
          <label>
            {t.cash_note}
            <input name="note" maxLength={500} autoComplete="off" />
          </label>
          <button type="submit" disabled={busy} aria-disabled={busy}>
            {t.cash_record}
          </button>
        </form>
      )}
      {waiting && (
        <form method="post" className="panel" onSubmit={withdraw} noValidate aria-labelledby="cash-w">
          <h2 id="cash-w">{t.cash_waitingTitle}</h2>
          <p>
            {t.cash_waiting} <strong>{formatPaise(order.cashConfirmation.amountPaise, lang)}</strong>
          </p>
          <label>
            {t.cash_reason}
            <input name="reason" maxLength={500} autoComplete="off" />
          </label>
          <button type="submit" className="button--secondary" disabled={busy} aria-disabled={busy}>
            {t.cash_withdraw}
          </button>
        </form>
      )}
      <p role={good ? 'status' : 'alert'} ref={said} tabIndex={-1} className={note && !good ? 'form-error' : 'table-note'}>
        {note && t[`cash_msg_${note}`]}
      </p>
      {panel}
    </>
  );
}
