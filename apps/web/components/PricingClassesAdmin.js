'use client';
// Pricing classes (next to the price rules, screen A10): the list, create and edit. A class has a code that never changes, a name in
// both languages, an optional description and a status (active or switched off). Every edit carries the version read with the list
// (If-Match); someone else changing it first gives a "changed" message. There is no delete: a class is switched off instead.
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, query } from '../lib/api-client.js';
import { quoted } from '../lib/catalogue-form.js';
import { messages } from '../lib/i18n.js';
import { checkClassForm, classServerProblems, classToForm, emptyClass } from '../lib/price-form.js';
import { Field, FormProblems, failureText, forField } from './CatalogueUi.js';
import { PricingNav } from './PricingUi.js';
import { textIn } from './ProductsList.js';

const PAGE = 100;
const BOXES = ['code', 'name', 'description', 'status'];

export default function PricingClassesAdmin({ lang, canCreate = false, canWrite = false }) {
  const t = messages[lang];
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | failed
  const [editing, setEditing] = useState(null); // { id | null, version, form }
  const [problems, setProblems] = useState([]);
  const [message, setMessage] = useState(null); // { good, text, stale }
  const [busy, setBusy] = useState(false);
  const note = useRef(null);
  const panel = useRef(null);

  const load = useCallback(async (cursor) => {
    const res = await apiGet(`/admin/pricing/classes${query({ limit: PAGE, cursor })}`);
    if (!res.ok) {
      setState(res.status === 403 ? 'denied' : 'failed');
      return;
    }
    const items = res.page?.items ?? [];
    setRows((prev) => (cursor ? [...prev, ...items] : items));
    setNext(res.page?.nextCursor ?? null);
    setState('ready');
  }, []);

  useEffect(() => {
    // Loading starts the page's data; the state it sets is that data.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(null);
  }, [load]);
  useEffect(() => {
    if (editing) panel.current?.focus();
  }, [editing]);
  useEffect(() => {
    if (message) note.current?.focus();
  }, [message]);

  function openForm(row) {
    setMessage(null);
    setProblems([]);
    setEditing(row ? { id: row.id, version: row.version, form: classToForm(row) } : { id: null, version: null, form: emptyClass() });
  }
  const setField = (name, value) => {
    setEditing((e) => ({ ...e, form: { ...e.form, [name]: value } }));
    setProblems([]);
  };

  async function save(e) {
    e.preventDefault();
    const checked = checkClassForm(editing.form);
    if (!checked.ok) {
      setProblems(checked.problems);
      return;
    }
    setBusy(true);
    setMessage(null);
    const created = editing.id === null;
    const res = created
      ? await apiSend('POST', '/admin/pricing/classes', checked.body)
      : await apiSend('PATCH', `/admin/pricing/classes/${encodeURIComponent(editing.id)}`, checked.body, {
          ifMatch: quoted(editing.version),
        });
    setBusy(false);
    if (res.ok) {
      setMessage({ good: true, text: created ? t.prcc_created : t.prcc_updated });
      setEditing(null);
      await load(null);
      return;
    }
    if (res.status === 422 && res.errors?.length > 0) {
      setProblems(classServerProblems(res.errors));
      return;
    }
    setMessage({ good: false, text: failureText(t, res), stale: res.status === 412 || res.status === 428 });
  }

  return (
    <section aria-labelledby="prcc-h">
      <PricingNav lang={lang} current="classes" />
      <h1 id="prcc-h">{t.prcc_title}</h1>
      <p>{t.prcc_intro}</p>
      {state === 'loading' && <p role="status">{t.cf_loading}</p>}
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.cf_no_access}
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="form-error">
          {t.cf_load_failed}
        </p>
      )}
      <div ref={note} tabIndex={-1} role={message?.good ? 'status' : 'alert'} hidden={!message}>
        {message && <p className={message.good ? '' : 'form-error'}>{message.text}</p>}
        {message?.stale && (
          <button
            type="button"
            className="button--secondary"
            onClick={() => {
              setEditing(null);
              setMessage(null);
              load(null);
            }}
          >
            {t.cf_reload}
          </button>
        )}
      </div>
      {state === 'ready' && canCreate && !editing && (
        <div className="actions">
          <button type="button" onClick={() => openForm(null)}>
            {t.prcc_new}
          </button>
        </div>
      )}

      {editing && (
        <form method="post" className="panel" onSubmit={save} noValidate>
          <h2 ref={panel} tabIndex={-1}>
            {editing.id === null ? t.prcc_new_title : t.prcc_edit_title}
          </h2>
          <div className="form-grid form-grid--2">
            <Field
              id="prcc-code"
              label={t.prcc_f_code}
              hint={editing.id === null ? t.prcc_f_code_hint : undefined}
              problems={forField(problems, 'code')}
              t={t}
            >
              {(a) => (
                <input
                  {...a}
                  type="text"
                  maxLength={40}
                  value={editing.form.code}
                  disabled={editing.id !== null}
                  onChange={(e) => setField('code', e.target.value)}
                />
              )}
            </Field>
            <Field id="prcc-status" label={t.prcc_f_status} problems={forField(problems, 'status')} t={t}>
              {(a) => (
                <select {...a} value={editing.form.status} onChange={(e) => setField('status', e.target.value)}>
                  <option value="ACTIVE">{t.prcc_status_ACTIVE}</option>
                  <option value="INACTIVE">{t.prcc_status_INACTIVE}</option>
                </select>
              )}
            </Field>
            <Field id="prcc-name-en" label={t.prcc_f_name_en} problems={forField(problems, 'name')} t={t}>
              {(a) => (
                <input
                  {...a}
                  type="text"
                  maxLength={200}
                  value={editing.form.nameEn}
                  onChange={(e) => setField('nameEn', e.target.value)}
                />
              )}
            </Field>
            <div className="field">
              <label htmlFor="prcc-name-hi">{t.prcc_f_name_hi}</label>
              <input
                id="prcc-name-hi"
                type="text"
                lang="hi"
                maxLength={200}
                value={editing.form.nameHi}
                onChange={(e) => setField('nameHi', e.target.value)}
              />
            </div>
            <Field id="prcc-desc-en" label={t.prcc_f_desc_en} problems={forField(problems, 'description')} t={t}>
              {(a) => (
                <textarea
                  {...a}
                  rows={3}
                  maxLength={1000}
                  value={editing.form.descEn}
                  onChange={(e) => setField('descEn', e.target.value)}
                />
              )}
            </Field>
            <div className="field">
              <label htmlFor="prcc-desc-hi">{t.prcc_f_desc_hi}</label>
              <textarea
                id="prcc-desc-hi"
                lang="hi"
                rows={3}
                maxLength={1000}
                value={editing.form.descHi}
                onChange={(e) => setField('descHi', e.target.value)}
              />
            </div>
          </div>
          <FormProblems t={t} problems={problems} boxes={BOXES} />
          <div className="actions">
            <button type="submit" disabled={busy} aria-disabled={busy}>
              {busy ? t.cf_saving : t.cf_save}
            </button>
            <button type="button" className="button--secondary" onClick={() => setEditing(null)}>
              {t.cf_cancel}
            </button>
          </div>
        </form>
      )}

      {state === 'ready' && rows.length === 0 && <p>{t.prcc_none}</p>}
      {rows.length > 0 && (
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.prcc_title}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.prcc_col_code}</th>
                <th scope="col">{t.prcc_col_name}</th>
                <th scope="col">{t.prcc_col_status}</th>
                {canWrite && <th scope="col">{t.prcc_col_actions}</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <th scope="row">{r.code}</th>
                  <td>{textIn(r.name, lang)}</td>
                  <td>{t[`prcc_status_${r.status}`] ?? r.status}</td>
                  {canWrite && (
                    <td>
                      <button type="button" className="button--secondary" onClick={() => openForm(r)} disabled={busy}>
                        {t.prcc_edit}
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {next && (
        <div className="actions">
          <button type="button" className="button--secondary" onClick={() => load(next)}>
            {t.cf_load_more}
          </button>
        </div>
      )}
    </section>
  );
}
