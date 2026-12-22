'use client';
// One audit event (screen A23, detail). Read only. The log keeps the before and after values, but this API returns only a hash of
// each, so a reader can tell that a value changed without seeing it. The address is shown with its last part hidden.
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiGet, formatWhen } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';

export default function AuditDetail({ lang, id }) {
  const t = messages[lang];
  const [ev, setEv] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | missing | failed

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await apiGet(`/admin/audit-events/${encodeURIComponent(id)}`);
      if (!live) return;
      if (res.ok) {
        setEv(res.data);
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
  const hashes = ev ? [ev.oldValueHash, ev.newValueHash] : [];
  const change = !ev
    ? ''
    : !hashes[0] && !hashes[1]
      ? t.audd_noValues
      : hashes[0] === hashes[1]
        ? t.audd_same
        : hashes[0]
          ? t.audd_changed
          : t.audd_created;

  return (
    <section aria-labelledby="audd-h">
      <p>
        <Link href="/portal/audit">{t.audd_back}</Link>
      </p>
      <h1 id="audd-h">{t.audd_title}</h1>
      {state === 'loading' && <p role="status">{t.users_loading}</p>}
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.aud_denied}
        </p>
      )}
      {state === 'missing' && (
        <p role="alert" className="form-error">
          {t.audd_missing}
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="form-error">
          {t.errDown}
        </p>
      )}
      {state === 'ready' && ev && (
        <>
          <dl className="facts">
            {fact(t.aud_when, formatWhen(ev.occurredAt, lang))}
            {fact(
              t.aud_who,
              ev.actor ? `${ev.actor.displayName}${ev.actor.role ? ` (${t[`role_${ev.actor.role}`] ?? ev.actor.role})` : ''}` : '-',
            )}
            {ev.actorUsername && fact(t.audd_username, ev.actorUsername)}
            {fact(t.aud_module, ev.module)}
            {fact(t.aud_action, ev.action)}
            {fact(t.aud_record, ev.recordId ?? '-')}
            {fact(t.aud_reason, ev.reason ?? '-')}
            {fact(t.audd_values, change)}
            {ev.oldValueHash && fact(t.audd_before, <code>{ev.oldValueHash}</code>)}
            {ev.newValueHash && fact(t.audd_after, <code>{ev.newValueHash}</code>)}
            {fact(t.audd_address, ev.ipAddressMasked ?? '-')}
            {fact(t.audd_device, ev.deviceIdHash ? <code>{ev.deviceIdHash}</code> : '-')}
            {fact(t.audd_application, ev.application ?? '-')}
            {fact(t.audd_request, <code>{ev.requestId}</code>)}
          </dl>
          <p className="table-note">{t.audd_hashHelp}</p>
        </>
      )}
    </section>
  );
}
