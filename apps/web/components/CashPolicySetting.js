'use client';
// How cash receipts are numbered and who approves collected cash (PRD 13.3; D-0340), for the Super Admin and General Manager.
import { useEffect, useRef, useState } from 'react';
import { apiGet } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import useSettingSave from './use-setting-save.js';

const KEY = '/admin/settings/CASH_POLICY';
const DEFAULTS = { approvers: 'ANY', receiptNumbering: 'BOOK', prefix: '' };

export default function CashPolicySetting({ lang }) {
  const t = messages[lang];
  const { save, panel } = useSettingSave(lang);
  const [saved, setSaved] = useState(undefined); // undefined = loading, false = could not be read
  const [note, setNote] = useState(''); // '' | saved | invalid | changed | cancelled | failed
  const [busy, setBusy] = useState(false);
  const said = useRef(null);

  useEffect(() => {
    let live = true;
    (async () => {
      const res = await apiGet(KEY);
      if (!live) return;
      if (res.ok) setSaved({ ...DEFAULTS, ...res.data.value, etag: res.etag });
      else setSaved(res.status === 404 ? { ...DEFAULTS } : false);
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
    const value = {
      approvers: form.get('approvers'),
      receiptNumbering: form.get('receiptNumbering'),
      prefix: String(form.get('prefix') ?? '').trim(),
    };
    setBusy(true);
    const res = await save(KEY, { value }, saved?.etag);
    setBusy(false);
    if (res.ok) {
      setSaved({ ...DEFAULTS, ...res.data.value, etag: res.etag });
      return setNote('saved');
    }
    if (res.code === 'STEP_UP_CANCELLED') return setNote('cancelled');
    if (res.status === 422) return setNote('invalid');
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
      <form method="post" className="panel" onSubmit={submit} noValidate key={saved.etag ?? 'new'} aria-labelledby="cp-h">
        <h2 id="cp-h">{t.cp_title}</h2>
        <p>{t.cp_help}</p>
        <label>
          {t.cp_numbering}
          <select name="receiptNumbering" defaultValue={saved.receiptNumbering}>
            <option value="BOOK">{t.cp_book}</option>
            <option value="AUTO">{t.cp_auto}</option>
          </select>
        </label>
        <label>
          {t.cp_prefix}
          <input name="prefix" maxLength={8} autoComplete="off" defaultValue={saved.prefix} />
        </label>
        <label>
          {t.cp_approvers}
          <select name="approvers" defaultValue={saved.approvers}>
            <option value="ANY">{t.cp_any}</option>
            <option value="SUPER_ADMIN">{t.cp_sa}</option>
            <option value="GENERAL_MANAGER">{t.cp_gm}</option>
          </select>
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
          {note && t[`cp_msg_${note}`]}
        </p>
      </form>
      {panel}
    </>
  );
}
