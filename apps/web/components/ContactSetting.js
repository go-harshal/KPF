'use client';
// The WhatsApp button's destination (PRD 17.4), set by the Super Admin. Until a number is saved the app shows no button.
import { useEffect, useRef, useState } from 'react';
import { apiGet, formatWhen } from '../lib/api-client.js';
import { MAX_MESSAGE, checkContactForm } from '../lib/contact-rules.js';
import { messages } from '../lib/i18n.js';
import useSettingSave from './use-setting-save.js';

const KEY = '/admin/settings/WHATSAPP_CONTACT';

export default function ContactSetting({ lang }) {
  const t = messages[lang];
  const { save, panel } = useSettingSave(lang);
  const [saved, setSaved] = useState(undefined); // undefined = loading, null = never saved, false = could not be read
  const [note, setNote] = useState(''); // '' | saved | number | message | changed | cancelled | failed
  const [busy, setBusy] = useState(false);
  const said = useRef(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await apiGet(KEY);
      if (!live) return;
      if (res.ok) setSaved({ ...res.data.value, etag: res.etag, updatedAt: res.data.updatedAt });
      else setSaved(res.status === 404 ? null : false);
    })();
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (note && note !== 'saved') said.current?.focus();
  }, [note]);

  async function submit(e) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const checked = checkContactForm({ number: f.get('number'), en: f.get('en'), hi: f.get('hi') });
    if (!checked.ok) return setNote(checked.problem);
    setBusy(true);
    const res = await save(KEY, { value: checked.value }, saved?.etag);
    setBusy(false);
    if (res.ok) {
      setSaved({ ...res.data.value, etag: res.etag, updatedAt: res.data.updatedAt });
      return setNote('saved');
    }
    if (res.code === 'STEP_UP_CANCELLED') return setNote('cancelled');
    return setNote(res.status === 412 || res.status === 409 ? 'changed' : 'failed');
  }

  if (saved === undefined)
    return (
      <p role="status" className="card-loading">
        {t.users_loading}
      </p>
    );
  if (saved === false)
    return (
      <p role="alert" className="form-error">
        {t.errDown}
      </p>
    );
  return (
    <>
      <form method="post" className="panel" onSubmit={submit} noValidate key={saved?.etag ?? 'new'} aria-labelledby="wa-h">
        <h2 id="wa-h">{t.wa_title}</h2>
        <p>{t.wa_help}</p>
        <label>
          {t.wa_number}
          <input name="number" type="tel" autoComplete="off" maxLength={20} defaultValue={saved?.number ?? ''} />
        </label>
        <label>
          {t.wa_en}
          <input name="en" type="text" maxLength={MAX_MESSAGE} defaultValue={saved?.message?.en ?? ''} />
        </label>
        <label>
          {t.wa_hi}
          <input name="hi" type="text" lang="hi" maxLength={MAX_MESSAGE} defaultValue={saved?.message?.hi ?? ''} />
        </label>
        <p className="table-note">{saved ? `${t.set_current}: ${saved.number} (${formatWhen(saved.updatedAt, lang)})` : t.wa_notSet}</p>
        <button type="submit" disabled={busy} aria-disabled={busy}>
          {t.set_save}
        </button>
        <p
          role={note === 'saved' ? 'status' : 'alert'}
          ref={said}
          tabIndex={-1}
          className={note && note !== 'saved' ? 'form-error' : 'table-note'}
        >
          {note && t[`wa_msg_${note}`]}
        </p>
      </form>
      {panel}
    </>
  );
}
