'use client';
// What is waiting to be published on a product or a category, when it will go live, and its earlier versions (PRD 9.4; D-0275).
//  - A change to something already published is held: customers go on seeing the live version until it is published.
//  - "Publish later" takes an India date and time; the server publishes it then, and says why if it could not.
//  - Restoring an earlier version (Super Admin) only prepares it; publishing is still a separate step.
// The server decides every action; this only shows what it answered and asks.
import { useCallback, useEffect, useRef, useState } from 'react';
import { adPictureUrl } from '../lib/ad-display.js';
import { apiGet, apiGetAll, apiSend, formatWhen, query } from '../lib/api-client.js';
import { canBringBack, CATEGORY_ROWS, PRODUCT_ROWS } from '../lib/catalogue-changes.js';
import { bpsToPercent, quoted } from '../lib/catalogue-form.js';
import { scheduleIso, scheduleProblem } from '../lib/content-rules.js';
import { messages } from '../lib/i18n.js';
import { failureText } from './CatalogueUi.js';
import { textIn } from './ProductsList.js';

const both = (b) =>
  b ? (
    <>
      <span lang="en">{b.en}</span>
      <br />
      <span lang="hi">{b.hi}</span>
    </>
  ) : (
    '-'
  );

/** One content field in words. `names` turns category and PIN ids into what people call them. */
function valueText(t, lang, content, field, names) {
  const v = content[field];
  if (field === 'name' || field === 'description' || field === 'storageInstructions' || field === 'qualityInformation') return both(v);
  if (field === 'categoryId' || field === 'parentId') {
    if (!v) return t.catg_f_parent_none;
    const found = names?.categories.get(v);
    return found ? textIn(found, lang) : '…';
  }
  if (field === 'unitId') return content.unitCode ?? '-';
  if (field === 'visibility') return t[`pvis_${v}`] ?? v;
  if (field === 'orderable') return v === false ? t.pord_no : t.pord_yes;
  if (field === 'serviceability') {
    const types = (v?.customerTypes ?? []).map((c) => t[`ctype_${c}`] ?? c).join(', ') || t.prdd_none;
    const pins = (v?.pinCodeIds ?? []).map((p) => names?.pins.get(p) ?? '…').join(', ') || t.prdd_none;
    return (
      <>
        {t.prdd_types}: {types}
        <br />
        {t.prdd_pins}: {pins}
      </>
    );
  }
  if (field === 'imageAssetIds') {
    if (!v?.length) return t.prdd_none;
    return (
      <span className="thumbs">
        {v.map((id, i) => (
          // served by the API through the portal; not a build-time image
          // eslint-disable-next-line @next/next/no-img-element
          <img key={id} className="thumb" src={adPictureUrl(id)} alt={`${t.prdf_picture} ${i + 1}`} />
        ))}
      </span>
    );
  }
  if (field === 'taxCode') return v ?? t.prdd_notSet;
  if (field === 'gstRateBps') return Number.isInteger(v) ? `${bpsToPercent(v)}%` : t.prdd_notSet;
  if (field === 'variants') {
    if (!v?.length) return t.prdd_none;
    return (
      <ul className="plain-list">
        {v.map((x) => (
          <li key={x.id}>
            {x.code}: {textIn(x.name, lang)}
            {x.isActive ? '' : ` (${t.cv_off})`}
            {x.attributes
              ? ` · ${Object.entries(x.attributes)
                  .map(([k, a]) =>
                    lang === 'hi' && x.attributesHi?.[k] ? `${x.attributesHi[k].name}: ${x.attributesHi[k].value}` : `${k}: ${a}`,
                  )
                  .join(', ')}`
              : ''}
          </li>
        ))}
      </ul>
    );
  }
  return v ?? '-';
}

