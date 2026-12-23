'use client';
// Data centre, imports (A24, D-0186, D-0254): bring in opening stock or prices from a CSV file. Choose what the file holds and the
// file, say which column is which, check it (nothing is written), then post the rows that passed after a fresh authenticator check.
// The token the check returns is kept in memory only, for this one step. Super Admin only.
import { useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, formatWhen } from '../lib/api-client.js';
import {
  asCsvFile,
  buildValidateRequest,
  canPost,
  checkCsvFile,
  fileProblemKey,
  guessMapping,
  headingsOf,
  IMPORT_KINDS,
  importFailure,
} from '../lib/import-rules.js';
import { rejectFile } from '../lib/reject-file.js';
import { messages } from '../lib/i18n.js';
import { uploadPicture } from '../lib/upload.js';
import UndoImport from './UndoImport.js';
import useStepUp from './use-step-up.js';

const newKey = () =>
  globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}-kpf`;

function saveTemplate({ template, fileName }) {
  const url = URL.createObjectURL(new Blob([template], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export default function ImportsPanel({ lang }) {
  const t = messages[lang];
  const { guard, panel: stepUp } = useStepUp(lang);
  const [kind, setKind] = useState('OPENING_STOCK');
  const [file, setFile] = useState(null);
  const [headings, setHeadings] = useState([]);
  const [choice, setChoice] = useState({});
  const [job, setJob] = useState(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState([]);
  const [message, setMessage] = useState({ kind: '', key: '' });
  const [recent, setRecent] = useState([]);
  const [undoing, setUndoing] = useState(null);
  const createKey = useRef({ file: null, key: '' });
  const note = useRef(null);

  async function loadRecent() {
    const res = await apiGet('/admin/imports?limit=10');
    if (res.ok) setRecent(res.page?.items ?? []);
  }
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loading the list once the page opens
    loadRecent();
  }, []);
  useEffect(() => {
    if (message.key) note.current?.focus();
  }, [message]);

  const say = (kind, key) => setMessage({ kind, key });

  async function choose(e) {
    let f = e.target.files?.[0] ?? null;
    setJob(null);
    setConfirmed(false);
    setProblems([]);
    say('', '');
    setFile(null);
    setHeadings([]);
    setChoice({});
    if (!f) return;
    const usable = await asCsvFile(f);
    if (!usable.ok) return say('danger', usable.key);
    f = usable.file;
    let head = [];
    try {
      head = headingsOf(await f.slice(0, 4096).text());
    } catch {
      return say('danger', 'im_msg_unreadable');
    }
    if (head.length === 0) return say('danger', 'im_msg_noheadings');
    setFile(f);
    setHeadings(head);
    setChoice(guessMapping(head, IMPORT_KINDS[kind].fields));
  }

  async function upload(e) {
    e.preventDefault();
    if (!file) return;
    const request = buildValidateRequest(choice, IMPORT_KINDS[kind].fields);
    if (request.problems) return setProblems(request.problems);
    setProblems([]);
    say('', '');
    setBusy(true);
    let current = job;
    if (!current) {
      const sent = await uploadPicture(file, 'IMPORT_FILE', { check: checkCsvFile, contentType: 'text/csv' });
      if (!sent.ok) {
        setBusy(false);
        return say('danger', fileProblemKey(sent));
      }
      if (createKey.current.file !== sent.assetId) createKey.current = { file: sent.assetId, key: newKey() };
      const made = await apiSend(
        'POST',
        '/admin/imports',
        { importType: kind, fileAssetId: sent.assetId, dryRun: true },
        { idempotencyKey: createKey.current.key },
      );
      if (!made.ok) {
        setBusy(false);
        return say('danger', `im_msg_${importFailure(made.status, made.code)}`);
      }
      current = made.data;
    }
    const checked = await apiSend('POST', `/admin/imports/${encodeURIComponent(current.id)}/validate`, request.body, {
      idempotencyKey: newKey(),
    });
    setBusy(false);
    if (!checked.ok) {
      setJob(current);
      return say('danger', `im_msg_${importFailure(checked.status, checked.code)}`);
    }
    setJob(checked.data);
    setConfirmed(false);
    say(checked.data.status === 'FAILED' ? 'danger' : 'ok', checked.data.status === 'FAILED' ? 'im_msg_filefailed' : 'im_msg_checked');
    loadRecent();
  }

  async function saveRejects() {
    const why = (er) =>
      [er.field ? (t[`im_field_${er.field}`] ?? er.field) : '', t[`im_code_${er.code}`] ?? er.code].filter(Boolean).join(': ');
    const csv = rejectFile(await file.text(), errors, why);
    if (!csv) return say('danger', 'im_msg_unreadable');
    saveTemplate({ template: csv, fileName: `refused-${IMPORT_KINDS[kind].fileName.replace('-template', '')}` });
  }

  function post() {
    if (!canPost(job, confirmed)) return;
    say('', '');
    setBusy(true);
    const key = newKey();
    guard(
      () =>
        apiSend(
          'POST',
          `/admin/imports/${encodeURIComponent(job.id)}/commit`,
          { validationToken: job.validationToken, confirmed: true },
          { idempotencyKey: key },
        ),
      (res) => {
        setBusy(false);
        if (!res.ok) return say('danger', `im_msg_${importFailure(res.status, res.code)}`);
        setJob(res.data);
        setConfirmed(false);
        say('ok', kind === 'OPENING_STOCK' ? 'im_msg_posted' : `im_msg_posted_${kind.toLowerCase()}`);
        loadRecent();
      },
    );
  }

  function again() {
    setFile(null);
    setHeadings([]);
    setChoice({});
    setJob(null);
    setConfirmed(false);
    setProblems([]);
    say('', '');
    createKey.current = { file: null, key: '' };
  }

  const done = job?.status === 'COMMITTED';
  const suffix = kind === 'OPENING_STOCK' ? '' : `_${kind.toLowerCase()}`; // the words that differ by kind
  const errors = job?.errors ?? [];
  return (
    <section aria-labelledby="im-h" className="panel">
      <h2 id="im-h">{t.im_title}</h2>
      <label>
        {t.im_kind}
        <select
          value={kind}
          onChange={(e) => {
            again();
            setKind(e.target.value);
          }}
          disabled={busy}
        >
          {Object.keys(IMPORT_KINDS).map((k) => (
            <option key={k} value={k}>
              {t[`im_kind_${k}`]}
            </option>
          ))}
        </select>
      </label>
      <p>{t[`im_intro${suffix}`]}</p>
      <p>
        <button type="button" className="button--quiet" onClick={() => saveTemplate(IMPORT_KINDS[kind])}>
          {t.im_template}
        </button>
      </p>
      {!done && (
        <form method="post" onSubmit={upload} noValidate aria-labelledby="im-h">
          <label>
            {t.im_file}
            <input
              key={kind}
              type="file"
              accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={choose}
              disabled={busy}
            />
          </label>
          {file && (
            <>
              <h3>{t.im_columns}</h3>
              {IMPORT_KINDS[kind].fields.map((f) => (
                <label key={f.id}>
                  {t[`im_field_${f.id}`]}
                  {f.required ? '' : ` (${t.im_optional})`}
                  <select value={choice[f.id] ?? ''} onChange={(e) => setChoice((c) => ({ ...c, [f.id]: e.target.value }))} disabled={busy}>
                    <option value="">{f.required ? t.im_pick : t.im_none}</option>
                    {headings.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
              {problems.length > 0 && (
                <div role="alert">
                  <ul className="reasons">
                    {problems.map((p) => (
                      <li key={p}>
                        {t[`im_problem_${p}`] ??
                          t[p.endsWith('_REUSED') ? 'im_problem_reused' : 'im_problem_required'].replace(
                            '{field}',
                            t[`im_field_${p.slice(0, p.lastIndexOf('_'))}`],
                          )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="actions">
                <button type="submit" disabled={busy} aria-disabled={busy}>
                  {busy ? t.users_loading : job ? t.im_check_again : t.im_check}
                </button>
              </div>
            </>
          )}
        </form>
      )}
      <p
        role={message.kind === 'danger' ? 'alert' : 'status'}
        ref={note}
        tabIndex={-1}
        className={message.kind === 'danger' ? 'form-error' : 'table-note'}
      >
        {message.key && t[message.key]}
      </p>
      {job && job.status !== 'UPLOADED' && (
        <div aria-labelledby="im-result">
          <h3 id="im-result">{t.im_result}</h3>
          <p>
            {t.im_counts
              .replace('{rows}', String(job.rowCount ?? 0))
              .replace('{valid}', String(job.validRows ?? 0))
              .replace('{rejected}', String(job.rejectedRows ?? 0))}
            {done ? ` ${t.im_posted.replace('{n}', String(job.committedRows ?? 0))}` : ''}
          </p>
          {errors.length > 0 && (
            <div className="table-wrap" tabIndex={0} role="region" aria-label={t.im_problems}>
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">{t.im_line}</th>
                    <th scope="col">{t.im_column}</th>
                    <th scope="col">{t.im_why}</th>
                  </tr>
                </thead>
                <tbody>
                  {errors.map((er, i) => (
                    <tr key={`${er.line}-${er.code}-${i}`}>
                      <th scope="row">{er.line > 0 ? er.line : '-'}</th>
                      <td>{er.field ? (t[`im_field_${er.field}`] ?? er.field) : '-'}</td>
                      <td>{t[`im_code_${er.code}`] ?? er.code}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {file && errors.some((er) => er.line > 0) && (
            <p>
              <button type="button" className="button--quiet" onClick={saveRejects}>
                {t.im_rejects}
              </button>
            </p>
          )}
          {job.status === 'VALIDATED' && (
            <>
              <p className="table-note">{t[`im_rejected_note${suffix}`]}</p>
              <label className="check">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                  disabled={busy || job.validRows < 1}
                />
                {t[`im_confirm${suffix}`].replace('{n}', String(job.validRows ?? 0))}
              </label>
              <div className="actions">
                <button
                  type="button"
                  onClick={post}
                  disabled={busy || !canPost(job, confirmed)}
                  aria-disabled={busy || !canPost(job, confirmed)}
                >
                  {t.im_post.replace('{n}', String(job.validRows ?? 0))}
                </button>
              </div>
            </>
          )}
          {(done || job.status === 'FAILED') && (
            <div className="actions">
              <button type="button" onClick={again}>
                {t.im_another}
              </button>
            </div>
          )}
        </div>
      )}
      {recent.length > 0 && (
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.im_recent}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.im_started}</th>
                <th scope="col">{t.im_kind}</th>
                <th scope="col">{t.ord_status}</th>
                <th scope="col">{t.im_rows}</th>
                <th scope="col">{t.im_postedcol}</th>
                <th scope="col">{t.im_undocol}</th>
              </tr>
            </thead>
            <tbody>
              {recent.map((j) => (
                <tr key={j.id}>
                  <th scope="row">{formatWhen(j.createdAt, lang)}</th>
                  <td>{t[`im_kind_${j.importType}`] ?? j.importType}</td>
                  <td>{t[`im_status_${j.status}`] ?? j.status}</td>
                  <td>{j.rowCount ?? '-'}</td>
                  <td>{j.committedRows ?? '-'}</td>
                  <td>
                    {j.canRollBack ? (
                      <button type="button" className="button--quiet" onClick={() => setUndoing(j)}>
                        {t.im_undo}
                        <span className="sr-only">
                          {' '}
                          {t[`im_kind_${j.importType}`]} {formatWhen(j.createdAt, lang)}
                        </span>
                      </button>
                    ) : (
                      '-'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {undoing && <UndoImport key={undoing.id} lang={lang} job={undoing} onDone={loadRecent} onClose={() => setUndoing(null)} />}
      <p className="table-note">{t.im_limits}</p>
      {stepUp}
    </section>
  );
}
