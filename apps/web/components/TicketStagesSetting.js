'use client';
// The stages staff can give an open ticket (PRD 18.3; D-0328), such as "In progress". Two lists: those the customer is shown and
// those only staff see. None until the Super Admin saves them.
import { useEffect, useRef, useState } from 'react';
import { apiGet } from '../lib/api-client.js';
import { checkStagesForm, stagesText } from '../lib/contact-rules.js';
import { messages } from '../lib/i18n.js';
import useSettingSave from './use-setting-save.js';

const KEY = '/admin/settings/TICKET_STAGES';
const toForm = (stages, etag) => ({ shown: stagesText(stages, true), internal: stagesText(stages, false), etag });

export default function TicketStagesSetting({ lang }) {
  const t = messages[lang];
  const { save, panel } = useSettingSave(lang);
  const [saved, setSaved] = useState(undefined); // undefined = loading, false = could not be read
  const [note, setNote] = useState(''); // '' | saved | list | changed | cancelled | failed
  const [busy, setBusy] = useState(false);
  const said = useRef(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await apiGet(KEY);
      if (!live) return;
      if (res.ok) setSaved(toForm(res.data.value.stages, res.etag));
      else setSaved(res.status === 404 ? toForm([]) : false);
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
    const data = new FormData(e.currentTarget);
    const checked = checkStagesForm(data.get('shown'), data.get('internal'));
    if (!checked.ok) return setNote('list');
    setBusy(true);
    const res = await save(KEY, { value: checked.value }, saved?.etag);
    setBusy(false);
    if (res.ok) {
      setSaved(toForm(res.data.value.stages, res.etag));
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
      <form method="post" className="panel" onSubmit={submit} noValidate key={saved.etag ?? 'new'} aria-labelledby="ts-h">
        <h2 id="ts-h">{t.ts_title}</h2>
        <p>{t.ts_help}</p>
        <label>
          {t.ts_shown}
          <textarea name="shown" rows={4} defaultValue={saved.shown} />
        </label>
        <label>
          {t.ts_internal}
          <textarea name="internal" rows={4} defaultValue={saved.internal} />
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
          {note && t[`ts_msg_${note}`]}
        </p>
      </form>
      {panel}
    </>
  );
}
