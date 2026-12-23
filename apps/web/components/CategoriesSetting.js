'use client';
// The categories offered on a new support request (PRD 18.1), set by the Super Admin. Until saved, the built-in four are offered.
import { useEffect, useRef, useState } from 'react';
import { apiGet } from '../lib/api-client.js';
import { categoriesText, checkCategoriesForm } from '../lib/contact-rules.js';
import { messages } from '../lib/i18n.js';
import useSettingSave from './use-setting-save.js';
import { TICKET_CATEGORIES } from '../lib/ticket-create.js';

const KEY = '/admin/settings/TICKET_CATEGORIES';
const BUILT_IN = TICKET_CATEGORIES.map((en) => ({ en }));

export default function CategoriesSetting({ lang }) {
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
      if (res.ok) setSaved({ text: categoriesText(res.data.value.categories), etag: res.etag });
      else setSaved(res.status === 404 ? { text: categoriesText(BUILT_IN) } : false);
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
    const checked = checkCategoriesForm(new FormData(e.currentTarget).get('categories'));
    if (!checked.ok) return setNote('list');
    setBusy(true);
    const res = await save(KEY, { value: checked.value }, saved?.etag);
    setBusy(false);
    if (res.ok) {
      setSaved({ text: categoriesText(res.data.value.categories), etag: res.etag });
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
      <form method="post" className="panel" onSubmit={submit} noValidate key={saved.etag ?? 'new'} aria-labelledby="ct-h">
        <h2 id="ct-h">{t.ct_title}</h2>
        <p>{t.ct_help}</p>
        <label>
          {t.ct_list}
          <textarea name="categories" rows={6} defaultValue={saved.text} />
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
          {note && t[`ct_msg_${note}`]}
        </p>
      </form>
      {panel}
    </>
  );
}
