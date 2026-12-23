'use client';
// Units (catalogue masters, next to screen A08): the list, create and edit. A unit is what a product is sold and counted in.
// On an existing unit only the name, the number of decimals and whether it is active can change: the code and the conversion to a base
// unit are fixed once stored (a changed conversion would silently change old quantities). The version read with the list goes in If-Match.
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, query } from '../lib/api-client.js';
import { checkUnitForm, emptyUnit, quoted, serverProblems, unitToForm } from '../lib/catalogue-form.js';
import { messages } from '../lib/i18n.js';
import { CatalogueNav, Field, FormProblems, failureText, forField } from './CatalogueUi.js';
import { textIn } from './ProductsList.js';

const PAGE = 100;
const BOXES = ['code', 'name', 'precision', 'baseUnitCode', 'factor', 'isActive'];

export default function UnitsAdmin({ lang, canWrite = false }) {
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
    const res = await apiGet(`/admin/catalogue/units${query({ limit: PAGE, cursor })}`);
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

  const isNew = editing?.id === null;
  // A base unit is one that has no base of its own; it must be active.
  const bases = rows.filter((r) => !r.baseUnitCode && r.isActive && r.id !== editing?.id);

  function openForm(row) {
    setMessage(null);
    setProblems([]);
    setEditing(row ? { id: row.id, version: row.version, form: unitToForm(row) } : { id: null, version: null, form: emptyUnit() });
  }
  const setField = (name, value) => {
    setEditing((e) => ({ ...e, form: { ...e.form, [name]: value } }));
    setProblems([]);
  };

  async function save(e) {
    e.preventDefault();
    const checked = checkUnitForm(editing.form);
    if (!checked.ok) {
      setProblems(checked.problems);
      return;
    }
    setBusy(true);
    setMessage(null);
    const res = isNew
      ? await apiSend('POST', '/admin/catalogue/units', checked.body)
      : await apiSend('PATCH', `/admin/catalogue/units/${encodeURIComponent(editing.id)}`, checked.body, {
          ifMatch: quoted(editing.version),
        });
    setBusy(false);
    if (res.ok) {
      setMessage({ good: true, text: isNew ? t.unit_created : t.unit_updated });
      setEditing(null);
      await load(null);
    } else if (res.status === 422 && res.errors?.length > 0) setProblems(serverProblems(res.errors));
    else setMessage({ good: false, text: failureText(t, res), stale: res.status === 412 || res.status === 428 });
  }

  return (
    <section aria-labelledby="unit-h">
      <CatalogueNav lang={lang} current="units" />
      <h1 id="unit-h">{t.unit_title}</h1>
      <p>{t.unit_intro}</p>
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
      {state === 'ready' && canWrite && !editing && (
        <div className="actions">
          <button type="button" onClick={() => openForm(null)}>
            {t.unit_new}
          </button>
        </div>
      )}

      {editing && (
        <form method="post" className="panel" onSubmit={save} noValidate>
          <h2 ref={panel} tabIndex={-1}>
            {isNew ? t.unit_new_title : t.unit_edit_title}
          </h2>
          {!isNew && <p>{t.unit_fixed}</p>}
          <div className="form-grid form-grid--2">
            <Field
              id="unit-code"
              label={t.unit_f_code}
              hint={isNew ? t.unit_f_code_hint : undefined}
              problems={forField(problems, 'code')}
              t={t}
            >
              {(a) => (
                <input
                  {...a}
                  type="text"
                  maxLength={20}
                  value={editing.form.code}
                  disabled={!isNew}
                  onChange={(e) => setField('code', e.target.value)}
                />
              )}
            </Field>
            <Field
              id="unit-precision"
              label={t.unit_f_precision}
              hint={t.unit_f_precision_hint}
              problems={forField(problems, 'precision')}
              t={t}
            >
              {(a) => (
                <input
                  {...a}
                  type="text"
                  inputMode="numeric"
                  maxLength={1}
                  value={editing.form.precision}
                  onChange={(e) => setField('precision', e.target.value)}
                />
              )}
            </Field>
            <Field id="unit-name-en" label={t.unit_f_name_en} problems={forField(problems, 'name')} t={t}>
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
              <label htmlFor="unit-name-hi">{t.unit_f_name_hi}</label>
              <input
                id="unit-name-hi"
                type="text"
                lang="hi"
                maxLength={200}
                value={editing.form.nameHi}
                onChange={(e) => setField('nameHi', e.target.value)}
              />
            </div>
            <Field id="unit-base" label={t.unit_f_base} problems={forField(problems, 'baseUnitCode')} t={t}>
              {(a) => (
                <select
                  {...a}
                  value={editing.form.baseUnitCode}
                  disabled={!isNew}
                  onChange={(e) => setField('baseUnitCode', e.target.value)}
                >
                  <option value="">{t.unit_f_base_none}</option>
                  {bases.map((b) => (
                    <option key={b.id} value={b.code}>
                      {b.code} · {textIn(b.name, lang)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field id="unit-factor" label={t.unit_f_factor} hint={t.unit_f_factor_hint} problems={forField(problems, 'factor')} t={t}>
              {(a) => (
                <input
                  {...a}
                  type="text"
                  inputMode="decimal"
                  maxLength={19}
                  value={editing.form.factor}
                  disabled={!isNew}
                  onChange={(e) => setField('factor', e.target.value)}
                />
              )}
            </Field>
          </div>
          <label className="check">
            <input type="checkbox" checked={editing.form.isActive} onChange={(e) => setField('isActive', e.target.checked)} />
            {t.unit_f_active}
          </label>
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

      {state === 'ready' && rows.length === 0 && <p>{t.unit_none}</p>}
      {rows.length > 0 && (
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.unit_title}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.unit_col_code}</th>
                <th scope="col">{t.unit_col_name}</th>
                <th scope="col">{t.unit_col_precision}</th>
                <th scope="col">{t.unit_col_base}</th>
                <th scope="col">{t.unit_col_status}</th>
                {canWrite && <th scope="col">{t.unit_col_actions}</th>}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <th scope="row">{r.code}</th>
                  <td>{textIn(r.name, lang)}</td>
                  <td>{r.precision}</td>
                  <td>{r.baseUnitCode ? `${r.baseUnitCode} × ${r.conversionFactor}` : '-'}</td>
                  <td>{r.isActive ? t.unit_active : t.unit_inactive}</td>
                  {canWrite && (
                    <td>
                      <button type="button" className="button--secondary" onClick={() => openForm(r)}>
                        {t.cf_edit}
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
        <button type="button" className="button--secondary" onClick={() => load(next)}>
          {t.cf_load_more}
        </button>
      )}
    </section>
  );
}
