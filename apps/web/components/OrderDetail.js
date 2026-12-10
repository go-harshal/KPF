'use client';
// Order detail (screen A15, detail view), read only. Everything shown is what the API returns for this person's role; prices, tax and
// totals are the server's. Approve, reject, edit and payment actions come later with their own screens.
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiGet, formatWhen } from '../lib/api-client.js';
import { formatPaise } from '../lib/format.js';
import { messages } from '../lib/i18n.js';

const pct = (bps) => (Number.isInteger(bps) ? `${bps / 100}%` : '-');

export default function OrderDetail({ lang, id }) {
  const t = messages[lang];
  const [order, setOrder] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | missing | failed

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
            {fact(t.ordl_payment, order.paymentStatus ? (t[`pay_${order.paymentStatus}`] ?? order.paymentStatus) : '-')}
            {fact(t.ord_placed, formatWhen(order.createdAt, lang))}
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
