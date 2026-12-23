'use client';
// The two brand colours of the website and the app (PRD 17.2; D-0319), for the Super Admin. The service works out every shade and
// refuses a colour that would make text hard to read.
import { useEffect, useRef, useState } from 'react';
import { brandPalette, colourOf } from '@kpf/shared/brand-colours';
import { apiGet } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import useSettingSave from './use-setting-save.js';

const KEY = '/admin/settings/BRAND_COLOURS';
const BUILT_IN = Object.freeze({ primary: '#1F4D40', accent: '#C27A35' });

export default function BrandColoursSetting({ lang }) {
  const t = messages[lang];
  const { save, panel } = useSettingSave(lang);
  const [saved, setSaved] = useState(undefined); // undefined = loading, false = could not be read
  const [picked, setPicked] = useState(BUILT_IN);
  const [note, setNote] = useState(''); // '' | saved | removed | changed | cancelled | failed | a refusal code
  const [busy, setBusy] = useState(false);
  const said = useRef(null);

  const show = (value, etag) => {
    setSaved({ chosen: Boolean(value?.primary), etag });
    setPicked(value?.primary ? { primary: value.primary, accent: value.accent } : BUILT_IN);
  };

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await apiGet(KEY);
      if (!live) return;
      if (res.ok) show(res.data.value, res.etag);
      else if (res.status === 404) show(null);
      else setSaved(false);
    })();
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (note && !['saved', 'removed'].includes(note)) said.current?.focus();
  }, [note]);

  async function send(value, done) {
    setBusy(true);
    const res = await save(KEY, { value }, saved?.etag);
    setBusy(false);
    if (res.ok) {
      show(res.data.value, res.etag);
      // the page reads the colours when it is built, so it is loaded again to show them
      setNote(done);
      return window.location.reload();
    }
    if (res.code === 'STEP_UP_CANCELLED') return setNote('cancelled');
    if (res.status === 422) return setNote(res.errors?.[0]?.message ?? 'failed');
    return setNote(res.status === 412 || res.status === 409 ? 'changed' : 'failed');
  }

  function submit(e) {
    e.preventDefault();
    // the same rule the service applies, so a refusal is shown without asking for a code first
    const made = brandPalette(picked);
    if (!made.ok) return setNote(`${made.field.toUpperCase()}_${made.code}`);
    return send({ primary: colourOf(picked.primary), accent: colourOf(picked.accent) }, 'saved');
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
  const good = ['saved', 'removed'].includes(note);
  return (
    <>
      <form method="post" className="panel" onSubmit={submit} noValidate aria-labelledby="bc-h">
        <h2 id="bc-h">{t.bc_title}</h2>
        <p>{t.bc_help}</p>
        {['primary', 'accent'].map((name) => (
          <label key={name}>
            {t[`bc_${name}`]}
            <input
              type="color"
              name={name}
              value={picked[name].toLowerCase()}
              onChange={(e) => {
                setPicked((p) => ({ ...p, [name]: e.target.value.toUpperCase() }));
                setNote('');
              }}
              disabled={busy}
            />
            <code>{picked[name]}</code>
          </label>
        ))}
        <div className="actions">
          <button type="submit" disabled={busy} aria-disabled={busy}>
            {t.bc_save}
          </button>
          {saved.chosen && (
            <button
              type="button"
              className="button--quiet"
              disabled={busy}
              onClick={() => send({ primary: null, accent: null }, 'removed')}
            >
              {t.bc_builtin}
            </button>
          )}
        </div>
        <p role={note && !good ? 'alert' : 'status'} ref={said} tabIndex={-1} className={note && !good ? 'form-error' : 'table-note'}>
          {note && (t[`bc_msg_${note}`] ?? t.bc_msg_failed)}
        </p>
      </form>
      {panel}
    </>
  );
}
