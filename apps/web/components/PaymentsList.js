'use client';
// Online payments (screen A17). Everyone allowed to see payments reads the list; the Super Admin asks the provider again about one
// that is not settled, and sends money back (PRD 13.2, 13.4). A refund is always confirmed with the authenticator code.
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, formatWhen, newKey, query } from '../lib/api-client.js';
import { fill, formatPaise } from '../lib/format.js';
import { messages } from '../lib/i18n.js';
import { canCheckPayment, canRefundPayment, checkRefund, paymentFailure, PAYMENT_STATUSES, refundableLeft } from '../lib/payment-rules.js';
import { paiseToRupees } from '../lib/price-form.js';
import useStepUp from './use-step-up.js';

export default function PaymentsList({ lang, canDecide = false, canRefund = false }) {
  const t = messages[lang];
  const { guard, panel } = useStepUp(lang);
  const [status, setStatus] = useState('');
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | failed
  const [open, setOpen] = useState(null); // the id of the payment being refunded
  const [problems, setProblems] = useState([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const key = useRef({ sig: '', key: '' });
  const said = useRef(null);
  const latest = useRef(0);

  const load = useCallback(
    async (cursor) => {
      const ticket = ++latest.current;
      const res = await apiGet(`/admin/payments/reconciliation${query({ status, limit: 25, cursor })}`);
      if (ticket !== latest.current) return;
      if (!res.ok) return setState(res.status === 403 ? 'denied' : 'failed');
      const items = res.page?.items ?? [];
      setRows((prev) => (cursor ? [...prev, ...items] : items));
      setNext(res.page?.nextCursor ?? null);
      return setState('ready');
    },
    [status],
  );
  useEffect(() => {
    // Fetching when the filter changes is the point of this effect; the setters run after the answer arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(null);
  }, [load]);
  useEffect(() => {
    if (note) said.current?.focus();
  }, [note]);

  async function finished(res, done) {
    setBusy(false);
    if (res.ok) {
      setOpen(null);
      await load(null);
      return setNote(done);
    }
    const why = paymentFailure(res);
    if (why === 'changed') await load(null);
    return setNote(why);
  }

  function check(row) {
    const path = `/admin/payments/${encodeURIComponent(row.id)}/reconcile`;
    setBusy(true);
    setNote('');
    return guard(
      () => apiSend('POST', path, { expectedVersion: row.version }, { idempotencyKey: newKey() }),
      (res) => finished(res, 'checked'),
    );
  }

  function refund(e, row) {
    e.preventDefault();
    const typed = new FormData(e.currentTarget);
    const checked = checkRefund(row, typed.get('rupees'), typed.get('reason'));
    setProblems(checked.problems);
    if (checked.problems.length) return undefined;
    // A lost answer sends the same key again, so money cannot be sent back twice for one instruction.
    const sig = JSON.stringify(checked.body);
    if (key.current.sig !== sig) key.current = { sig, key: newKey() };
    setBusy(true);
    setNote('');
    return guard(
      () => apiSend('POST', '/admin/refunds', checked.body, { idempotencyKey: key.current.key }),
      async (res) => {
        if (res.ok) {
          key.current = { sig: '', key: '' };
          return finished(
            res,
            res.data?.status === 'PROCESSED' ? 'refunded' : res.data?.status === 'FAILED' ? 'refundRefused' : 'refundWaiting',
          );
        }
        return finished(res, '');
      },
    );
  }

  const good = ['checked', 'refunded', 'refundWaiting'].includes(note);
  return (
    <section aria-labelledby="payl-h">
      <h1 id="payl-h">{t.payl_title}</h1>
      <p>{t.payl_intro}</p>
      <div className="filters">
        <label>
          {t.cashl_status}
          <select
            value={status}
            onChange={(e) => {
              setState('loading');
              setRows([]);
              setNext(null);
              setOpen(null);
              setStatus(e.target.value);
            }}
          >
            <option value="">{t.users_any}</option>
            {PAYMENT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t[`pstatus_${s}`]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p role="status" aria-live="polite" className="table-note">
        {state === 'loading' && t.users_loading}
        {state === 'ready' && rows.length === 0 && t.payl_empty}
        {state === 'ready' && rows.length > 0 && `${t.users_showing}: ${rows.length}`}
      </p>
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.ordl_denied}
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="form-error">
          {t.errDown}{' '}
          <button type="button" onClick={() => load(null)}>
            {t.retry}
          </button>
        </p>
      )}
      {rows.length > 0 && (
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.payl_title}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.ord_number}</th>
                <th scope="col">{t.cashl_amount}</th>
                <th scope="col">{t.cashl_status}</th>
                <th scope="col">{t.payl_reference}</th>
                <th scope="col">{t.payl_started}</th>
                <th scope="col">{t.cashl_action}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id}>
                  <th scope="row">
                    <Link href={`/portal/orders/${encodeURIComponent(p.orderId)}`}>{p.orderNumber ?? p.orderId}</Link>
                  </th>
                  <td>
                    {formatPaise(p.amountPaise, lang)}
                    {p.refundedPaise ? (
                      <p className="table-note">{fill(t.payl_sentBack, { amount: formatPaise(p.refundedPaise, lang) })}</p>
                    ) : null}
                  </td>
                  <td>
                    {t[`pstatus_${p.status}`] ?? p.status}
                    {p.refundRequired ? <p className="status status--warning">{t.payl_refundNeeded}</p> : null}
                  </td>
                  <td>
                    <code>{p.providerPaymentId ?? p.providerOrderId}</code>
                  </td>
                  <td>{formatWhen(p.createdAt, lang)}</td>
                  <td>
                    {open === p.id ? (
                      <form method="post" onSubmit={(e) => refund(e, p)} noValidate>
                        <label>
                          {t.payl_amountRupees}
                          <input name="rupees" inputMode="decimal" autoComplete="off" defaultValue={paiseToRupees(refundableLeft(p))} />
                        </label>
                        <label>
                          {t.payl_reason}
                          <input name="reason" maxLength={1000} autoComplete="off" />
                        </label>
                        {problems.map((code) => (
                          <p key={code} role="alert" className="form-error">
                            {t[`payl_p_${code}`]}
                          </p>
                        ))}
                        <p className="table-note">{t.payl_refundWarning}</p>
                        <div className="actions">
                          <button type="submit" disabled={busy} aria-disabled={busy}>
                            {t.payl_sendBack}
                          </button>
                          <button type="button" className="button--secondary" onClick={() => setOpen(null)} disabled={busy}>
                            {t.od_cancel}
                          </button>
                        </div>
                      </form>
                    ) : (
                      <div className="actions">
                        {canDecide && canCheckPayment(p) && (
                          <button type="button" className="button--secondary" onClick={() => check(p)} disabled={busy}>
                            {t.payl_check}
                          </button>
                        )}
                        {canRefund && canRefundPayment(p) && (
                          <button
                            type="button"
                            className="button--secondary"
                            onClick={() => {
                              setProblems([]);
                              setNote('');
                              setOpen(p.id);
                            }}
                          >
                            {t.payl_refund}
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {next && (
        <button type="button" onClick={() => load(next)}>
          {t.users_more}
        </button>
      )}
      <p role={good ? 'status' : 'alert'} ref={said} tabIndex={-1} className={note && !good ? 'form-error' : 'table-note'}>
        {note && t[`payl_msg_${note}`]}
      </p>
      {panel}
    </section>
  );
}
