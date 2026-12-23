'use client';
// Cash entries (screen A17; D-0281, D-0336). Everyone allowed to see cash reads the list. The General Manager and Super Admin approve,
// reject, dispute or reverse; the Super Admin corrects, withdraws and types the bank transaction number. The API checks each again.
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, formatWhen, newKey, query } from '../lib/api-client.js';
import { adPictureUrl } from '../lib/ad-display.js';
import { bankBody, cashFailure, decisionRequest, entryActions, withdrawBody } from '../lib/cash-rules.js';
import { formatPaise } from '../lib/format.js';
import { messages } from '../lib/i18n.js';
import useStepUp from './use-step-up.js';

const STATUSES = ['PENDING_APPROVAL', 'PENDING_CUSTOMER_CONFIRMATION', 'APPROVED', 'DISPUTED', 'REJECTED', 'REVERSED'];
const DONE = {
  withdraw: 'withdrawn',
  bank: 'banked',
  approve: 'approved',
  reject: 'rejected',
  dispute: 'disputed',
  reverse: 'reversed',
  correct: 'corrected',
};
const LABEL = { withdraw: 'cash_withdraw', bank: 'cashl_bankAdd' };

export default function CashList({ lang, canWithdraw = false, canBank = false, canDecide = false, canCorrect = false }) {
  const t = messages[lang];
  const { guard, panel } = useStepUp(lang);
  const [status, setStatus] = useState('');
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | failed
  const [open, setOpen] = useState(null); // { id, kind }
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const key = useRef({ sig: '', key: '' });
  const said = useRef(null);
  const latest = useRef(0);

  const load = useCallback(
    async (cursor) => {
      const ticket = ++latest.current;
      const res = await apiGet(`/admin/cash-collections${query({ status, limit: 25, cursor })}`);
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

  function requestOf(row, kind, form) {
    const typed = form.get('text');
    if (kind === 'withdraw') return withdrawBody(typed);
    if (kind === 'bank') return bankBody(typed, row.version);
    return decisionRequest(kind, row, { text: typed ?? '', receipt: form.get('receipt') ?? '' });
  }

  function submit(e, row) {
    e.preventDefault();
    const { kind } = open;
    const checked = requestOf(row, kind, new FormData(e.currentTarget));
    if (checked.problem) return setNote(checked.problem);
    const path = `/admin/cash-collections/${encodeURIComponent(row.id)}/${kind === 'bank' ? 'bank-transaction-number' : kind}`;
    const sig = `${path}:${JSON.stringify(checked.body)}`;
    if (key.current.sig !== sig) key.current = { sig, key: newKey() };
    setBusy(true);
    setNote('');
    return guard(
      () => apiSend('POST', path, checked.body, { idempotencyKey: key.current.key, ifMatch: checked.ifMatch }),
      async (res) => {
        setBusy(false);
        if (res.ok) {
          setOpen(null);
          await load(null);
          return setNote(DONE[kind]);
        }
        const why = cashFailure(res);
        if (why === 'changed') await load(null);
        return setNote(why);
      },
    );
  }

  const good = Object.values(DONE).includes(note);
  return (
    <section aria-labelledby="cashl-h">
      <h1 id="cashl-h">{t.cashl_title}</h1>
      <p>{t.cashl_intro}</p>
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
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {t[`cstatus_${s}`]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p role="status" aria-live="polite" className="table-note">
        {state === 'loading' && t.users_loading}
        {state === 'ready' && rows.length === 0 && t.cashl_empty}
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
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.cashl_title}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.ord_number}</th>
                <th scope="col">{t.ordl_customer}</th>
                <th scope="col">{t.cashl_amount}</th>
                <th scope="col">{t.cash_receipt}</th>
                <th scope="col">{t.cashl_taken}</th>
                <th scope="col">{t.cashl_status}</th>
                <th scope="col">{t.cashl_bank}</th>
                <th scope="col">{t.cashl_action}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => {
                const offered = entryActions(c, { canDecide, canCorrect, canWithdraw, canBank });
                const why = c.reversalReason ?? (c.status === 'DISPUTED' ? c.disputeReason : c.rejectionReason);
                return (
                  <tr key={c.id}>
                    <th scope="row">
                      {c.orderId ? <Link href={`/portal/orders/${encodeURIComponent(c.orderId)}`}>{c.orderNumber ?? c.orderId}</Link> : '-'}
                    </th>
                    <td>{c.customerName ?? '-'}</td>
                    <td>{formatPaise(c.amountPaise, lang)}</td>
                    <td>
                      {c.receiptReference ?? '-'}
                      {c.note ? <p className="table-note">{c.note}</p> : null}
                      {(c.evidenceAssetIds ?? []).map((id, i) => (
                        <p key={id}>
                          <a href={adPictureUrl(id)} target="_blank" rel="noreferrer">
                            {t.cashl_photo} {i + 1}
                          </a>
                        </p>
                      ))}
                      {c.location ? (
                        <p className="table-note">
                          {t.cashl_map}: {c.location.latitude.toFixed(5)}, {c.location.longitude.toFixed(5)}
                        </p>
                      ) : null}
                    </td>
                    <td>
                      {c.collectedAt ? formatWhen(c.collectedAt, lang) : '-'}
                      {c.collectedBy ? ` - ${c.collectedBy.displayName}` : ''}
                    </td>
                    <td>
                      {t[`cstatus_${c.status}`] ?? c.status}
                      {why && c.status !== 'APPROVED' ? <p className="table-note">{why}</p> : null}
                      {c.approvedBy && c.status === 'APPROVED' ? (
                        <p className="table-note">
                          {t.cashl_approvedBy}: {c.approvedBy.displayName}
                        </p>
                      ) : null}
                    </td>
                    <td>{c.bankTransactionNumber ?? (c.reconciliationStatus === 'AWAITING_BANK_NUMBER' ? t.cashl_bankMissing : '-')}</td>
                    <td>
                      {open?.id === c.id ? (
                        <form method="post" onSubmit={(e) => submit(e, c)} noValidate>
                          {open.kind === 'approve' && <p>{t.cashl_approveConfirm}</p>}
                          {open.kind === 'correct' && (
                            <label>
                              {t.cash_receipt}
                              <input name="receipt" maxLength={60} defaultValue={c.receiptReference ?? ''} autoComplete="off" />
                            </label>
                          )}
                          {open.kind !== 'approve' && (
                            <label>
                              {open.kind === 'bank' ? t.cashl_bankNumber : open.kind === 'withdraw' ? t.cash_reason : t.sr_reason}
                              <input name="text" maxLength={open.kind === 'bank' ? 64 : 500} autoComplete="off" />
                            </label>
                          )}
                          <div className="actions">
                            <button type="submit" disabled={busy} aria-disabled={busy}>
                              {open.kind === 'approve' ? t.cashl_approve : t.set_save}
                            </button>
                            <button type="button" className="button--secondary" onClick={() => setOpen(null)} disabled={busy}>
                              {t.od_cancel}
                            </button>
                          </div>
                        </form>
                      ) : (
                        offered.map((kind) => (
                          <button
                            key={kind}
                            type="button"
                            className="button--secondary"
                            onClick={() => {
                              setNote('');
                              setOpen({ id: c.id, kind });
                            }}
                          >
                            {kind === 'bank' && c.bankTransactionNumber ? t.cashl_bankChange : t[LABEL[kind] ?? `cashl_${kind}`]}
                          </button>
                        ))
                      )}
                    </td>
                  </tr>
                );
              })}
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
        {note && t[`cash_msg_${note}`]}
      </p>
      {panel}
    </section>
  );
}
