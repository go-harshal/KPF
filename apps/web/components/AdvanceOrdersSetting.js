'use client';
// Whether customers may ask for a collection date in advance, and how far ahead (PRD 3.2, 12.5; D-0326). Off until the Super Admin
// switches it on. The date a customer asks for is a wish: staff still set the collection date on the order.
import { useEffect, useRef, useState } from 'react';
import { apiGet } from '../lib/api-client.js';
import { checkAdvanceForm, MAX_MESSAGE } from '../lib/contact-rules.js';
import { messages } from '../lib/i18n.js';
import useSettingSave from './use-setting-save.js';

const KEY = '/admin/settings/ADVANCE_ORDERS';
const toForm = (value, etag) => ({
  enabled: value?.enabled ?? false,
  days: value ? String(value.maxDaysAhead) : '',
  en: value?.note?.en ?? '',
  hi: value?.note?.hi ?? '',
  etag,
});

export default function AdvanceOrdersSetting({ lang }) {
  const t = messages[lang];
  const { save, panel } = useSettingSave(lang);
  const [form, setForm] = useState(undefined); // undefined = loading, false = could not be read
  const [note, setNote] = useState(''); // '' | saved | days | message | changed | cancelled | failed
  const [busy, setBusy] = useState(false);
  const said = useRef(null);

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

  async function submit(e) {
    e.preventDefault();
    const checked = checkAdvanceForm(form);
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
      <form method="post" className="panel" onSubmit={submit} noValidate aria-labelledby="ao-h">
        <h2 id="ao-h">{t.ao_title}</h2>
        <p>{t.ao_help}</p>
        <label className="check">
          <input type="checkbox" checked={form.enabled} onChange={(e) => change({ enabled: e.target.checked })} />
          {t.ao_enabled}
        </label>
        <label>
          {t.ao_days}
          <input type="number" min="1" max="60" inputMode="numeric" value={form.days} onChange={(e) => change({ days: e.target.value })} />
        </label>
        <label>
          {t.ao_note_en}
          <input type="text" value={form.en} maxLength={MAX_MESSAGE} onChange={(e) => change({ en: e.target.value })} />
        </label>
        <label>
          {t.ao_note_hi}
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
          {note && t[`ao_msg_${note}`]}
        </p>
      </form>
      {panel}
    </>
  );
}
