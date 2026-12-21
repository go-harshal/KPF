'use client';
// Switching a Taluka or PIN code back on, with the customers its deactivation switched off (PRD 8.3, D-0214). Shown in the Edit form
// only to the Super Admin, only while the status is set to Active on a place that is Inactive. Read only here: the choice is carried
// by the parent and applied on Save (the place is switched on first, then the ticked customers are reactivated, which asks for the
// authenticator code). Every customer starts ticked; the Super Admin unticks any who should stay deactivated.
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiGet } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';

export default function GeoReactivationReview({ lang, nodeId, chosen = [], onChange = () => {}, reason = '', onReason = () => {} }) {
  const t = messages[lang];
  const [state, setState] = useState({ phase: 'loading' });

  useEffect(() => {
    let live = true;
    apiGet(`/admin/geo/nodes/${encodeURIComponent(nodeId)}/reactivation-preview`).then((res) => {
      if (!live) return;
      if (res.ok && res.data) {
        setState({ phase: 'ready', data: res.data });
        onChange(res.data.customers.map((c) => c.id)); // everyone starts ticked
      } else setState({ phase: 'failed' });
    });
    return () => {
      live = false;
    };
    // the choice is reset only when another place is opened
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodeId]);

  if (state.phase === 'loading') return <p role="status">{t.gra_loading}</p>;
  if (state.phase === 'failed') return <p role="alert">{t.gra_failed}</p>;
  const d = state.data;
  if (d.customers.length === 0 && d.notReactivatable === 0) return <p>{t.gra_none}</p>;
  return (
    <section aria-labelledby="gra-title" className="panel">
      <h3 id="gra-title">{t.gra_title}</h3>
      {!d.chainActive && <p role="status">{t.gra_chainOff}</p>}
      {d.tooMany && <p role="alert">{t.gra_tooMany}</p>}
      {d.notReactivatable > 0 && <p>{t.gra_notBack.replace('{n}', String(d.notReactivatable))}</p>}
      {d.customers.length > 0 && (
        <>
          <p>{t.gra_help}</p>
          <ul>
            {d.customers.map((c) => (
              <li key={c.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={chosen.includes(c.id)}
                    onChange={(e) => onChange(e.target.checked ? [...chosen, c.id] : chosen.filter((x) => x !== c.id))}
                  />{' '}
                  {t.gra_reactivate}
                </label>{' '}
                <Link href={`/portal/customers/${encodeURIComponent(c.id)}`}>{c.fullName || c.id}</Link>
              </li>
            ))}
          </ul>
          <p role="status">{t.gra_chosen.replace('{n}', String(chosen.length))}</p>
          <label>
            {t.gra_reason}
            <input type="text" value={reason} onChange={(e) => onReason(e.target.value)} maxLength={400} />
          </label>
        </>
      )}
    </section>
  );
}
