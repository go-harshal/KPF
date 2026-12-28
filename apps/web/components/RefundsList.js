'use client';
// Money sent back through the provider (screen A18). A refund is made from the Payments screen, against its payment; the one action
// here is the GST credit note of a completed refund (D-0353).
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, formatWhen, query } from '../lib/api-client.js';
import { fetchFile, saveBlob } from '../lib/export-download.js';
import { formatPaise } from '../lib/format.js';
import { messages } from '../lib/i18n.js';
import { REFUND_STATUSES } from '../lib/payment-rules.js';

export default function RefundsList({ lang }) {
  const t = messages[lang];
  const [status, setStatus] = useState('');
  const [rows, setRows] = useState([]);
  const [next, setNext] = useState(null);
  const [state, setState] = useState('loading'); // loading | ready | denied | failed
  const latest = useRef(0);
  const [asking, setAsking] = useState(null); // the id of the refund whose credit note is being confirmed
  const [working, setWorking] = useState(null);
  const [problem, setProblem] = useState(null); // a message key

  const load = useCallback(
    async (cursor) => {
      const ticket = ++latest.current;
      const res = await apiGet(`/admin/refunds${query({ status, limit: 25, cursor })}`);
      if (ticket !== latest.current) return;
      if (!res.ok) return setState(res.status === 403 ? 'denied' : 'failed');
      const items = res.page?.items ?? [];
      setRows((prev) => (cursor ? [...prev, ...items] : items));
      setNext(res.page?.nextCursor ?? null);
      return setState('ready');
    },
    [status],
  );
  useEffect(() => {
    // Fetching when the filter changes is the point of this effect; the setters run after the answer arrives.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(null);
  }, [load]);

  async function issue(r) {
    setWorking(r.id);
    setProblem(null);
    const res = await apiSend('POST', `/admin/refunds/${encodeURIComponent(r.id)}/credit-note`);
    setWorking(null);
    setAsking(null);
    if (!res.ok) return setProblem(res.code === 'CREDIT_TOO_LARGE' ? 'refl_noteTooLarge' : 'refl_noteFailed');
    return setRows((prev) =>
      prev.map((x) =>
        x.id === r.id ? { ...x, creditNoteDue: false, creditNoteId: res.data.id, creditNoteNumber: res.data.creditNoteNumber } : x,
      ),
    );
  }

  async function download(r, language) {
    setWorking(r.id);
    setProblem(null);
    const res = await fetchFile(`/bff/api/admin/credit-notes/${encodeURIComponent(r.creditNoteId)}/download?language=${language}`);
    setWorking(null);
    if (!res.ok) return setProblem('errDown');
    return saveBlob(res.blob, `${r.creditNoteNumber.replaceAll('/', '-')}${language === 'hi' ? '-hi' : ''}.pdf`);
  }

  function creditNote(r) {
    if (r.creditNoteNumber)
      return (
        <>
          <div>{r.creditNoteNumber}</div>
          <div className="actions">
            {['en', 'hi'].map((language) => (
              <button
                key={language}
                type="button"
                className="button--secondary"
                disabled={working !== null}
                aria-label={`${t[language === 'hi' ? 'refl_noteHi' : 'refl_noteEn']}: ${r.creditNoteNumber}`}
                onClick={() => download(r, language)}
              >
                {t[language === 'hi' ? 'refl_noteHi' : 'refl_noteEn']}
              </button>
            ))}
          </div>
        </>
      );
    if (!r.creditNoteDue) return '-';
    if (asking !== r.id)
      return (
        <button type="button" className="button--secondary" disabled={working !== null} onClick={() => setAsking(r.id)}>
          {t.refl_noteIssue}
        </button>
      );
    return (
      <div role="group" aria-label={t.refl_noteIssue}>
        <p>{t.refl_noteAsk.replace('{invoice}', r.invoiceNumber)}</p>
        <div className="actions">
          <button type="button" disabled={working !== null} onClick={() => issue(r)}>
            {t.refl_noteYes}
          </button>
          <button type="button" className="button--secondary" disabled={working !== null} onClick={() => setAsking(null)}>
            {t.refl_noteNo}
          </button>
        </div>
      </div>
    );
  }

  return (
    <section aria-labelledby="refl-h">
      <h1 id="refl-h">{t.refl_title}</h1>
      <p>{t.refl_intro}</p>
      <p>{t.refl_noteHelp}</p>
      <div className="filters">
        <label>
          {t.cashl_status}
          <select
            value={status}
            onChange={(e) => {
              setState('loading');
              setRows([]);
              setNext(null);
              setStatus(e.target.value);
            }}
          >
            <option value="">{t.users_any}</option>
            {REFUND_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t[`rstatus_${s}`]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p role="status" aria-live="polite" className="table-note">
        {state === 'loading' && t.users_loading}
        {state === 'ready' && rows.length === 0 && t.refl_empty}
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
      {problem && (
        <p role="alert" className="form-error">
          {t[problem]}
        </p>
      )}
      {rows.length > 0 && (
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.refl_title}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.refl_reference}</th>
                <th scope="col">{t.cashl_amount}</th>
                <th scope="col">{t.cashl_status}</th>
                <th scope="col">{t.payl_reason}</th>
                <th scope="col">{t.refl_by}</th>
                <th scope="col">{t.refl_done}</th>
                <th scope="col">{t.refl_note}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <th scope="row">
                    <code>{r.providerRefundId ?? r.id}</code>
                  </th>
                  <td>{formatPaise(r.amountPaise, lang)}</td>
                  <td>{t[`rstatus_${r.status}`] ?? r.status}</td>
                  <td>{r.reason}</td>
                  <td>{r.approvedBy?.displayName ?? '-'}</td>
                  <td>{r.processedAt ? formatWhen(r.processedAt, lang) : '-'}</td>
                  <td>{creditNote(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {next && (
        <button type="button" onClick={() => load(next)}>
          {t.users_more}
        </button>
      )}
    </section>
  );
}
