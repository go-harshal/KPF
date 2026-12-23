'use client';
// Settings (screen A25), so far one setting: the low-stock threshold. One number for all stock, in whole units of each product
// (the owner's answer, 2026-12-10). The first save creates it; later saves send the version read with it (If-Match).
import { useEffect, useRef, useState } from 'react';
import { apiGet, formatWhen } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import useSettingSave from './use-setting-save.js';

const KEY = '/admin/settings/LOW_STOCK_THRESHOLD';

export default function SettingsForm({ lang }) {
  const t = messages[lang];
  const { save, panel } = useSettingSave(lang);
  const [state, setState] = useState('loading'); // loading | ready | denied | failed
  const [saved, setSaved] = useState(null); // { quantity, etag, updatedAt } or null when never saved
  const [message, setMessage] = useState(''); // '' | saved | invalid | changed | cancelled | failed
  const [busy, setBusy] = useState(false);
  const input = useRef(null);
  const note = useRef(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await apiGet(KEY);
      if (!live) return;
      if (res.ok) setSaved({ quantity: res.data.value.quantity, etag: res.etag, updatedAt: res.data.updatedAt });
      else if (res.status !== 404) {
        setState(res.status === 403 ? 'denied' : 'failed');
        return;
      }
      setState('ready');
    })();
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (message && message !== 'saved') note.current?.focus();
  }, [message]);

  async function submit(e) {
    e.preventDefault();
    const text = input.current.value.trim();
    if (!/^\d{1,7}$/.test(text) || Number(text) > 1_000_000) {
      setMessage('invalid');
      return;
    }
    setBusy(true);
    const res = await save(KEY, { value: { quantity: Number(text) } }, saved?.etag);
    setBusy(false);
    if (res.ok) {
      setSaved({ quantity: res.data.value.quantity, etag: res.etag, updatedAt: res.data.updatedAt });
      setMessage('saved');
    } else if (res.code === 'STEP_UP_CANCELLED') setMessage('cancelled');
    else setMessage(res.status === 412 || res.status === 409 ? 'changed' : res.status === 422 ? 'invalid' : 'failed');
  }

  return (
    <section aria-labelledby="settings-h">
      <h1 id="settings-h">{t.set_title}</h1>
      <p>{t.set_intro}</p>
      {state === 'loading' && (
        <p role="status" className="card-loading">
          {t.users_loading}
        </p>
      )}
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.set_denied}
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="form-error">
          {t.errDown}
        </p>
      )}
      {state === 'ready' && (
        <form method="post" className="panel" onSubmit={submit} noValidate>
          <h2>{t.set_lowStock}</h2>
          <p>{t.set_lowStockHelp}</p>
          <label>
            {t.set_lowStockLabel}
            <input
              key={saved?.etag ?? 'new'}
              ref={input}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              defaultValue={saved ? String(saved.quantity) : ''}
              aria-describedby="set-state"
            />
          </label>
          <p id="set-state" className="table-note">
            {saved ? `${t.set_current}: ${saved.quantity} (${formatWhen(saved.updatedAt, lang)})` : t.set_notSet}
          </p>
          <button type="submit" disabled={busy} aria-disabled={busy}>
            {t.set_save}
          </button>
          <p
            role={message === 'saved' ? 'status' : 'alert'}
            ref={note}
            tabIndex={-1}
            className={message && message !== 'saved' ? 'form-error' : 'table-note'}
          >
            {message && t[`set_msg_${message}`]}
          </p>
        </form>
      )}
      {panel}
    </section>
  );
}
