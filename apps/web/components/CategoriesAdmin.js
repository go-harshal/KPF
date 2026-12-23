'use client';
// Categories (catalogue masters, next to screen A08): the list, create, edit, publish and archive.
// A change to a published category waits until it is published; that, a set time and earlier versions are in CatalogueChanges (D-0275).
// A new category is a DRAFT; customers see it only once it is published. Status moves only by Publish and Archive, never by Edit.
// Every change carries the version read with the list (If-Match); someone else changing it first gives a "changed" message.
// Archiving is Super Admin only and needs a fresh authenticator code (step-up).
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, query } from '../lib/api-client.js';
import { asEdited } from '../lib/catalogue-changes.js';
import { categoryToForm, checkCategoryForm, emptyCategory, quoted, serverProblems } from '../lib/catalogue-form.js';
import { messages } from '../lib/i18n.js';
import CatalogueChanges from './CatalogueChanges.js';
import { CatalogueNav, Field, FormProblems, WaitingMarks, failureText, forField } from './CatalogueUi.js';
import { textIn } from './ProductsList.js';
import useStepUp from './use-step-up.js';

const PAGE = 100;
const BOXES = ['code', 'name', 'description', 'parentId', 'sortOrder'];

export default function CategoriesAdmin({ lang, canWrite = false, canArchive = false, canRestore = false }) {
  const t = messages[lang];
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | failed
  const [editing, setEditing] = useState(null); // { id | null, version, form }
  const [problems, setProblems] = useState([]);
  const [message, setMessage] = useState(null); // { good, text }
  const [archiving, setArchiving] = useState(null); // { row, reason }
  const [shownId, setShownId] = useState(null); // the category whose changes and versions are open
  const [busy, setBusy] = useState(false);
  const note = useRef(null);
  const panel = useRef(null);
  const changes = useRef(null);
  const { guard, panel: stepUp } = useStepUp(lang);

  const load = useCallback(async (cursor) => {
    const res = await apiGet(`/admin/catalogue/categories${query({ limit: PAGE, cursor })}`);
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
    if (editing || archiving) panel.current?.focus();
  }, [editing, archiving]);
  useEffect(() => {
    if (message) note.current?.focus();
  }, [message]);
  useEffect(() => {
    if (shownId) changes.current?.focus();
  }, [shownId]);

  // After an action in the changes panel, only that category is read again, so pages already loaded stay.
  const refresh = useCallback(async (id) => {
    const res = await apiGet(`/admin/catalogue/categories/${encodeURIComponent(id)}`);
    if (res.ok) setRows((prev) => prev.map((r) => (r.id === id ? res.data : r)));
  }, []);

  const nameOf = (id) => {
    const c = rows.find((r) => r.id === id);
    return c ? textIn(c.name, lang) : '-';
  };
  const shown = rows.find((r) => r.id === shownId) ?? null;
  const parents = rows.filter((r) => !r.parentId && r.status !== 'INACTIVE' && r.id !== editing?.id);

  function openForm(row) {
    setMessage(null);
    setProblems([]);
    setArchiving(null);
    setEditing(
      row ? { id: row.id, version: row.version, form: categoryToForm(asEdited(row)) } : { id: null, version: null, form: emptyCategory() },
    );
  }
  const setField = (name, value) => {
    setEditing((e) => ({ ...e, form: { ...e.form, [name]: value } }));
    setProblems([]);
  };

  function report(res, goodText) {
    if (res.ok) {
      setMessage({ good: true, text: goodText });
      return true;
    }
    if (res.status === 422 && res.errors?.length > 0) {
      setProblems(serverProblems(res.errors));
      return false;
    }
    setMessage({
      good: false,
      text: res.code === 'STEP_UP_CANCELLED' ? t.cf_cancelled : failureText(t, res),
      stale: res.status === 412 || res.status === 428,
    });
    return false;
  }

  async function save(e) {
    e.preventDefault();
    const checked = checkCategoryForm(editing.form);
    if (!checked.ok) {
      setProblems(checked.problems);
      return;
    }
    setBusy(true);
    setMessage(null);
    const created = editing.id === null;
    const res = created
      ? await apiSend('POST', '/admin/catalogue/categories', checked.body)
      : await apiSend('PATCH', `/admin/catalogue/categories/${encodeURIComponent(editing.id)}`, checked.body, {
          ifMatch: quoted(editing.version),
        });
    setBusy(false);
    const saved = created ? t.catg_created : res.data?.pendingChanges ? t.catg_updatedWaiting : t.catg_updated;
    if (report(res, saved)) {
      setEditing(null);
      await load(null);
    }
  }

  async function publish(row) {
    setBusy(true);
    setMessage(null);
    const res = await apiSend(
      'POST',
      `/admin/catalogue/categories/${encodeURIComponent(row.id)}/publish`,
      { publishNow: true },
      { ifMatch: quoted(row.version) },
    );
    setBusy(false);
    if (report(res, t.catg_published)) await load(null);
  }

  function archive(e) {
    e.preventDefault();
    const reason = archiving.reason.trim();
    if (reason.length < 3 || reason.length > 500) {
      setProblems([{ field: 'reason', reason: 'REASON' }]);
      return;
    }
    const row = archiving.row;
    setBusy(true);
    setMessage(null);
    guard(
      () => apiSend('POST', `/admin/catalogue/categories/${encodeURIComponent(row.id)}/archive`, { expectedVersion: row.version, reason }),
      async (res) => {
        setBusy(false);
        if (report(res, t.catg_archived)) {
          setArchiving(null);
          await load(null);
        }
      },
    );
  }

  return (
    <section aria-labelledby="catg-h">
      <CatalogueNav lang={lang} current="categories" />
      <h1 id="catg-h">{t.catg_title}</h1>
      <p>{t.catg_intro}</p>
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
      {stepUp}
      {state === 'ready' && canWrite && !editing && (
        <div className="actions">
          <button type="button" onClick={() => openForm(null)}>
            {t.catg_new}
          </button>
        </div>
      )}

      {editing && (
        <form method="post" className="panel" onSubmit={save} noValidate>
          <h2 ref={panel} tabIndex={-1}>
            {editing.id === null ? t.catg_new_title : t.catg_edit_title}
          </h2>
          <div className="form-grid form-grid--2">
            <Field
              id="cat-code"
              label={t.catg_f_code}
              hint={editing.id === null ? t.catg_f_code_hint : undefined}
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
            <Field id="cat-order" label={t.catg_f_order} problems={forField(problems, 'sortOrder')} t={t}>
              {(a) => (
                <input
                  {...a}
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={editing.form.sortOrder}
                  onChange={(e) => setField('sortOrder', e.target.value)}
                />
              )}
            </Field>
            <Field id="cat-name-en" label={t.catg_f_name_en} problems={forField(problems, 'name')} t={t}>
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
              <label htmlFor="cat-name-hi">{t.catg_f_name_hi}</label>
              <input
                id="cat-name-hi"
                type="text"
                lang="hi"
                maxLength={200}
                value={editing.form.nameHi}
                onChange={(e) => setField('nameHi', e.target.value)}
              />
            </div>
            <Field id="cat-desc-en" label={t.catg_f_desc_en} problems={forField(problems, 'description')} t={t}>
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
              <label htmlFor="cat-desc-hi">{t.catg_f_desc_hi}</label>
              <textarea
                id="cat-desc-hi"
                lang="hi"
                rows={3}
                maxLength={1000}
                value={editing.form.descHi}
                onChange={(e) => setField('descHi', e.target.value)}
              />
            </div>
            <Field id="cat-parent" label={t.catg_f_parent} problems={forField(problems, 'parentId')} t={t}>
              {(a) => (
                <select {...a} value={editing.form.parentId} onChange={(e) => setField('parentId', e.target.value)}>
                  <option value="">{t.catg_f_parent_none}</option>
                  {parents.map((p) => (
                    <option key={p.id} value={p.id}>
                      {textIn(p.name, lang)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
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

      {archiving && (
        <form method="post" className="panel" onSubmit={archive} noValidate>
          <h2 ref={panel} tabIndex={-1}>
            {t.catg_archive_title}
          </h2>
          <p>{textIn(archiving.row.name, lang)}</p>
          <p>{t.catg_archive_help}</p>
          <label htmlFor="cat-reason">{t.catg_archive_reason}</label>
          <input
            id="cat-reason"
            type="text"
            maxLength={500}
            value={archiving.reason}
            aria-invalid={problems.some((p) => p.field === 'reason') ? 'true' : undefined}
            onChange={(e) => {
              setArchiving({ ...archiving, reason: e.target.value });
              setProblems([]);
            }}
          />
          {problems.some((p) => p.field === 'reason') && (
            <p role="alert" className="form-error">
              {t.catg_reason_bad}
            </p>
          )}
          <div className="actions">
            <button type="submit" disabled={busy} aria-disabled={busy}>
              {t.catg_archive_confirm}
            </button>
            <button type="button" className="button--secondary" onClick={() => setArchiving(null)}>
              {t.cf_cancel}
            </button>
          </div>
        </form>
      )}

      {shown && (
        <section aria-labelledby="catg-changes-h">
          <h2 id="catg-changes-h" ref={changes} tabIndex={-1}>
            {t.cv_openChanges}: {textIn(shown.name, lang)}
          </h2>
          <CatalogueChanges
            key={shown.id}
            lang={lang}
            kind="categories"
            record={shown}
            canWrite={canWrite}
            canRestore={canRestore}
            onChanged={() => refresh(shown.id)}
            headingLevel={3}
          />
          <p>
            <button type="button" className="button--secondary" onClick={() => setShownId(null)}>
              {t.cv_closeChanges}
            </button>
          </p>
        </section>
      )}

      {state === 'ready' && rows.length === 0 && <p>{t.catg_none}</p>}
      {rows.length > 0 && (
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.catg_title}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.catg_col_code}</th>
                <th scope="col">{t.catg_col_name}</th>
                <th scope="col">{t.catg_col_parent}</th>
                <th scope="col">{t.catg_col_order}</th>
                <th scope="col">{t.catg_col_status}</th>
                <th scope="col">{t.catg_col_actions}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <th scope="row">{r.code}</th>
                  <td>{textIn(r.name, lang)}</td>
                  <td>{r.parentId ? nameOf(r.parentId) : '-'}</td>
                  <td>{r.sortOrder}</td>
                  <td>
                    {t[`catg_status_${r.status}`] ?? r.status}
                    <WaitingMarks lang={lang} record={r} />
                  </td>
                  <td>
                    <div className="row-actions">
                      <button type="button" className="button--secondary" onClick={() => setShownId(r.id)}>
                        {t.cv_openChanges}
                      </button>
                      {canWrite && r.status !== 'INACTIVE' && (
                        <button type="button" className="button--secondary" onClick={() => openForm(r)}>
                          {t.cf_edit}
                        </button>
                      )}
                      {canWrite && r.status === 'DRAFT' && (
                        <button type="button" className="button--secondary" disabled={busy} onClick={() => publish(r)}>
                          {t.catg_publish}
                        </button>
                      )}
                      {canArchive && r.status !== 'INACTIVE' && (
                        <button
                          type="button"
                          className="button--secondary"
                          onClick={() => {
                            setEditing(null);
                            setMessage(null);
                            setProblems([]);
                            setArchiving({ row: r, reason: '' });
                          }}
                        >
                          {t.catg_archive}
                        </button>
                      )}
                    </div>
                  </td>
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
