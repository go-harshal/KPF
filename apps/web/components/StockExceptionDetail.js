'use client';
// One stock exception (screen A14, detail), read only, with a link to the order it came from.
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiGet, formatWhen } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import { productLabel, quantityText } from '../lib/product-names.js';
import { useProductNames } from '../lib/use-product-names.js';

export default function StockExceptionDetail({ lang, id }) {
  const t = messages[lang];
  const names = useProductNames();
  const [ex, setEx] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | missing | failed

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await apiGet(`/admin/inventory/exceptions/${encodeURIComponent(id)}`);
      if (!live) return;
      if (res.ok) {
        setEx(res.data);
        setState('ready');
      } else setState(res.status === 403 ? 'denied' : res.status === 404 ? 'missing' : 'failed');
    })();
    return () => {
      live = false;
    };
  }, [id]);

  const fact = (label, value) => (
    <div className="fact">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );

  return (
    <section aria-labelledby="exd-h">
      <p>
        <Link href="/portal/inventory/exceptions">{t.exd_back}</Link>
      </p>
      <h1 id="exd-h">{t.exd_title}</h1>
      {state === 'loading' && <p role="status">{t.users_loading}</p>}
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.inv_denied}
        </p>
      )}
      {state === 'missing' && (
        <p role="alert" className="form-error">
          {t.exd_missing}
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="form-error">
          {t.errDown}
        </p>
      )}
      {state === 'ready' && ex && (
        <>
          <dl className="facts">
            {fact(
              t.ord_status,
              <span className={`status ${ex.status === 'OPEN' ? 'status--warning' : 'status--success'}`}>
                {t[`exs_${ex.status}`] ?? ex.status}
              </span>,
            )}
            {fact(t.inv_product, productLabel(names.index, ex.productId, ex.variantId, lang).name)}
            {fact(t.ex_needed, `${quantityText(ex.requiredQuantity, lang)} ${ex.unitCode}`)}
            {fact(t.ex_had, `${quantityText(ex.availableQuantity, lang)} ${ex.unitCode}`)}
            {fact(t.ex_raised, formatWhen(ex.createdAt, lang))}
            {fact(t.ex_outcome, ex.resolution ? (t[`exr_${ex.resolution}`] ?? ex.resolution) : '-')}
            {ex.resolvedAt && fact(t.exd_resolvedOn, formatWhen(ex.resolvedAt, lang))}
            {fact(t.exd_order, <Link href={`/portal/orders/${encodeURIComponent(ex.orderId)}`}>{t.exd_openOrder}</Link>)}
            {ex.orderLineId && fact(t.exd_line, <code>{ex.orderLineId}</code>)}
          </dl>
          <p className="table-note">{t.exd_howCloses}</p>
        </>
      )}
    </section>
  );
}
