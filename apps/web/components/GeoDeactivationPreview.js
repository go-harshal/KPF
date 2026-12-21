'use client';
// What switching a Taluka or PIN code off would do to its customers (PRD 8.3, D-0209). Shown in the Edit form, only to the Super
// Admin, only while the status is set to Inactive on a place that is Active. Read only: nothing changes until Save.
// The customers who live only here are deactivated and e-mailed; a customer with another active address is kept and listed so the
// Super Admin can look at them (and suspend or deactivate one by hand from the customer page if wanted).
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { apiGet } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';

export default function GeoDeactivationPreview({ lang, nodeId, chosen = [], onChange = () => {} }) {
  const t = messages[lang];
  const [state, setState] = useState({ phase: 'loading' });

  useEffect(() => {
    let live = true;
    apiGet(`/admin/geo/nodes/${encodeURIComponent(nodeId)}/deactivation-preview`).then((res) => {
      if (!live) return;
      setState(res.ok && res.data ? { phase: 'ready', data: res.data } : { phase: 'failed' });
    });
    return () => {
      live = false;
    };
  }, [nodeId]);

  if (state.phase === 'loading') return <p role="status">{t.gdp_loading}</p>;
  if (state.phase === 'failed') return <p role="alert">{t.gdp_failed}</p>;
  const d = state.data;
  return (
    <section aria-labelledby="gdp-title" className="panel">
      <h3 id="gdp-title">{t.gdp_title}</h3>
      <ul>
        <li>{t.gdp_toDeactivate.replace('{n}', String(d.toDeactivate))}</li>
        <li>{t.gdp_kept.replace('{n}', String(d.keptWithOtherAddress))}</li>
        {d.notActive > 0 && <li>{t.gdp_notActive.replace('{n}', String(d.notActive))}</li>}
      </ul>
      {d.pendingOrders && <p role="alert">{t.gdp_pending}</p>}
      {d.tooMany && <p role="alert">{t.gdp_tooMany}</p>}
      {d.keptCustomers.length > 0 && (
        <>
          <p>{t.gdp_keptHelp}</p>
          {chosen.length > 0 && <p role="status">{t.gdp_chosen.replace('{n}', String(chosen.length))}</p>}
          <ul>
            {d.keptCustomers.map((c) => (
              <li key={c.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={chosen.includes(c.id)}
                    onChange={(e) => onChange(e.target.checked ? [...chosen, c.id] : chosen.filter((x) => x !== c.id))}
                  />{' '}
                  {t.gdp_alsoDeactivate}
                </label>{' '}
                <Link href={`/portal/customers/${encodeURIComponent(c.id)}`}>{c.fullName || c.id}</Link>{' '}
                {t.gdp_otherAddresses.replace('{n}', String(c.otherAddresses))}
              </li>
            ))}
          </ul>
          {d.keptWithOtherAddress > d.keptCustomers.length && (
            <p>{t.gdp_more.replace('{n}', String(d.keptWithOtherAddress - d.keptCustomers.length))}</p>
          )}
        </>
      )}
    </section>
  );
}
