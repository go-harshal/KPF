'use client';
// The switch for viewing a customer's statements together (PRD 14.3; D-0293), for the Super Admin. Off until switched on.
import { useEffect, useRef, useState } from 'react';
import { apiGet } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import useSettingSave from './use-setting-save.js';

const KEY = '/admin/settings/CONSOLIDATED_STATEMENT';

export default function ConsolidatedSetting({ lang }) {
  const t = messages[lang];
  const { save, panel } = useSettingSave(lang);
  const [saved, setSaved] = useState(undefined); // undefined = loading, false = could not be read
  const [note, setNote] = useState(''); // '' | saved | changed | cancelled | failed
  const [busy, setBusy] = useState(false);
  const said = useRef(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await apiGet(KEY);
      if (!live) return;
      if (res.ok) setSaved({ enabled: res.data.value.enabled === true, etag: res.etag });
      else setSaved(res.status === 404 ? { enabled: false } : false);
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
    const enabled = new FormData(e.currentTarget).get('enabled') === 'on';
    setBusy(true);
    const res = await save(KEY, { value: { enabled } }, saved?.etag);
    setBusy(false);
    if (res.ok) {
      setSaved({ enabled: res.data.value.enabled === true, etag: res.etag });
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
      <form method="post" className="panel" onSubmit={submit} noValidate key={saved.etag ?? 'new'} aria-labelledby="cv-h">
        <h2 id="cv-h">{t.cv_title}</h2>
        <p>{t.cv_help}</p>
        <label className="check">
          <input type="checkbox" name="enabled" defaultChecked={saved.enabled} />
          {t.cv_enabled}
        </label>
        <button type="submit" disabled={busy} aria-disabled={busy}>
          {t.set_save}
        </button>
        <p
          role={note === 'saved' ? 'status' : 'alert'}
          ref={said}
          tabIndex={-1}
          className={note && note !== 'saved' ? 'form-error' : 'table-note'}
        >
          {note && t[`cv_msg_${note}`]}
        </p>
      </form>
      {panel}
    </>
  );
}
