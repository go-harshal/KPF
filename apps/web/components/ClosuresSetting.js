'use client';
// Days the farm is closed (PRD 3.2), set by the Super Admin, with a line shown to customers. Orders can still be submitted.
import { useEffect, useRef, useState } from 'react';
import { apiGet } from '../lib/api-client.js';
import { checkClosuresForm, MAX_MESSAGE } from '../lib/contact-rules.js';
import { messages } from '../lib/i18n.js';
import useSettingSave from './use-setting-save.js';

const KEY = '/admin/settings/FARM_CLOSURES';

export default function ClosuresSetting({ lang }) {
  const t = messages[lang];
  const { save, panel } = useSettingSave(lang);
  const [form, setForm] = useState(undefined); // undefined = loading, false = could not be read
  const [day, setDay] = useState('');
  const [note, setNote] = useState(''); // '' | saved | date | message | changed | cancelled | failed
  const [busy, setBusy] = useState(false);
  const said = useRef(null);
  const toForm = (value, etag) => ({ dates: value?.dates ?? [], en: value?.note?.en ?? '', hi: value?.note?.hi ?? '', etag });

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await apiGet(KEY);
      if (!live) return;
      if (res.ok) setForm(toForm(res.data.value, res.etag));
      else setForm(res.status === 404 ? toForm(null) : false);
    })();
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    if (note && note !== 'saved') said.current?.focus();
  }, [note]);

  const change = (patch) => {
    setForm((f) => ({ ...f, ...patch }));
    setNote('');
  };
  function add() {
    if (!day) return setNote('date');
    change({ dates: [...new Set([...form.dates, day])].sort() });
    setDay('');
  }

  async function submit(e) {
    e.preventDefault();
    const checked = checkClosuresForm(form);
    if (!checked.ok) return setNote(checked.problem);
    setBusy(true);
    const res = await save(KEY, { value: checked.value }, form.etag);
    setBusy(false);
    if (res.ok) {
      setForm(toForm(res.data.value, res.etag));
      return setNote('saved');
    }
    if (res.code === 'STEP_UP_CANCELLED') return setNote('cancelled');
    return setNote(res.status === 412 || res.status === 409 ? 'changed' : 'failed');
  }

  if (form === undefined)
    return (
      <p role="status" className="card-loading">
        {t.users_loading}
      </p>
    );
  if (form === false)
    return (
      <p role="alert" className="form-error">
        {t.errDown}
      </p>
    );
  return (
    <>
      <form method="post" className="panel" onSubmit={submit} noValidate aria-labelledby="cl-h">
        <h2 id="cl-h">{t.cl_title}</h2>
        <p>{t.cl_help}</p>
        <label>
          {t.cl_day}
          <input type="date" value={day} onChange={(e) => setDay(e.target.value)} />
        </label>
        <button type="button" className="button--quiet" onClick={add}>
          {t.cl_add}
        </button>
        {form.dates.length === 0 ? (
          <p className="table-note">{t.cl_none}</p>
        ) : (
          <ul className="reasons">
            {form.dates.map((d) => (
              <li key={d}>
                {d}{' '}
                <button type="button" className="button--quiet" onClick={() => change({ dates: form.dates.filter((x) => x !== d) })}>
                  {t.cl_remove.replace('{day}', d)}
                </button>
              </li>
            ))}
          </ul>
        )}
        <label>
          {t.cl_note_en}
          <input type="text" value={form.en} maxLength={MAX_MESSAGE} onChange={(e) => change({ en: e.target.value })} />
        </label>
        <label>
          {t.cl_note_hi}
          <input type="text" lang="hi" value={form.hi} maxLength={MAX_MESSAGE} onChange={(e) => change({ hi: e.target.value })} />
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
          {note && t[`cl_msg_${note}`]}
        </p>
      </form>
      {panel}
    </>
  );
}
