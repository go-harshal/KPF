'use client';
// What an Assistant Manager does not see of customers' personal details (PRD 6.3, 6.4), chosen by the Super Admin. The server does the
// hiding; this screen only saves the choice, and saving asks for a fresh authenticator code.
import { useEffect, useRef, useState } from 'react';
import { apiGet, apiSend } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import useStepUp from './use-step-up.js';

const KEY = '/admin/settings/AM_MASKING';
const FIELDS = ['MOBILE', 'EMAIL', 'ADDRESS', 'GSTIN'];

export default function MaskingSetting({ lang }) {
  const t = messages[lang];
  const [saved, setSaved] = useState(undefined); // undefined = loading, false = could not be read
  const [note, setNote] = useState(''); // '' | saved | changed | cancelled | failed
  const [busy, setBusy] = useState(false);
  const said = useRef(null);
  const { guard, panel } = useStepUp(lang);

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await apiGet(KEY);
      if (!live) return;
      if (res.ok) setSaved({ fields: res.data.value.fields, etag: res.etag });
      else setSaved(res.status === 404 ? { fields: [] } : false);
    })();
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (note && note !== 'saved') said.current?.focus();
  }, [note]);

  function submit(e) {
    e.preventDefault();
    const fields = new FormData(e.currentTarget).getAll('fields');
    setBusy(true);
    setNote('');
    guard(
      () => apiSend('PATCH', KEY, { value: { fields } }, { ifMatch: saved?.etag }),
      (res) => {
        setBusy(false);
        if (res.ok) {
          setSaved({ fields: res.data.value.fields, etag: res.etag });
          return setNote('saved');
        }
        if (res.code === 'STEP_UP_CANCELLED') return setNote('cancelled');
        return setNote(res.status === 412 || res.status === 409 ? 'changed' : 'failed');
      },
    );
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
      <form method="post" className="panel" onSubmit={submit} noValidate key={saved.etag ?? 'new'} aria-labelledby="msk-h">
        <h2 id="msk-h">{t.msk_title}</h2>
        <p>{t.msk_help}</p>
        <fieldset>
          <legend>{t.msk_hide}</legend>
          {FIELDS.map((f) => (
            <label key={f} className="check">
              <input type="checkbox" name="fields" value={f} defaultChecked={saved.fields.includes(f)} />
              {t[`msk_${f}`]}
            </label>
          ))}
        </fieldset>
        <button type="submit" disabled={busy} aria-disabled={busy}>
          {t.set_save}
        </button>
        <p
          role={note === 'saved' ? 'status' : 'alert'}
          ref={said}
          tabIndex={-1}
          className={note && note !== 'saved' ? 'form-error' : 'table-note'}
        >
          {note && t[`msk_msg_${note}`]}
        </p>
      </form>
      {panel}
    </>
  );
}
