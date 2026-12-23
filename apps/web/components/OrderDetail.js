'use client';
// Order detail (screen A15, detail view), read only. Everything shown is what the API returns for this person's role; prices, tax and
// totals are the server's. Approve and reject are here; edit, hold, cancel and the pickup steps are in OrderActions; counter cash is in OrderCash.
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, formatWhen } from '../lib/api-client.js';
import { formatPaise } from '../lib/format.js';
import { messages } from '../lib/i18n.js';
import CollectionDate from './CollectionDate.js';
import { collectionDay } from '../lib/order-actions.js';
import OrderActions from './OrderActions.js';
import OrderCash from './OrderCash.js';
import OrderCollect from './OrderCollect.js';
import InvoiceDownload from './InvoiceDownload.js';

const pct = (bps) => (Number.isInteger(bps) ? `${bps / 100}%` : '-');

const newKey = () =>
  globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}-kpf`;

const billingLine = (a) => [a.addressLine1, a.addressLine2, a.city, a.state, a.pinCode].filter(Boolean).join(', ');

export default function OrderDetail({
  lang,
  id,
  canDecide = false,
  canWrite = false,
  canWeigh = false,
  canCash = false,
  canCollect = false,
}) {
  const t = messages[lang];
  const [order, setOrder] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | missing | failed
  const [action, setAction] = useState(null); // null | 'approve' | 'reject'
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(''); // '' | approved | rejected | invalid | stale | notAllowed | denied | failed
  const key = useRef(null); // one Idempotency-Key per attempt, kept for a retry after a failure and dropped when the attempt ends
  const panel = useRef(null);
  const note = useRef(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await apiGet(`/admin/orders/${encodeURIComponent(id)}`);
      if (!live) return;
      if (res.ok) {
        setOrder(res.data);
        setState('ready');
      } else setState(res.status === 403 ? 'denied' : res.status === 404 ? 'missing' : 'failed');
    })();
    return () => {
      live = false;
    };
  }, [id]);

  useEffect(() => {
    if (action) panel.current?.focus();
  }, [action]);
  useEffect(() => {
    if (result) note.current?.focus();
  }, [result]);

  function begin(kind) {
    key.current = newKey();
    setReason('');
    setResult('');
    setAction(kind);
  }
  function cancel() {
    key.current = null;
    setAction(null);
    setResult('');
  }
  async function confirm(e) {
    e.preventDefault();
    if (action === 'reject' && (reason.trim().length < 5 || reason.length > 1000)) {
      setResult('invalid');
      return;
    }
    setBusy(true);
    const body = action === 'approve' ? { expectedVersion: order.version } : { reason: reason.trim(), expectedVersion: order.version };
    const res = await apiSend('POST', `/admin/orders/${encodeURIComponent(id)}/${action}`, body, { idempotencyKey: key.current });
    setBusy(false);
    if (res.ok) {
      setOrder((prev) => ({ ...prev, ...res.data }));
      setResult(action === 'approve' ? 'approved' : 'rejected');
      key.current = null;
      setAction(null);
    } else if (res.status === 412) setResult('stale');
    else if (res.status === 409) setResult('notAllowed');
    else if (res.status === 403) setResult('denied');
    else if (res.status === 422) setResult('invalid');
    else setResult('failed'); // the same key is kept, so pressing confirm again cannot decide twice
  }

  const name = (b) => b?.[lang] || b?.en || '-';
  const fact = (label, value) => (
    <div className="fact">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );

  return (
    <section aria-labelledby="order-h">
      <p>
        <Link href="/portal/orders">{t.od_back}</Link>
      </p>
      <h1 id="order-h">{order ? `${t.od_title} ${order.orderNumber}` : t.od_title}</h1>
      {state === 'loading' && <p role="status">{t.users_loading}</p>}
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.ordl_denied}
        </p>
      )}
      {state === 'missing' && (
        <p role="alert" className="form-error">
          {t.od_missing}
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="form-error">
          {t.errDown}
        </p>
      )}
      {state === 'ready' && order && (
        <>
          <dl className="facts">
            {fact(t.ord_status, t[`ostatus_${order.status}`] ?? order.status)}
            {order.statusReason && fact(t.od_reason, order.statusReason)}
            {fact(
              t.ordl_customer,
              order.customerName
                ? order.customerBusinessName
                  ? `${order.customerName} (${order.customerBusinessName})`
                  : order.customerName
                : '-',
            )}
            {fact(t.ordl_type, order.selectedCustomerType ? (t[`ctype_${order.selectedCustomerType}`] ?? order.selectedCustomerType) : '-')}
            {fact(t.ord_pin, order.pinCode ?? '-')}
            {order.buyerGstin && fact(t.od_gstin, order.buyerGstin)}
            {order.billingAddress && fact(t.od_billing, billingLine(order.billingAddress))}
            {fact(t.ordl_payment, order.paymentStatus ? (t[`pay_${order.paymentStatus}`] ?? order.paymentStatus) : '-')}
            {fact(t.ord_placed, formatWhen(order.createdAt, lang))}
            {order.requestedDate && fact(t.ao_asked, collectionDay(order.requestedDate, lang))}
            {order.collectionDate && fact(t.cd_title, collectionDay(order.collectionDate, lang))}
            {order.approvedAt &&
              fact(t.od_approved, `${formatWhen(order.approvedAt, lang)}${order.approvedBy ? ` - ${order.approvedBy.displayName}` : ''}`)}
            {order.couponCodes?.length > 0 && fact(t.od_coupons, order.couponCodes.join(', '))}
          </dl>

          <h2>{t.od_items}</h2>
          <div className="table-wrap" tabIndex={0} role="region" aria-label={t.od_items}>
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">{t.od_product}</th>
                  <th scope="col">{t.od_qty}</th>
                  <th scope="col">{t.od_unitPrice}</th>
                  <th scope="col">{t.od_discount}</th>
                  <th scope="col">{t.od_gst}</th>
                  <th scope="col">{t.od_lineTotal}</th>
                </tr>
              </thead>
              <tbody>
                {order.lines.map((l, i) => (
                  <tr key={`${l.productId}-${l.variantId ?? ''}-${i}`}>
                    <th scope="row">{name(l.productName)}</th>
                    <td>
                      {l.quantity} {l.unitCode}
                      {l.actualQuantity && l.actualQuantity !== l.quantity ? ` (${t.od_actual}: ${l.actualQuantity})` : ''}
                    </td>
                    <td>{formatPaise(l.unitPricePaise, lang)}</td>
                    <td>{formatPaise(l.discountPaise ?? 0, lang)}</td>
                    <td>{pct(l.gstRateBps)}</td>
                    <td>{formatPaise(l.lineTotalPaise, lang)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <dl className="facts totals">
            {fact(t.od_subtotal, formatPaise(order.subtotalPaise, lang))}
            {fact(t.od_discount, formatPaise(order.discountPaise, lang))}
            {fact(t.od_gstIncluded, formatPaise(order.gstIncludedPaise, lang))}
            {fact(t.ord_total, formatPaise(order.totalPaise, lang))}
          </dl>

          {canDecide && order.status === 'PENDING_APPROVAL' && !action && (
            <div className="actions">
              <button type="button" onClick={() => begin('approve')}>
                {t.od_approve}
              </button>
              <button type="button" className="button--secondary" onClick={() => begin('reject')}>
                {t.od_reject}
              </button>
            </div>
          )}
          {action && (
            <form method="post" className="panel" onSubmit={confirm} noValidate>
              <h2 ref={panel} tabIndex={-1}>
                {action === 'approve' ? t.od_approveTitle : t.od_rejectTitle}
              </h2>
              <p>
                {order.orderNumber} - {formatPaise(order.totalPaise, lang)}
              </p>
              <p>{action === 'approve' ? t.od_approveHelp : t.od_rejectHelp}</p>
              {action === 'reject' && (
                <label>
                  {t.od_reasonLabel}
                  <textarea
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    rows={3}
                    maxLength={1000}
                    aria-describedby="od-reason-help"
                  />
                </label>
              )}
              {action === 'reject' && (
                <p id="od-reason-help" className="table-note">
                  {t.od_reasonHelp}
                </p>
              )}
              <div className="actions">
                <button type="submit" disabled={busy} aria-disabled={busy}>
                  {action === 'approve' ? t.od_approveConfirm : t.od_rejectConfirm}
                </button>
                <button type="button" className="button--secondary" onClick={cancel} disabled={busy}>
                  {t.od_cancel}
                </button>
              </div>
            </form>
          )}
          <p
            role={result === 'approved' || result === 'rejected' ? 'status' : 'alert'}
            ref={note}
            tabIndex={-1}
            className={result && result !== 'approved' && result !== 'rejected' ? 'form-error' : 'table-note'}
          >
            {result && t[`od_msg_${result}`]}
          </p>

          <InvoiceDownload lang={lang} order={order} />

          <OrderCash lang={lang} order={order} canCash={canCash} onChanged={(next) => setOrder((prev) => ({ ...prev, ...next }))} />
          {canCollect && <OrderCollect lang={lang} order={order} onChanged={(next) => setOrder((prev) => ({ ...prev, ...next }))} />}

          <CollectionDate lang={lang} order={order} canWrite={canWrite} onChanged={(next) => setOrder((prev) => ({ ...prev, ...next }))} />

          <OrderActions
            lang={lang}
            order={order}
            canWrite={canWrite}
            canWeigh={canWeigh}
            onChanged={(next) => setOrder((prev) => ({ ...prev, ...next }))}
            productName={(l) => name(l.productName)}
          />

          {order.pendingPrice && (
            <p className="table-note" role="note">
              {t.od_pending}: {formatPaise(order.pendingPrice.previousTotalPaise, lang)} →{' '}
              {formatPaise(order.pendingPrice.totalPaise, lang)}
            </p>
          )}
        </>
      )}
    </section>
  );
}
