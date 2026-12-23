'use client';
// Content (screen A13), one content key: the English and Hindi text, save as a draft, publish the saved draft now or at a time,
// and the version history with restore. Super Admin and General Manager change things; Assistant Manager only reads the versions.
// Every change carries the version of the key read with the page (If-Match / expectedVersion); someone else changing it first
// gives a "changed" message and nothing is overwritten. PUBLISHING SENDS THE SAVED DRAFT, so the button is off while the boxes
// hold changes that are not saved yet.
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, formatWhen, query } from '../lib/api-client.js';
import { annotateVersions, contentProblems, MAX_TEXT, previewText, scheduleIso, scheduleProblem, versionOf } from '../lib/content-rules.js';
import { messages } from '../lib/i18n.js';

const PAGE = 50;
const EMPTY = { en: '', hi: '' };

export default function ContentEditor({ lang, contentKey, canWrite = false }) {
  const t = messages[lang];
  const [state, setState] = useState('loading'); // loading | ready | denied | failed
  const [items, setItems] = useState([]);
  const [next, setNext] = useState(null);
  const [etag, setEtag] = useState(null); // the version of the key, quoted; null while the key does not exist
  const [form, setForm] = useState(EMPTY);
  const [base, setBase] = useState(EMPTY); // what the boxes held when they were last loaded or saved
  const [problems, setProblems] = useState([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [preview, setPreview] = useState(false);
  const [when, setWhen] = useState({ mode: 'now', at: '', reason: '' });
  const [restoring, setRestoring] = useState(null); // { id, number } of the version being restored
  const [restoreReason, setRestoreReason] = useState('');
  const note = useRef(null);
  const panel = useRef(null);

  const load = useCallback(async () => {
    const res = await apiGet(`/admin/cms/${encodeURIComponent(contentKey)}/versions${query({ limit: PAGE })}`);
    if (res.ok) {
      const list = res.page.items ?? [];
      const marked = annotateVersions(list);
      const start = marked.find((v) => v.state === 'DRAFT') ?? marked.find((v) => v.state === 'LIVE');
      const text = start ? { en: start.content.en, hi: start.content.hi } : EMPTY;
      setItems(marked);
      setNext(res.page.nextCursor ?? null);
      setEtag(res.etag);
      setForm(text);
      setBase(text);
      setState('ready');
    } else if (res.status === 404) {
      setItems([]);
      setNext(null);
      setEtag(null);
      setForm(EMPTY);
      setBase(EMPTY);
      setState('ready');
    } else setState(res.status === 403 ? 'denied' : 'failed');
  }, [contentKey]);

  useEffect(() => {
    // Loading starts the page's data; the state it sets is that data.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);
  useEffect(() => {
    if (message && message !== 'saved' && message !== 'published' && message !== 'scheduled' && message !== 'restored')
      note.current?.focus();
  }, [message]);
  useEffect(() => {
    if (publishing || restoring) panel.current?.focus();
  }, [publishing, restoring]);

  const version = versionOf(etag);
  const dirty = form.en !== base.en || form.hi !== base.hi;
  const hasDraft = items.some((v) => v.state === 'DRAFT');
  const problemFor = (field) => problems.filter((p) => p.field === field).map((p) => t[`cms_p_${p.code}`] ?? p.code);

  const edit = (field) => (e) => {
    const value = e.target.value;
    setForm((f) => ({ ...f, [field]: value }));
    setProblems([]);
    setMessage('');
  };

  // Turns an API refusal into one of our messages.
  function refusal(res) {
    if (res.status === 412) return 'changed';
    if (res.status === 409) return res.code === 'CMS_KEY_LIMIT_REACHED' ? 'limit' : res.code === 'CMS_NO_DRAFT' ? 'nodraft' : 'conflict';
    if (res.status === 422) return 'invalid';
    return 'failed';
  }

  async function saveDraft(e) {
    e.preventDefault();
    const found = contentProblems(form);
    setProblems(found);
    if (found.length) {
      setMessage('invalid');
      return;
    }
    setBusy(true);
    const body = { content: { en: form.en, hi: form.hi }, ...(version !== null ? { expectedVersion: version } : {}) };
    const res = await apiSend('POST', `/admin/cms/${encodeURIComponent(contentKey)}/draft`, body);
    if (res.ok) {
      await load();
      setMessage('saved');
    } else setMessage(refusal(res));
    setBusy(false);
  }

  async function publish(e) {
    e.preventDefault();
    const reason = when.reason.trim();
    if (reason && (reason.length < 3 || reason.length > 500)) {
      setProblems([{ field: 'reason', code: 'REASON_LENGTH' }]);
      return;
    }
    let body = { publishNow: true };
    if (when.mode === 'at') {
      const problem = scheduleProblem(when.at);
      if (problem) {
        setProblems([{ field: 'at', code: problem }]);
        return;
      }
      body = { publishAt: scheduleIso(when.at) };
    }
    if (reason) body.reason = reason;
    setBusy(true);
    const res = await apiSend('POST', `/admin/cms/${encodeURIComponent(contentKey)}/publish`, body, { ifMatch: etag });
    if (res.ok) {
      setPublishing(false);
      setWhen({ mode: 'now', at: '', reason: '' });
      setProblems([]);
      await load();
      setMessage(when.mode === 'at' ? 'scheduled' : 'published');
    } else setMessage(refusal(res));
    setBusy(false);
  }

  async function restore(e) {
    e.preventDefault();
    const reason = restoreReason.trim();
    if (reason && (reason.length < 3 || reason.length > 500)) {
      setProblems([{ field: 'restoreReason', code: 'REASON_LENGTH' }]);
      return;
    }
    setBusy(true);
    const body = { versionId: restoring.id, expectedVersion: version, ...(reason ? { reason } : {}) };
    const res = await apiSend('POST', `/admin/cms/${encodeURIComponent(contentKey)}/restore`, body);
    if (res.ok) {
      setRestoring(null);
      setRestoreReason('');
      setProblems([]);
      await load();
      setMessage('restored');
    } else setMessage(refusal(res));
    setBusy(false);
  }

  async function more() {
    setBusy(true);
    const res = await apiGet(`/admin/cms/${encodeURIComponent(contentKey)}/versions${query({ limit: PAGE, cursor: next })}`);
    if (res.ok) {
      setItems((cur) =>
        annotateVersions([...cur.filter((v) => v.status === 'DRAFT' || v.status === 'PUBLISHED'), ...(res.page.items ?? [])]),
      );
      setNext(res.page.nextCursor ?? null);
    } else setMessage('failed');
    setBusy(false);
  }

  const keyLabel = t[`cms_key_${contentKey}`] ?? contentKey;
  const ok = message === 'saved' || message === 'published' || message === 'scheduled' || message === 'restored';

  return (
    <section aria-labelledby="cms-h">
      <nav aria-label={t.cms_trail}>
        <Link href="/portal/content">{t.cms_back}</Link>
      </nav>
      <h1 id="cms-h">{keyLabel}</h1>
      <p>
        {t.cms_key}: <code>{contentKey}</code>
      </p>
      {state === 'loading' && <p role="status">{t.users_loading}</p>}
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.cms_denied}
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="form-error">
          {t.errDown}
        </p>
      )}

      {state === 'ready' && (
        <>
          {etag === null && <p>{t.cms_new}</p>}
          {!canWrite && <p>{t.cms_readonly}</p>}
          <p role={ok ? 'status' : 'alert'} ref={note} tabIndex={-1} className={message && !ok ? 'form-error' : 'table-note'}>
            {message && t[`cms_msg_${message}`]}
          </p>
          {message === 'changed' && (
            <p>
              <button type="button" className="button--link" onClick={load}>
                {t.cms_reload}
              </button>
            </p>
          )}

          <form method="post" className="panel" onSubmit={saveDraft} noValidate>
            <h2>{hasDraft ? t.cms_draft_saved : t.cms_draft_none}</h2>
            {[
              ['en', t.cms_en],
              ['hi', t.cms_hi],
            ].map(([field, label]) => (
              <div key={field}>
                <label>
                  {label}
                  <textarea
                    lang={field}
                    rows={10}
                    value={form[field]}
                    readOnly={!canWrite}
                    onChange={edit(field)}
                    aria-describedby={`cms-${field}-count`}
                    aria-invalid={problemFor(field).length ? 'true' : undefined}
                    className="measure"
                  />
                </label>
                <p id={`cms-${field}-count`} className="table-note">
                  {t.cms_count.replace('{n}', String(form[field].length)).replace('{max}', String(MAX_TEXT))}
                </p>
                {problemFor(field).length > 0 && (
                  <div role="alert">
                    <ul className="reasons form-error">
                      {problemFor(field).map((m) => (
                        <li key={m}>{m}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ))}
            <p className="table-note">{t.cms_hi_help}</p>
            <div className="actions">
              <button type="button" aria-expanded={preview} aria-controls="cms-preview" onClick={() => setPreview((v) => !v)}>
                {preview ? t.cms_preview_hide : t.cms_preview}
              </button>
            </div>
            <div id="cms-preview" hidden={!preview}>
              <p className="table-note">{t.cms_preview_help}</p>
              {[
                ['en', t.cms_preview_en],
                ['hi', t.cms_preview_hi],
              ].map(([field, label]) => (
                <section key={field} aria-label={label}>
                  <h3>{label}</h3>
                  <div className="pre-text" lang={field}>
                    {previewText(form, field) || t.cms_preview_empty}
                  </div>
                </section>
              ))}
            </div>
            {canWrite && (
              <div className="actions">
                <button type="submit" disabled={busy || !dirty} aria-disabled={busy || !dirty}>
                  {t.cms_save}
                </button>
                <button
                  type="button"
                  disabled={busy || dirty || !hasDraft || publishing}
                  aria-disabled={busy || dirty || !hasDraft || publishing}
                  onClick={() => {
                    setPublishing(true);
                    setRestoring(null);
                    setProblems([]);
                  }}
                >
                  {t.cms_publish}
                </button>
              </div>
            )}
            {canWrite && dirty && <p className="table-note">{t.cms_save_first}</p>}
            {canWrite && !dirty && !hasDraft && <p className="table-note">{t.cms_no_draft}</p>}
          </form>

          {publishing && (
            <form method="post" className="panel" onSubmit={publish} noValidate>
              <h2 ref={panel} tabIndex={-1}>
                {t.cms_publish_title}
              </h2>
              <fieldset>
                <legend>{t.cms_publish_when}</legend>
                <label className="check">
                  <input type="radio" name="when" checked={when.mode === 'now'} onChange={() => setWhen((w) => ({ ...w, mode: 'now' }))} />
                  {t.cms_publish_now}
                </label>
                <label className="check">
                  <input type="radio" name="when" checked={when.mode === 'at'} onChange={() => setWhen((w) => ({ ...w, mode: 'at' }))} />
                  {t.cms_publish_at}
                </label>
              </fieldset>
              {when.mode === 'at' && (
                <>
                  <label>
                    {t.cms_publish_time}
                    <input
                      type="datetime-local"
                      value={when.at}
                      onChange={(e) => {
                        const at = e.target.value;
                        setWhen((w) => ({ ...w, at }));
                        setProblems([]);
                      }}
                      aria-invalid={problems.some((p) => p.field === 'at') ? 'true' : undefined}
                    />
                  </label>
                  {problems
                    .filter((p) => p.field === 'at')
                    .map((p) => (
                      <p key={p.code} role="alert" className="form-error">
                        {t[`cms_p_${p.code}`]}
                      </p>
                    ))}
                </>
              )}
              <label>
                {t.cms_reason}
                <input
                  type="text"
                  maxLength={500}
                  value={when.reason}
                  onChange={(e) => {
                    const reason = e.target.value;
                    setWhen((w) => ({ ...w, reason }));
                    setProblems([]);
                  }}
                />
              </label>
              {problems
                .filter((p) => p.field === 'reason')
                .map((p) => (
                  <p key={p.code} role="alert" className="form-error">
                    {t[`cms_p_${p.code}`]}
                  </p>
                ))}
              <div className="actions">
                <button type="submit" disabled={busy} aria-disabled={busy}>
                  {t.cms_publish_confirm}
                </button>
                <button type="button" onClick={() => setPublishing(false)}>
                  {t.cms_cancel}
                </button>
              </div>
            </form>
          )}

          {restoring && (
            <form method="post" className="panel" onSubmit={restore} noValidate>
              <h2 ref={panel} tabIndex={-1}>
                {t.cms_restore_title.replace('{n}', String(restoring.number))}
              </h2>
              <p>{t.cms_restore_help}</p>
              <label>
                {t.cms_reason}
                <input
                  type="text"
                  maxLength={500}
                  value={restoreReason}
                  onChange={(e) => {
                    setRestoreReason(e.target.value);
                    setProblems([]);
                  }}
                />
              </label>
              {problems
                .filter((p) => p.field === 'restoreReason')
                .map((p) => (
                  <p key={p.code} role="alert" className="form-error">
                    {t[`cms_p_${p.code}`]}
                  </p>
                ))}
              <div className="actions">
                <button type="submit" disabled={busy} aria-disabled={busy}>
                  {t.cms_restore_confirm}
                </button>
                <button type="button" onClick={() => setRestoring(null)}>
                  {t.cms_cancel}
                </button>
              </div>
            </form>
          )}

          <h2>{t.cms_versions}</h2>
          {items.length === 0 ? (
            <p>{t.cms_no_versions}</p>
          ) : (
            <div className="table-wrap" tabIndex={0} role="region" aria-label={t.cms_versions}>
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">{t.cms_col_version}</th>
                    <th scope="col">{t.cms_col_state}</th>
                    <th scope="col">{t.cms_col_live}</th>
                    <th scope="col">{t.cms_col_hindi}</th>
                    <th scope="col">{t.cms_col_text}</th>
                    {canWrite && <th scope="col">{t.cms_col_actions}</th>}
                  </tr>
                </thead>
                <tbody>
                  {items.map((v) => (
                    <tr key={v.versionId ?? 'draft'}>
                      <td>{v.state === 'DRAFT' ? '-' : v.version}</td>
                      <td>{t[`cms_state_${v.state}`]}</td>
                      <td>{v.state === 'DRAFT' ? formatWhen(v.updatedAt, lang) : formatWhen(v.publishedAt, lang)}</td>
                      <td>{v.missingTranslation ? t.cms_hindi_missing : t.cms_hindi_yes}</td>
                      <td>
                        <details>
                          <summary>{t.cms_view}</summary>
                          <p lang="en" className="pre-text">
                            {v.content.en}
                          </p>
                          <p lang="hi" className="pre-text">
                            {v.content.hi}
                          </p>
                        </details>
                      </td>
                      {canWrite && (
                        <td>
                          {v.state !== 'DRAFT' && v.state !== 'LIVE' && (
                            <button
                              type="button"
                              className="button--link"
                              disabled={busy}
                              onClick={() => {
                                setRestoring({ id: v.versionId, number: v.version });
                                setPublishing(false);
                                setProblems([]);
                              }}
                            >
                              {t.cms_restore}
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {next && (
            <button type="button" onClick={more} disabled={busy} aria-disabled={busy}>
              {t.users_more}
            </button>
          )}
        </>
      )}
    </section>
  );
}
