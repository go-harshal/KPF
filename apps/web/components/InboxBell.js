'use client';
// The bell in the portal header: a link to the staff inbox with the number of unread notices. It asks the server for the first page of
// unread notices once, and again when the person comes back to the tab. A failed ask shows no number (never a wrong one).
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { apiGet } from '../lib/api-client.js';
import { badgeText } from '../lib/inbox-rules.js';
import { messages } from '../lib/i18n.js';

const PAGE = 25;

export default function InboxBell({ lang }) {
  const t = messages[lang];
  const [count, setCount] = useState(0);
  useEffect(() => {
    let live = true;
    const ask = async () => {
      const res = await apiGet(`/admin/notifications?unreadOnly=true&limit=${PAGE}`);
      if (live && res.ok) setCount(res.page?.items?.length ?? 0);
    };
    ask();
    const onShow = () => document.visibilityState === 'visible' && ask();
    document.addEventListener('visibilitychange', onShow);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', onShow);
    };
  }, []);
  const text = badgeText(count, PAGE);
  // The name comes from the content, so it holds the words on screen; the bare number is replaced by "3 unread" for screen readers.
  return (
    <Link href="/portal/inbox" className="shell__inbox">
      {t.inbox_title}
      {text ? (
        <>
          <span className="status status--warning" aria-hidden="true">
            {text}
          </span>
          <span className="sr-only">{`: ${t.inbox_unread.replace('{{n}}', text)}`}</span>
        </>
      ) : null}
    </Link>
  );
}
