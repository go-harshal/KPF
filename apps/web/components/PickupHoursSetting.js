'use client';
// When orders can be collected (PRD 12.5), set by the Super Admin. Customers are shown 10:00 to 18:00 (PRD 3.1) until it is saved.
import { useEffect, useRef, useState } from 'react';
import { apiGet } from '../lib/api-client.js';
import { checkHoursForm } from '../lib/contact-rules.js';
import { messages } from '../lib/i18n.js';
import useSettingSave from './use-setting-save.js';

const KEY = '/admin/settings/PICKUP_HOURS';

export default function PickupHoursSetting({ lang }) {
  const t = messages[lang];
  const { save, panel } = useSettingSave(lang);
  const [saved, setSaved] = useState(undefined); // undefined = loading, null = never saved, false = could not be read
  const [note, setNote] = useState(''); // '' | saved | hours | cutoff | changed | cancelled | failed
  const [busy, setBusy] = useState(false);
  const said = useRef(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await apiGet(KEY);
      if (!live) return;
      if (res.ok) setSaved({ ...res.data.value, etag: res.etag });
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
    const checked = checkHoursForm({ opens: f.get('opens'), closes: f.get('closes'), sameDayCutoff: f.get('cutoff') });
    if (!checked.ok) return setNote(checked.problem);
    setBusy(true);
    const res = await save(KEY, { value: checked.value }, saved?.etag);
    setBusy(false);
    if (res.ok) {
      setSaved({ ...res.data.value, etag: res.etag });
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
      <form method="post" className="panel" onSubmit={submit} noValidate key={saved?.etag ?? 'new'} aria-labelledby="pk-h">
        <h2 id="pk-h">{t.pk_title}</h2>
        <p>{t.pk_help}</p>
        <label>
          {t.pk_opens}
          <input name="opens" type="time" defaultValue={saved?.opens ?? '10:00'} />
        </label>
        <label>
          {t.pk_closes}
          <input name="closes" type="time" defaultValue={saved?.closes ?? '18:00'} />
        </label>
        <label>
          {t.pk_cutoff}
          <input name="cutoff" type="time" defaultValue={saved?.sameDayCutoff ?? ''} />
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
          {note && t[`pk_msg_${note}`]}
        </p>
      </form>
      {panel}
    </>
  );
}
