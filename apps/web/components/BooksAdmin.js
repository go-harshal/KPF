'use client';
// Cash, bank, expense and supplier statements (PRD 14.1; D-0290). Super Admin only. Entries are only added; counter cash appears on
// the cash statement by itself. A statement can be downloaded as an Excel file.
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, newKey, query } from '../lib/api-client.js';
import { bookBalance, bookEntryBody, bookFailure, isFixed, NEW_KINDS, newStatementBody, sideChoices } from '../lib/book-rules.js';
import { fetchExportFile, saveBlob } from '../lib/export-download.js';
import { exportFailure, exportFileName, isFinal } from '../lib/export-rules.js';
import { formatDay, formatPaise } from '../lib/format.js';
import { messages } from '../lib/i18n.js';
import { withBalance, withOlder } from '../lib/ledger-rules.js';
import useStepUp from './use-step-up.js';

const IST_DAY = (iso) => new Date(new Date(iso).getTime() + 330 * 60000).toISOString().slice(0, 10);
const NEW_ENTRY = { entryType: 'ENTRY', amount: '', side: 'DEBIT', date: '', note: '' };

export default function BooksAdmin({ lang }) {
  const t = messages[lang];
  const { guard, panel } = useStepUp(lang);
  const [rows, setRows] = useState([]);
  const [state, setState] = useState('loading'); // loading | ready | denied | failed
  const [adding, setAdding] = useState(null); // { kind, name } while a new statement is typed
  const [open, setOpen] = useState(null); // the statement on screen
  const [form, setForm] = useState(null); // the entry being typed
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const key = useRef({ sig: '', key: '' });
  const said = useRef(null);

  const load = useCallback(async () => {
    const res = await apiGet('/admin/books');
    if (!res.ok) return setState(res.status === 403 ? 'denied' : 'failed');
    setRows(res.page?.items ?? []);
    return setState('ready');
  }, []);
  useEffect(() => {
    // Fetching on arrival is the point of this effect; the setters run after the answer arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);
  useEffect(() => {
    if (note) said.current?.focus();
  }, [note]);

  const statementPath = (id, cursor) => `/admin/books/${encodeURIComponent(id)}/statement${query({ limit: 50, cursor })}`;
  async function show(id) {
    setNote('');
    setForm(null);
    const res = await apiGet(statementPath(id));
    if (!res.ok) return setNote(bookFailure(res));
    return setOpen(res.data);
  }
  async function older() {
    const res = await apiGet(statementPath(open.account.id, open.nextCursor));
    if (!res.ok) return setNote(bookFailure(res));
    return setOpen(withOlder(open, res.data));
  }

  // One write, sent again with the same key if the same thing is submitted twice.
  function send(path, body, after) {
    const sig = `${path}:${JSON.stringify(body)}`;
    if (key.current.sig !== sig) key.current = { sig, key: newKey() };
    setBusy(true);
    setNote('');
    return guard(
      () => apiSend('POST', path, body, { idempotencyKey: key.current.key }),
      async (res) => {
        setBusy(false);
        if (!res.ok) return setNote(bookFailure(res));
        key.current = { sig: '', key: '' };
        await after(res);
        await load();
        return setNote('saved');
      },
    );
  }

  function saveStatement(e) {
    e.preventDefault();
    const checked = newStatementBody(adding);
    if (checked.problem) return setNote(checked.problem);
    return send('/admin/books', checked.body, async () => setAdding(null));
  }

  function saveEntry(e) {
    e.preventDefault();
    const checked = bookEntryBody(form);
    if (checked.problem) return setNote(checked.problem);
    return send(`/admin/books/${encodeURIComponent(open.account.id)}/entries`, checked.body, () => show(open.account.id));
  }

  // Ask for the file, wait until the background job has built it, then save it.
  function download() {
    setNote('preparing');
    setBusy(true);
    const failed = (res) => {
      setBusy(false);
      const why = exportFailure(res.status, res.code);
      setNote(why === 'cancelled' ? 'cancelled' : why === 'denied' ? 'denied' : 'exportFailed');
    };
    const collect = (job) =>
      guard(
        () => fetchExportFile(job.id),
        (res) => {
          if (!res.ok) return failed(res);
          saveBlob(res.blob, exportFileName(job));
          setBusy(false);
          return setNote('downloaded');
        },
      );
    const wait = async (job, tries = 0) => {
      if (job.status === 'READY') return collect(job);
      if (isFinal(job.status) || tries > 40) return failed({ status: 500 });
      await new Promise((done) => setTimeout(done, 2000));
      const res = await apiGet(`/admin/exports/${encodeURIComponent(job.id)}`);
      return res.ok ? wait(res.data, tries + 1) : failed(res);
    };
    guard(
      () =>
        apiSend('POST', '/admin/exports', { exportType: 'BOOK', filters: { accountId: open.account.id } }, { idempotencyKey: newKey() }),
      (res) => (res.ok ? wait(res.data) : failed(res)),
    );
  }

  const type = (setter) => (field) => (e) => setter((f) => ({ ...f, [field]: e.target.value }));
  const newField = type(setAdding);
  const entryField = type(setForm);
  const good = ['saved', 'downloaded', 'preparing'].includes(note);
  const lines = open ? withBalance(open) : [];
  const hasOpening = open?.entries.some((e) => e.entryType === 'OPENING_BALANCE');
  const kind = open?.account.kind;
  const choices = open ? sideChoices(kind) : [];
  return (
    <section aria-labelledby="bk-h">
      <h1 id="bk-h">{t.bk_title}</h1>
      <p>{t.bk_intro}</p>
      <p role="status" aria-live="polite" className="table-note">
        {state === 'loading' && t.users_loading}
      </p>
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.ordl_denied}
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="form-error">
          {t.errDown}{' '}
          <button type="button" onClick={load}>
            {t.retry}
          </button>
        </p>
      )}
      {rows.length > 0 && (
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.bk_title}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.bk_name}</th>
                <th scope="col">{t.bk_kind}</th>
                <th scope="col">{t.led_balance}</th>
                <th scope="col">{t.cashl_action}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id}>
                  <th scope="row">{isFixed(a.kind) ? t[`bk_kind_${a.kind}`] : a.name}</th>
                  <td>{t[`bk_kind_${a.kind}`]}</td>
                  <td>{bookBalance(t, a.kind, a.balancePaise, lang)}</td>
                  <td>
                    <button type="button" className="button--secondary" onClick={() => show(a.id)}>
                      {t.led_open}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {state === 'ready' && !adding && (
        <button type="button" className="button--secondary" onClick={() => setAdding({ kind: 'BANK', name: '' })}>
          {t.bk_add}
        </button>
      )}
      {adding && (
        <form method="post" onSubmit={saveStatement} noValidate aria-labelledby="bk-new-h" className="panel">
          <h2 id="bk-new-h">{t.bk_add}</h2>
          <label>
            {t.bk_kind}
            <select value={adding.kind} onChange={newField('kind')}>
              {NEW_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t[`bk_kind_${k}`]}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t.bk_name}
            <input value={adding.name} onChange={newField('name')} maxLength={80} autoComplete="off" />
          </label>
          <div className="actions">
            <button type="submit" disabled={busy} aria-disabled={busy}>
              {t.set_save}
            </button>
            <button type="button" className="button--secondary" onClick={() => setAdding(null)} disabled={busy}>
              {t.od_cancel}
            </button>
          </div>
        </form>
      )}

      {open && (
        <section className="panel" aria-labelledby="bk-st-h">
          <h2 id="bk-st-h">{isFixed(kind) ? t[`bk_kind_${kind}`] : `${t[`bk_kind_${kind}`]} - ${open.account.name}`}</h2>
          <dl className="facts">
            <div className="fact">
              <dt>{t.led_opening}</dt>
              <dd>{bookBalance(t, kind, open.openingBalancePaise, lang)}</dd>
            </div>
            <div className="fact">
              <dt>{t[choices.find(([side]) => side === 'DEBIT')[1]]}</dt>
              <dd>{formatPaise(open.debitTotalPaise, lang)}</dd>
            </div>
            <div className="fact">
              <dt>{t[choices.find(([side]) => side === 'CREDIT')[1]]}</dt>
              <dd>{formatPaise(open.creditTotalPaise, lang)}</dd>
            </div>
            <div className="fact">
              <dt>{t.led_balance}</dt>
              <dd>{bookBalance(t, kind, open.closingBalancePaise, lang)}</dd>
            </div>
          </dl>
          {open.nextCursor && (
            <button type="button" className="button--secondary" onClick={older}>
              {t.led_older}
            </button>
          )}
          {lines.length === 0 ? (
            <p>{t.led_noEntries}</p>
          ) : (
            <div className="table-wrap" tabIndex={0} role="region" aria-label={t.led_entries}>
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">{t.led_date}</th>
                    <th scope="col">{t.led_entry}</th>
                    <th scope="col">{t.led_details}</th>
                    <th scope="col">{t[choices.find(([side]) => side === 'DEBIT')[1]]}</th>
                    <th scope="col">{t[choices.find(([side]) => side === 'CREDIT')[1]]}</th>
                    <th scope="col">{t.led_after}</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((e) => (
                    <tr key={e.id}>
                      <td>{formatDay(IST_DAY(e.postedAt), lang)}</td>
                      <th scope="row">{t[`bk_type_${e.entryType}`] ?? e.entryType}</th>
                      <td>
                        {e.description ?? ''}
                        {e.createdBy ? <p className="table-note">{e.createdBy.displayName}</p> : null}
                      </td>
                      <td>{e.side === 'DEBIT' ? formatPaise(e.amountPaise, lang) : ''}</td>
                      <td>{e.side === 'CREDIT' ? formatPaise(e.amountPaise, lang) : ''}</td>
                      <td>{bookBalance(t, kind, e.balancePaise, lang)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {kind === 'GATEWAY' && <p className="table-note">{t.bk_gatewayNote}</p>}
          <p className="table-note">{t.bk_note}</p>
          <div className="actions">
            <button type="button" className="button--secondary" onClick={() => setForm({ ...NEW_ENTRY, side: choices[0][0] })}>
              {t.bk_addEntry}
            </button>
            <button type="button" className="button--secondary" onClick={download} disabled={busy}>
              {t.led_export}
            </button>
          </div>
          {form && (
            <form method="post" onSubmit={saveEntry} noValidate aria-labelledby="bk-form-h">
              <h3 id="bk-form-h">{t.bk_addEntry}</h3>
              <p className="table-note">{t.bk_formHelp}</p>
              {!hasOpening && (
                <label>
                  {t.led_entry}
                  <select value={form.entryType} onChange={entryField('entryType')}>
                    <option value="ENTRY">{t.bk_type_ENTRY}</option>
                    <option value="OPENING_BALANCE">{t.bk_type_OPENING_BALANCE}</option>
                  </select>
                </label>
              )}
              <label>
                {t.led_side}
                <select value={form.side} onChange={entryField('side')}>
                  {choices.map(([side, label]) => (
                    <option key={side} value={side}>
                      {t[label]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t.cashl_amount}
                <input inputMode="decimal" value={form.amount} onChange={entryField('amount')} maxLength={12} autoComplete="off" />
              </label>
              <label>
                {t.led_date}
                <input type="date" value={form.date} onChange={entryField('date')} />
              </label>
              <label>
                {t.bk_details}
                <input value={form.note} onChange={entryField('note')} maxLength={500} autoComplete="off" />
              </label>
              <div className="actions">
                <button type="submit" disabled={busy} aria-disabled={busy}>
                  {t.set_save}
                </button>
                <button type="button" className="button--secondary" onClick={() => setForm(null)} disabled={busy}>
                  {t.od_cancel}
                </button>
              </div>
            </form>
          )}
        </section>
      )}
      <p role={good ? 'status' : 'alert'} ref={said} tabIndex={-1} className={note && !good ? 'form-error' : 'table-note'}>
        {note && t[`bk_msg_${note}`]}
      </p>
      {panel}
    </section>
  );
}
