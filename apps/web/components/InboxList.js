'use client';
// The staff inbox (D-0205): the signed-in staff member's own notices, newest first. Opening a notice marks it read and, when it has a
// link, goes to the order, ticket or stock page it is about. Reading is the only change this screen can make.
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { apiGet, apiSend, formatWhen, query } from '../lib/api-client.js';
import { pick, safeLink } from '../lib/inbox-rules.js';
import { messages } from '../lib/i18n.js';

const PAGE = 25;

export default function InboxList({ lang }) {
  const t = messages[lang];
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | failed
  const [busyMore, setBusyMore] = useState(false);
  const latest = useRef(0);

  const load = useCallback(
    async (cursor) => {
      const ticket = ++latest.current;
      const res = await apiGet(`/admin/notifications${query({ unreadOnly: unreadOnly ? 'true' : '', limit: PAGE, cursor })}`);
      if (ticket !== latest.current) return;
      if (!res.ok) {
        setState('failed');
        return;
      }
      const items = res.page?.items ?? [];
      setRows((prev) => (cursor ? [...prev, ...items] : items));
      setNext(res.page?.nextCursor ?? null);
      setState('ready');
    },
    [unreadOnly],
  );

  useEffect(() => {
    // Fetching when the filter changes is the point of this effect; the setters run after the answer arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(null);
  }, [load]);

  async function markRead(id) {
    const res = await apiSend('POST', `/admin/notifications/${id}/read`, undefined);
    if (res.ok) setRows((prev) => prev.map((r) => (r.id === id ? { ...r, read: true } : r)));
  }

  return (
    <section aria-labelledby="inbox-h">
      <h1 id="inbox-h">{t.inbox_title}</h1>
      <p>{t.inbox_intro}</p>
      <label>
        <input
          type="checkbox"
          checked={unreadOnly}
          onChange={(e) => {
            setState('loading');
            setRows([]);
            setNext(null);
            setUnreadOnly(e.target.checked);
          }}
        />{' '}
        {t.inbox_unreadOnly}
      </label>
      <div aria-live="polite">
        {state === 'loading' ? <p>{t.inbox_loading}</p> : null}
        {state === 'failed' ? <p role="alert">{t.inbox_failed}</p> : null}
        {state === 'ready' && rows.length === 0 ? <p>{t.inbox_empty}</p> : null}
      </div>
      <ul className="list">
        {rows.map((n) => {
          const link = safeLink(n.actionUrl);
          return (
            <li key={n.id}>
              <strong>{pick(n.title, lang)}</strong>{' '}
              <span className={`status ${n.read ? 'status--info' : 'status--warning'}`}>{n.read ? t.inbox_read : t.inbox_new}</span>
              <p>{pick(n.body, lang)}</p>
              <small>{formatWhen(n.createdAt, lang)}</small>{' '}
              {link ? (
                <Link href={link} onClick={() => !n.read && markRead(n.id)}>
                  {t.inbox_open}
                </Link>
              ) : null}{' '}
              {!n.read ? (
                <button type="button" onClick={() => markRead(n.id)}>
                  {t.inbox_markRead}
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {next ? (
        <button
          type="button"
          disabled={busyMore}
          onClick={async () => {
            setBusyMore(true);
            await load(next);
            setBusyMore(false);
          }}
        >
          {t.inbox_more}
        </button>
      ) : null}
    </section>
  );
}
