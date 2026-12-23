'use client';
// Give this customer a published offer from their own page (PRD 15.1: Marketing assigns offers "from the customer profile"). The API
// limits a Marketing user to their own customers, and a customer who already holds the offer is not given it twice.
import { useEffect, useRef, useState } from 'react';
import { apiSend } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import { loadAll } from '../lib/lookups.js';
import { failureText, reasonText } from './CatalogueUi.js';
import { textIn } from './ProductsList.js';

const newKey = () =>
  globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}-kpf`;

export default function CustomerOffers({ lang, customerId }) {
  const t = messages[lang];
  const [offers, setOffers] = useState(null); // null while loading
  const [picked, setPicked] = useState('');
  const [note, setNote] = useState({ kind: '', text: '' });
  const [busy, setBusy] = useState(false);
  const attempt = useRef({ offer: '', key: '' });

  useEffect(() => {
    let live = true;
    (async () => {
      const all = await loadAll('/admin/coupons', { status: 'PUBLISHED' });
      const now = Date.now();
      if (live) setOffers(all.items.filter((c) => !c.validUntil || Date.parse(c.validUntil) > now));
    })();
    return () => {
      live = false;
    };
  }, []);

  async function give(e) {
    e.preventDefault();
    if (!picked) return setNote({ kind: 'problem', text: t.cuof_pick });
    if (attempt.current.offer !== picked) attempt.current = { offer: picked, key: newKey() };
    setBusy(true);
    const res = await apiSend(
      'POST',
      `/admin/coupons/${encodeURIComponent(picked)}/assign`,
      { couponId: picked, customerIds: [customerId] },
      { idempotencyKey: attempt.current.key },
    );
    setBusy(false);
    if (res.ok) {
      attempt.current = { offer: '', key: '' };
      setPicked('');
      return setNote({ kind: 'done', text: t.cuof_given });
    }
    const why = res.status === 422 && res.errors?.length > 0 ? res.errors.map((x) => reasonText(t, x.message)).join(' ') : '';
    setNote({ kind: 'problem', text: why || failureText(t, res) });
  }

  return (
    <form method="post" className="panel" onSubmit={give} noValidate aria-labelledby="cuof-h">
      <h2 id="cuof-h">{t.cuof_title}</h2>
      {offers === null && <p role="status">{t.users_loading}</p>}
      {offers?.length === 0 && <p className="table-note">{t.cuof_none}</p>}
      {offers?.length > 0 && (
        <>
          <label>
            {t.cuof_offer}
            <select
              value={picked}
              onChange={(e) => {
                setPicked(e.target.value);
                setNote({ kind: '', text: '' });
              }}
            >
              <option value="">{t.sr_choose}</option>
              {offers.map((c) => (
                <option key={c.id} value={c.id}>
                  {textIn(c.name, lang)} ({c.code})
                </option>
              ))}
            </select>
          </label>
          <div className="actions">
            <button type="submit" disabled={busy} aria-disabled={busy}>
              {busy ? t.users_loading : t.cuof_give}
            </button>
          </div>
        </>
      )}
      <p role={note.kind === 'problem' ? 'alert' : 'status'} className={note.kind === 'problem' ? 'form-error' : 'table-note'}>
        {note.text}
      </p>
    </form>
  );
}
