'use client';
// Customer statements (screen A19; PRD 14; D-0285): one statement per delivery address. Staff read by their scope; the Super Admin adds
// an opening balance (once) and corrections, and downloads a statement as an Excel file. Entries cannot be edited or removed.
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, newKey, query } from '../lib/api-client.js';
import { fetchExportFile, saveBlob } from '../lib/export-download.js';
import { exportFailure, exportFileName, isFinal } from '../lib/export-rules.js';
import { formatDay, formatPaise } from '../lib/format.js';
import { messages } from '../lib/i18n.js';
import { balanceText, entryBody, ledgerFailure, withBalance, withOlder } from '../lib/ledger-rules.js';
import { loadAll } from '../lib/lookups.js';
import useStepUp from './use-step-up.js';

const IST_DAY = (iso) => new Date(new Date(iso).getTime() + 330 * 60000).toISOString().slice(0, 10);
const EMPTY = { amount: '', side: 'DEBIT', date: '', reason: '' };
const addressOf = (whole, id) => {
  const a = whole.accounts.find((x) => x.id === id);
  return a ? [a.addressLabel, a.pinCode].filter(Boolean).join(', ') : '';
};

export default function LedgersAdmin({ lang, canConfigure = false, canExport = false }) {
  const t = messages[lang];
  const { guard, panel } = useStepUp(lang);
  const [customers, setCustomers] = useState([]);
  const [customerId, setCustomerId] = useState('');
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | failed
  const [open, setOpen] = useState(null); // the statement on screen
  const [whole, setWhole] = useState(null); // all of one customer's addresses together
  const [form, setForm] = useState(null); // { kind: 'opening' | 'adjust', ...typed }
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const key = useRef({ sig: '', key: '' });
  const said = useRef(null);
  const latest = useRef(0);

  const load = useCallback(
    async (cursor) => {
      const ticket = ++latest.current;
      const res = await apiGet(`/admin/ledgers${query({ customerId, limit: 25, cursor })}`);
      if (ticket !== latest.current) return;
      if (!res.ok) return setState(res.status === 403 ? 'denied' : 'failed');
      const items = res.page?.items ?? [];
      setRows((prev) => (cursor ? [...prev, ...items] : items));
      setNext(res.page?.nextCursor ?? null);
      return setState('ready');
    },
    [customerId],
  );
  useEffect(() => {
    // Fetching when the customer changes is the point of this effect; the setters run after the answer arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(null);
  }, [load]);
  useEffect(() => {
    loadAll('/admin/customers', {}).then((r) => setCustomers(r.items));
  }, []);
  useEffect(() => {
    if (note) said.current?.focus();
  }, [note]);

  const statementPath = (id, cursor) => `/admin/ledgers/${encodeURIComponent(id)}/statement${query({ limit: 50, cursor })}`;
  const wholePath = (id, cursor) => `/admin/customers/${encodeURIComponent(id)}/statement${query({ limit: 50, cursor })}`;
  async function showWhole(id, cursor) {
    setNote('');
    const res = await apiGet(wholePath(id, cursor));
    if (!res.ok) return setNote(res.status === 404 ? 'wholeOff' : ledgerFailure(res));
    setOpen(null);
    setForm(null);
    return setWhole((prev) => (cursor && prev ? { ...withOlder(prev, res.data), customerId: id } : { ...res.data, customerId: id }));
  }
  async function show(id) {
    setNote('');
    setWhole(null);
    setForm(null);
    const res = await apiGet(statementPath(id));
    if (!res.ok) return setNote(ledgerFailure(res));
    return setOpen(res.data);
  }
  async function older() {
    const res = await apiGet(statementPath(open.account.id, open.nextCursor));
    if (!res.ok) return setNote(ledgerFailure(res));
    return setOpen(withOlder(open, res.data));
  }

  function save(e) {
    e.preventDefault();
    const checked = entryBody(form.kind, open.account.id, form);
    if (checked.problem) return setNote(checked.problem);
    const path =
      form.kind === 'opening' ? `/admin/ledgers/${encodeURIComponent(open.account.id)}/opening-balance` : '/admin/ledger-adjustments';
    const sig = `${path}:${JSON.stringify(checked.body)}`;
    if (key.current.sig !== sig) key.current = { sig, key: newKey() };
    setBusy(true);
    setNote('');
    return guard(
      () => apiSend('POST', path, checked.body, { idempotencyKey: key.current.key }),
      async (res) => {
        setBusy(false);
        if (!res.ok) return setNote(ledgerFailure(res));
        key.current = { sig: '', key: '' };
        await show(open.account.id);
        await load(null);
        return setNote('saved');
      },
    );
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
        apiSend('POST', '/admin/exports', { exportType: 'LEDGER', filters: { accountId: open.account.id } }, { idempotencyKey: newKey() }),
      (res) => (res.ok ? wait(res.data) : failed(res)),
    );
  }

  const type = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }));
  const good = ['saved', 'downloaded', 'preparing'].includes(note);
  const lines = open ? withBalance(open) : [];
  const hasOpening = open?.entries.some((e) => e.entryType === 'OPENING_BALANCE');
  return (
    <section aria-labelledby="led-h">
      <h1 id="led-h">{t.led_title}</h1>
      <p>{t.led_intro}</p>
      <div className="filters">
        <label>
          {t.ordl_customer}
          <select
            value={customerId}
            onChange={(e) => {
              setState('loading');
              setRows([]);
              setNext(null);
              setOpen(null);
              setWhole(null);
              setForm(null);
              setCustomerId(e.target.value);
            }}
          >
            <option value="">{t.users_any}</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {[c.fullName, c.businessName].filter(Boolean).join(' - ')}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p role="status" aria-live="polite" className="table-note">
        {state === 'loading' && t.users_loading}
        {state === 'ready' && rows.length === 0 && t.led_empty}
        {state === 'ready' && rows.length > 0 && `${t.users_showing}: ${rows.length}`}
      </p>
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.ordl_denied}
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="form-error">
          {t.errDown}{' '}
          <button type="button" onClick={() => load(null)}>
            {t.retry}
          </button>
        </p>
      )}
      {rows.length > 0 && (
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.led_title}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.ordl_customer}</th>
                <th scope="col">{t.led_address}</th>
                <th scope="col">{t.led_balance}</th>
                <th scope="col">{t.cashl_action}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id}>
                  <th scope="row">{a.customerName ?? '-'}</th>
                  <td>{[a.addressLabel, a.pinCode].filter(Boolean).join(', ')}</td>
                  <td>{balanceText(t, a.balancePaise, lang)}</td>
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
      {customerId && rows.length > 1 && (
        <button type="button" className="button--secondary" onClick={() => showWhole(customerId)}>
          {t.led_whole}
        </button>
      )}
      {next && (
        <button type="button" onClick={() => load(next)}>
          {t.users_more}
        </button>
      )}

      {whole && (
        <section className="panel" aria-labelledby="led-all-h">
          <h2 id="led-all-h">{[whole.accounts[0]?.customerName, t.led_whole].filter(Boolean).join(' - ')}</h2>
          <p className="table-note">
            {t.led_balance}: {balanceText(t, whole.closingBalancePaise, lang)}
          </p>
          {whole.nextCursor && (
            <button type="button" className="button--secondary" onClick={() => showWhole(whole.customerId, whole.nextCursor)}>
              {t.led_older}
            </button>
          )}
          {whole.entries.length === 0 ? (
            <p>{t.led_noEntries}</p>
          ) : (
            <div className="table-wrap" tabIndex={0} role="region" aria-label={t.led_entries}>
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">{t.led_date}</th>
                    <th scope="col">{t.led_address}</th>
                    <th scope="col">{t.led_entry}</th>
                    <th scope="col">{t.led_debit}</th>
                    <th scope="col">{t.led_credit}</th>
                    <th scope="col">{t.led_after}</th>
                  </tr>
                </thead>
                <tbody>
                  {withBalance(whole).map((e) => (
                    <tr key={e.id}>
                      <td>{formatDay(IST_DAY(e.postedAt), lang)}</td>
                      <td>{addressOf(whole, e.ledgerAccountId)}</td>
                      <th scope="row">{t[`led_type_${e.entryType}`] ?? e.entryType}</th>
                      <td>{e.side === 'DEBIT' ? formatPaise(e.amountPaise, lang) : ''}</td>
                      <td>{e.side === 'CREDIT' ? formatPaise(e.amountPaise, lang) : ''}</td>
                      <td>{balanceText(t, e.balancePaise, lang)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="table-note">{t.led_wholeNote}</p>
        </section>
      )}

      {open && (
        <section className="panel" aria-labelledby="led-st-h">
          <h2 id="led-st-h">{[open.account.customerName, open.account.addressLabel, open.account.pinCode].filter(Boolean).join(' - ')}</h2>
          <dl className="facts">
            <div className="fact">
              <dt>{t.led_opening}</dt>
              <dd>{balanceText(t, open.openingBalancePaise, lang)}</dd>
            </div>
            <div className="fact">
              <dt>{t.led_debitTotal}</dt>
              <dd>{formatPaise(open.debitTotalPaise, lang)}</dd>
            </div>
            <div className="fact">
              <dt>{t.led_creditTotal}</dt>
              <dd>{formatPaise(open.creditTotalPaise, lang)}</dd>
            </div>
            <div className="fact">
              <dt>{t.led_balance}</dt>
              <dd>{balanceText(t, open.closingBalancePaise, lang)}</dd>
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
                    <th scope="col">{t.led_debit}</th>
                    <th scope="col">{t.led_credit}</th>
                    <th scope="col">{t.led_after}</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((e) => (
                    <tr key={e.id}>
                      <td>{formatDay(IST_DAY(e.postedAt), lang)}</td>
                      <th scope="row">{t[`led_type_${e.entryType}`] ?? e.entryType}</th>
                      <td>
                        {e.description ?? ''}
                        {e.createdBy ? <p className="table-note">{e.createdBy.displayName}</p> : null}
                      </td>
                      <td>{e.side === 'DEBIT' ? formatPaise(e.amountPaise, lang) : ''}</td>
                      <td>{e.side === 'CREDIT' ? formatPaise(e.amountPaise, lang) : ''}</td>
                      <td>{balanceText(t, e.balancePaise, lang)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="table-note">{t.led_notInvoice}</p>
          <div className="actions">
            {canConfigure && !hasOpening && (
              <button type="button" className="button--secondary" onClick={() => setForm({ ...EMPTY, kind: 'opening' })}>
                {t.led_addOpening}
              </button>
            )}
            {canConfigure && (
              <button type="button" className="button--secondary" onClick={() => setForm({ ...EMPTY, kind: 'adjust' })}>
                {t.led_addAdjust}
              </button>
            )}
            {canExport && (
              <button type="button" className="button--secondary" onClick={download} disabled={busy}>
                {t.led_export}
              </button>
            )}
          </div>
          {form && (
            <form method="post" onSubmit={save} noValidate aria-labelledby="led-form-h">
              <h3 id="led-form-h">{form.kind === 'opening' ? t.led_addOpening : t.led_addAdjust}</h3>
              <p className="table-note">{t.led_formHelp}</p>
              <label>
                {t.led_side}
                <select value={form.side} onChange={type('side')}>
                  <option value="DEBIT">{t.led_sideDebit}</option>
                  <option value="CREDIT">{t.led_sideCredit}</option>
                </select>
              </label>
              <label>
                {t.cashl_amount}
                <input inputMode="decimal" value={form.amount} onChange={type('amount')} maxLength={10} autoComplete="off" />
              </label>
              {form.kind === 'opening' && (
                <label>
                  {t.led_asOn}
                  <input type="date" value={form.date} onChange={type('date')} />
                </label>
              )}
              <label>
                {t.cash_reason}
                <input value={form.reason} onChange={type('reason')} maxLength={500} autoComplete="off" />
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
        {note && t[`led_msg_${note}`]}
      </p>
      {panel}
    </section>
  );
}
