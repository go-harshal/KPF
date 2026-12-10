// Recent orders (A02): the newest orders from the orders list, as far as the person's role may see them.
import Link from 'next/link';
import { formatWhen } from '../lib/api-client.js';
import { formatPaise } from '../lib/format.js';
import { messages } from '../lib/i18n.js';

export default function RecentOrders({ orders, lang }) {
  const t = messages[lang];
  return (
    <section className="panel" aria-labelledby="recent-h">
      <h2 id="recent-h">{t.dash_recent}</h2>
      {orders.length === 0 ? (
        <p>{t.dash_recentEmpty}</p>
      ) : (
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.dash_recent}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.ord_number}</th>
                <th scope="col">{t.ord_status}</th>
                <th scope="col">{t.ord_pin}</th>
                <th scope="col">{t.ord_total}</th>
                <th scope="col">{t.ord_placed}</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id}>
                  <th scope="row">
                    <Link href={`/portal/orders/${encodeURIComponent(o.id)}`}>{o.orderNumber}</Link>
                  </th>
                  <td>{t[`ostatus_${o.status}`] ?? o.status}</td>
                  <td>{o.pinCode ?? '-'}</td>
                  <td>{formatPaise(o.totalPaise, lang)}</td>
                  <td>{formatWhen(o.createdAt, lang)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
