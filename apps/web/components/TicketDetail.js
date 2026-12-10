'use client';
// Ticket detail (screen A21, detail view), read only: the ticket and its message thread, as the API returns them for this role.
// Reply, assign, escalate and resolve come later with their own screens.
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiGet, formatWhen } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';

export default function TicketDetail({ lang, id }) {
  const t = messages[lang];
  const [data, setData] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | missing | failed

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await apiGet(`/admin/tickets/${encodeURIComponent(id)}`);
      if (!live) return;
      if (res.ok) {
        setData(res.data);
        setState('ready');
      } else setState(res.status === 403 ? 'denied' : res.status === 404 ? 'missing' : 'failed');
    })();
    return () => {
      live = false;
    };
  }, [id]);

  const k = data?.ticket;
  const fact = (label, value) => (
    <div className="fact">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );

  return (
    <section aria-labelledby="ticket-h">
      <p>
        <Link href="/portal/tickets">{t.td_back}</Link>
      </p>
      <h1 id="ticket-h">{k ? k.title : t.td_title}</h1>
      {state === 'loading' && <p role="status">{t.users_loading}</p>}
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.tk_denied}
        </p>
      )}
      {state === 'missing' && (
        <p role="alert" className="form-error">
          {t.td_missing}
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="form-error">
          {t.errDown}
        </p>
      )}
      {state === 'ready' && k && (
        <>
          <dl className="facts">
            {fact(t.ord_status, t[`tstatus_${k.status}`] ?? k.status)}
            {fact(t.tk_priority, t[`tprio_${k.priority}`] ?? k.priority)}
            {fact(t.tk_category, k.category ?? '-')}
            {fact(
              t.ordl_customer,
              k.customerName ? (k.customerBusinessName ? `${k.customerName} (${k.customerBusinessName})` : k.customerName) : '-',
            )}
            {fact(t.tk_assignee, k.assignee?.displayName ?? t.tk_unassigned)}
            {fact(t.tk_level, k.escalationLevel ?? '-')}
            {fact(t.tk_created, formatWhen(k.createdAt, lang))}
            {k.orderId && (
              <div className="fact">
                <dt>{t.td_order}</dt>
                <dd>
                  <Link href={`/portal/orders/${encodeURIComponent(k.orderId)}`}>{t.td_openOrder}</Link>
                </dd>
              </div>
            )}
          </dl>
          {k.description && (
            <>
              <h2>{t.td_description}</h2>
              <p className="message__body">{k.description}</p>
            </>
          )}
          <h2>{t.td_thread}</h2>
          {data.messages.length === 0 ? (
            <p>{t.td_noMessages}</p>
          ) : (
            <ol className="thread" aria-label={t.td_thread}>
              {data.messages.map((m) => (
                <li key={m.id} className={`message message--${m.authorType === 'STAFF' ? 'staff' : 'customer'}`}>
                  <p className="message__meta">
                    <strong>{m.authorType === 'STAFF' ? t.td_staff : t.td_customer}</strong> · {formatWhen(m.createdAt, lang)}
                  </p>
                  <p className="message__body">{m.body}</p>
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </section>
  );
}
