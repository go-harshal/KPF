'use client';
// Hours in which a support request should get its first answer and be resolved, per priority (PRD 18.3), set by the Super Admin.
// No figure is built in: until something is saved, no ticket is shown as due or overdue (D-0267).
import { useEffect, useRef, useState } from 'react';
import { apiGet } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import useSettingSave from './use-setting-save.js';
import { TARGET_PRIORITIES, checkTargetsForm } from '../lib/ticket-rules.js';

const KEY = '/admin/settings/TICKET_TARGETS';

export default function TargetsSetting({ lang }) {
  const t = messages[lang];
  const { save, panel } = useSettingSave(lang);
  const [saved, setSaved] = useState(undefined); // undefined = loading, false = could not be read
  const [note, setNote] = useState(''); // '' | saved | hours | changed | cancelled | failed
  const [busy, setBusy] = useState(false);
  const said = useRef(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await apiGet(KEY);
      if (!live) return;
      if (res.ok) setSaved({ targets: res.data.value.targets, etag: res.etag });
      else setSaved(res.status === 404 ? { targets: {} } : false);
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
    const form = new FormData(e.currentTarget);
    const checked = checkTargetsForm((name) => form.get(name));
    if (!checked.ok) return setNote('hours');
    setBusy(true);
    const res = await save(KEY, { value: checked.value }, saved?.etag);
    setBusy(false);
    if (res.ok) {
      setSaved({ targets: res.data.value.targets, etag: res.etag });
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
  const field = (priority, name, label) => (
    <label>
      {label}
      <input
        type="number"
        inputMode="numeric"
        min={1}
        max={720}
        name={`${priority}_${name}`}
        defaultValue={saved.targets[priority]?.[name] ?? ''}
      />
    </label>
  );
  return (
    <>
      <form method="post" className="panel" onSubmit={submit} noValidate key={saved.etag ?? 'new'} aria-labelledby="tt-h">
        <h2 id="tt-h">{t.tt_title}</h2>
        <p>{t.tt_help}</p>
        {TARGET_PRIORITIES.map((priority) => (
          <fieldset key={priority}>
            <legend>{t[`tprio_${priority}`]}</legend>
            {field(priority, 'respondHours', t.tt_respond)}
            {field(priority, 'resolveHours', t.tt_resolve)}
          </fieldset>
        ))}
        <button type="submit" disabled={busy} aria-disabled={busy}>
          {t.set_save}
        </button>
        <p
          role={note === 'saved' ? 'status' : 'alert'}
          ref={said}
          tabIndex={-1}
          className={note && note !== 'saved' ? 'form-error' : 'table-note'}
        >
          {note && t[`tt_msg_${note}`]}
        </p>
      </form>
      {panel}
    </>
  );
}