export default function CatalogueChanges({ lang, kind, record, canWrite = false, canRestore = false, onChanged, headingLevel = 2 }) {
  const t = messages[lang];
  const Heading = headingLevel === 3 ? 'h3' : 'h2';
  const base = `/admin/catalogue/${kind}/${encodeURIComponent(record.id)}`;
  const rows = kind === 'products' ? PRODUCT_ROWS : CATEGORY_ROWS;
  const label = (field) => t[`cv_f_${field}`] ?? field;
  const [mode, setMode] = useState(null); // null | { kind: 'later' | 'discard' } | { kind: 'restore', number }
  const [at, setAt] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null); // { good, text, reasons }
  const [history, setHistory] = useState(null); // { items, nextCursor }
  const [names, setNames] = useState(null);
  const note = useRef(null);
  const panel = useRef(null);
  const seen = useRef(record.version);
  const pending = record.pendingChanges;
  const needsNames = Boolean(pending) || history !== null;

  useEffect(() => {
    if (!needsNames || names) return;
    // Category and PIN names for the comparison; an id that cannot be named shows as "…".
    Promise.all([
      apiGet(`/admin/catalogue/categories${query({ limit: 100 })}`),
      kind === 'products' ? apiGetAll('/admin/geo/nodes', { level: 'PIN_CODE' }) : Promise.resolve([]),
    ]).then(([c, p]) =>
      setNames({
        categories: new Map((c.page?.items ?? []).map((x) => [x.id, x.name])),
        pins: new Map((p ?? []).map((n) => [n.id, n.code])),
      }),
    );
  }, [needsNames, names, kind]);
  useEffect(() => {
    if (mode) panel.current?.focus();
  }, [mode]);
  useEffect(() => {
    if (message) note.current?.focus();
  }, [message]);

  const loadHistory = useCallback(
    async (cursor) => {
      const res = await apiGet(`${base}/history${query({ limit: 20, cursor })}`);
      if (!res.ok) {
        setMessage({ good: false, text: failureText(t, res) });
        return;
      }
      const items = res.page?.items ?? [];
      setHistory((h) => ({ items: cursor && h ? [...h.items, ...items] : items, nextCursor: res.page?.nextCursor ?? null }));
    },
    [base, t],
  );

  // The open history is read again whenever the record changes, whoever changed it (this panel or the buttons around it).
  useEffect(() => {
    if (seen.current === record.version) return;
    seen.current = record.version;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (history) loadHistory();
  }, [record.version, history, loadHistory]);

  function begin(next) {
    setMessage(null);
    setAt('');
    setReason('');
    setMode(next);
  }

  // Sends one action, then reads the record (and the open history) again so the page shows what the server now holds.
  async function run(path, body, options, done) {
    setBusy(true);
    setMessage(null);
    const res = await apiSend('POST', `${base}/${path}`, body, options);
    if (res.ok) {
      setMode(null);
      await onChanged();
      setMessage({ good: true, text: done });
    } else {
      if (res.status === 412) await onChanged();
      setMessage({
        good: false,
        text: failureText(t, res),
        reasons: res.code === 'PUBLISH_BLOCKED' ? res.errors.map((x) => x.message) : [],
      });
    }
    setBusy(false);
  }
  const version = record.version;
  const publishNow = () => run('publish', { publishNow: true }, { ifMatch: quoted(version) }, t.cv_msg_published);
  const unschedule = () => run('discard', { target: 'SCHEDULE', expectedVersion: version }, undefined, t.cv_msg_unscheduled);

  function confirm(e) {
    e.preventDefault();
    if (mode.kind === 'later') {
      const problem = scheduleProblem(at);
      if (problem) return setMessage({ good: false, text: t[`cv_time_${problem}`] });
      return run('publish', { publishAt: scheduleIso(at) }, { ifMatch: quoted(version) }, t.cv_msg_scheduled);
    }
    if (mode.kind === 'discard') return run('discard', { target: 'CHANGES', expectedVersion: version }, undefined, t.cv_msg_discarded);
    const why = reason.trim();
    if (why.length < 5 || why.length > 500) return setMessage({ good: false, text: t.cv_msg_reason });
    return run('restore', { versionNo: mode.number, reason: why, expectedVersion: version }, undefined, t.cv_msg_restored);
  }

  const draft = record.status === 'DRAFT';
  const editable = canWrite && (draft || (record.status === 'PUBLISHED' && Boolean(pending)));
  const problems = record.scheduleProblems;

  return (
    <div className="catalogue-changes">
      {record.scheduledPublishAt && (
        <div className="panel">
          <p role="status">
            {t.cv_scheduled
              .replace('{when}', formatWhen(record.scheduledPublishAt, lang))
              .replace('{name}', record.scheduledBy?.fullName ?? '-')}
          </p>
          {canWrite && (
            <button type="button" className="button--secondary" onClick={unschedule} disabled={busy}>
              {t.cv_cancelTime}
            </button>
          )}
        </div>
      )}
      {problems && (
        <div className="panel" role="alert">
          <p className="form-error">{t.cv_failed.replace('{when}', formatWhen(problems.at, lang))}</p>
          <ul>
            {problems.codes.map((c) => (
              <li key={c}>{t[`prdd_problem_${c}`] ?? c}</li>
            ))}
          </ul>
          {canWrite && (
            <button type="button" className="button--secondary" onClick={unschedule} disabled={busy}>
              {t.cv_dismiss}
            </button>
          )}
        </div>
      )}
      {pending && (
        <section className="panel" aria-labelledby={`cv-wait-${record.id}`}>
          <Heading id={`cv-wait-${record.id}`}>{t.cv_waitingTitle}</Heading>
          <p>{t.cv_waitingBy.replace('{name}', pending.updatedBy.fullName).replace('{when}', formatWhen(pending.updatedAt, lang))}</p>
          {pending.restoredFrom && <p>{t.cv_restoredFrom.replace('{n}', String(pending.restoredFrom))}</p>}
          {pending.content && (
            <div className="table-wrap" tabIndex={0} role="region" aria-label={t.cv_waitingTitle}>
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">{t.cv_colField}</th>
                    <th scope="col">{t.cv_colLive}</th>
                    <th scope="col">{t.cv_colNext}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows
                    .filter((f) => pending.fields.includes(f))
                    .map((f) => (
                      <tr key={f}>
                        <th scope="row">{label(f)}</th>
                        <td>{valueText(t, lang, record, f, names)}</td>
                        <td>{valueText(t, lang, pending.content, f, names)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {editable && !mode && (
        <div className="actions">
          {pending && !draft && (
            <button type="button" onClick={publishNow} disabled={busy}>
              {t.cv_publishNow}
            </button>
          )}
          <button type="button" className="button--secondary" onClick={() => begin({ kind: 'later' })}>
            {t.cv_publishLater}
          </button>
          {pending && (
            <button type="button" className="button--secondary" onClick={() => begin({ kind: 'discard' })}>
              {t.cv_discard}
            </button>
          )}
        </div>
      )}

      {mode && (
        <form method="post" className="panel" onSubmit={confirm} noValidate>
          <Heading ref={panel} tabIndex={-1}>
            {mode.kind === 'later'
              ? t.cv_publishLater
              : mode.kind === 'discard'
                ? t.cv_discard
                : t.cv_restoreTitle.replace('{n}', String(mode.number))}
          </Heading>
          {mode.kind === 'later' && (
            <label>
              {t.cv_laterLabel}
              <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />
            </label>
          )}
          {mode.kind === 'discard' && <p>{t.cv_discardAsk}</p>}
          {mode.kind === 'restore' && (
            <>
              <p>{draft ? t.cv_restoreDraft : t.cv_restoreAsk}</p>
              <label>
                {t.cv_reason}
                <textarea rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
              </label>
            </>
          )}
          <div className="actions">
            <button type="submit" disabled={busy} aria-disabled={busy}>
              {mode.kind === 'later' ? t.cv_setTime : mode.kind === 'discard' ? t.cv_discardYes : t.cv_restoreYes}
            </button>
            <button type="button" className="button--secondary" onClick={() => begin(null)} disabled={busy}>
              {t.cf_cancel}
            </button>
          </div>
        </form>
      )}

      <div ref={note} tabIndex={-1} role={message && !message.good ? 'alert' : 'status'}>
        {message && <p className={message.good ? 'table-note' : 'form-error'}>{message.text}</p>}
        {message?.reasons?.length > 0 && (
          <ul className="reasons">
            {message.reasons.map((r) => (
              <li key={r}>{t[`prdd_problem_${r}`] ?? r}</li>
            ))}
          </ul>
        )}
      </div>

      <Heading>{t.cv_history}</Heading>
      {history === null ? (
        <button type="button" className="button--secondary" onClick={() => loadHistory()}>
          {t.cv_historyShow}
        </button>
      ) : history.items.length === 0 ? (
        <p>{t.cv_historyNone}</p>
      ) : (
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.cv_history}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.cv_colVersion}</th>
                <th scope="col">{t.cv_colPublished}</th>
                <th scope="col">{t.cv_colHow}</th>
                <th scope="col">{t.cv_colDetails}</th>
                {canRestore && <th scope="col">{t.cv_restore}</th>}
              </tr>
            </thead>
            <tbody>
              {history.items.map((v) => (
                <tr key={v.number}>
                  <th scope="row">
                    {v.number}
                    {v.current ? ` (${t.cv_current})` : ''}
                  </th>
                  <td>
                    {v.publishedAt ? formatWhen(v.publishedAt, lang) : '-'}
                    {v.publishedBy ? ` · ${v.publishedBy.fullName}` : ''}
                  </td>
                  <td>
                    {t[`cv_via_${v.via}`] ?? v.via}
                    {v.restoredFrom ? ` · ${t.cv_restoredFrom.replace('{n}', String(v.restoredFrom))}` : ''}
                  </td>
                  <td>
                    <details>
                      <summary>
                        {t.cv_view} {v.number}
                      </summary>
                      <dl className="facts">
                        {rows.map((f) => (
                          <div key={f} className="fact">
                            <dt>{label(f)}</dt>
                            <dd>{valueText(t, lang, v.content, f, names)}</dd>
                          </div>
                        ))}
                      </dl>
                    </details>
                  </td>
                  {canRestore && (
                    <td>
                      {record.status !== 'ARCHIVED' && record.status !== 'INACTIVE' && canBringBack(v) && (
                        <div className="row-actions">
                          <button type="button" className="button--secondary" onClick={() => begin({ kind: 'restore', number: v.number })}>
                            {t.cv_restore} {v.number}
                          </button>
                        </div>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {history?.nextCursor && (
        <button type="button" className="button--secondary" onClick={() => loadHistory(history.nextCursor)}>
          {t.cf_load_more}
        </button>
      )}
    </div>
  );
}
