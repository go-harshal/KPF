'use client';
// Data centre, exports (A24): ask for an Excel file of the monthly or yearly sales report, watch it get ready, download it. Super Admin
// only; asking and downloading both need a fresh authenticator check, which the page asks for. The API keeps no list of past jobs
// for the page to read, so this page lists the jobs asked for since it was opened; a file is kept 15 minutes after it is ready.
// The file is fetched with the person's own session and saved from memory; it is never put in a link anyone else could open.
import { useEffect, useRef, useState } from 'react';
import { apiGet, apiSend, formatWhen } from '../lib/api-client.js';
import {
  buildExportRequest,
  currentFinancialStart,
  CUSTOMER_TYPES,
  EXPORT_TYPES,
  exportFailure,
  exportFileName,
  exportPath,
  financialYearLabel,
  isFinal,
  lastYears,
} from '../lib/export-rules.js';
import { messages } from '../lib/i18n.js';
import useStepUp from './use-step-up.js';

const newKey = () =>
  globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}-kpf`;

async function fetchFile(id) {
  let res;
  try {
    res = await fetch(`/bff/api/admin/exports/${encodeURIComponent(id)}/download`, { credentials: 'same-origin' });
  } catch {
    return { ok: false, status: 0, code: 'NETWORK' };
  }
  if (res.ok) return { ok: true, status: 200, blob: await res.blob() };
  const body = await res.json().catch(() => null);
  return { ok: false, status: res.status, code: body?.code ?? null };
}

export default function ExportsPanel({ lang }) {
  const t = messages[lang];
  const { guard, panel: stepUp } = useStepUp(lang);
  const [now] = useState(() => new Date());
  const fy = currentFinancialStart(now);
  const [type, setType] = useState('SALES_MONTHLY');
  const [year, setYear] = useState(String(now.getFullYear()));
  const [month, setMonth] = useState(String(now.getMonth() + 1));
  const [financialYear, setFinancialYear] = useState(financialYearLabel(fy));
  const [customerType, setCustomerType] = useState('');
  const [audit, setAudit] = useState({ fromDay: '', toDay: '', module: '', action: '' });
  const editAudit = (name) => (e) => {
    const value = e.target.value;
    setAudit((a) => ({ ...a, [name]: value }));
    setProblems([]);
  };
  const [problems, setProblems] = useState([]);
  const [busy, setBusy] = useState(false);
  const [jobs, setJobs] = useState([]);
  const [message, setMessage] = useState('');
  const key = useRef({ sig: '', key: '' });
  const note = useRef(null);
  const waiting = jobs.some((j) => !isFinal(j.status));

  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setInterval(async () => {
      const open = jobs.filter((j) => !isFinal(j.status));
      const fresh = await Promise.all(open.map((j) => apiGet(`/admin/exports/${encodeURIComponent(j.id)}`)));
      setJobs((all) => all.map((j) => fresh.find((r, i) => r.ok && open[i].id === j.id)?.data ?? j));
    }, 2500);
    return () => clearInterval(timer);
  }, [waiting, jobs]);
  useEffect(() => {
    if (message) note.current?.focus();
  }, [message]);

  function submit(e) {
    e.preventDefault();
    const checked = buildExportRequest(type, { year, month, financialYear, customerType, ...audit });
    if (checked.problems.length) return setProblems(checked.problems);
    setProblems([]);
    setMessage('');
    setBusy(true);
    const sig = JSON.stringify(checked.body);
    if (key.current.sig !== sig) key.current = { sig, key: newKey() };
    guard(
      () => apiSend('POST', exportPath(type), checked.body, { idempotencyKey: key.current.key }),
      (res) => {
        setBusy(false);
        if (res.ok) {
          key.current = { sig: '', key: '' };
          setJobs((all) => (all.some((j) => j.id === res.data.id) ? all : [res.data, ...all]));
          return setMessage('asked');
        }
        setMessage(exportFailure(res.status, res.code));
      },
    );
  }

  function download(job) {
    setMessage('');
    guard(
      () => fetchFile(job.id),
      (res) => {
        if (!res.ok) return setMessage(exportFailure(res.status, res.code));
        const url = URL.createObjectURL(res.blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = exportFileName(job);
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        setMessage('saved');
      },
    );
  }

  const years = lastYears(now.getFullYear());
  const fys = lastYears(fy).map(financialYearLabel);
  const good = ['asked', 'saved'].includes(message);
  return (
    <section aria-labelledby="ex-h">
      <h1 id="ex-h">{t.xp_title}</h1>
      <p>{t.xp_intro}</p>
      <form className="panel" onSubmit={submit} noValidate aria-labelledby="ex-form-h">
        <h2 id="ex-form-h">{t.xp_new}</h2>
        <label>
          {t.xp_report}
          <select
            value={type}
            onChange={(e) => {
              setType(e.target.value);
              setProblems([]);
            }}
          >
            {EXPORT_TYPES.map((x) => (
              <option key={x} value={x}>
                {t[`xp_type_${x}`]}
              </option>
            ))}
          </select>
        </label>
        {type === 'AUDIT' ? (
          <>
            <label>
              {t.aud_from}
              <input type="date" value={audit.fromDay} max={audit.toDay || undefined} onChange={editAudit('fromDay')} />
            </label>
            <label>
              {t.aud_to}
              <input type="date" value={audit.toDay} min={audit.fromDay || undefined} onChange={editAudit('toDay')} />
            </label>
            <label>
              {t.aud_module}
              <input type="text" value={audit.module} onChange={editAudit('module')} maxLength={100} />
            </label>
            <label>
              {t.aud_action}
              <input type="text" value={audit.action} onChange={editAudit('action')} maxLength={100} />
            </label>
            <p className="table-note">{t.xp_audit_help}</p>
          </>
        ) : type === 'SALES_MONTHLY' ? (
          <>
            <label>
              {t.xp_year}
              <select value={year} onChange={(e) => setYear(e.target.value)}>
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t.xp_month}
              <select value={month} onChange={(e) => setMonth(e.target.value)}>
                {Array.from({ length: 12 }, (_, i) => (
                  <option key={i + 1} value={String(i + 1)}>
                    {new Intl.DateTimeFormat(lang === 'hi' ? 'hi-IN' : 'en-IN', { month: 'long', timeZone: 'UTC' }).format(
                      new Date(Date.UTC(2026, i, 1)),
                    )}
                  </option>
                ))}
              </select>
            </label>
          </>
        ) : (
          <label>
            {t.xp_fy}
            <select value={financialYear} onChange={(e) => setFinancialYear(e.target.value)}>
              {fys.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
        )}
        {type !== 'AUDIT' && (
          <label>
            {t.xp_ctype}
            <select value={customerType} onChange={(e) => setCustomerType(e.target.value)}>
              <option value="">{t.users_any}</option>
              {CUSTOMER_TYPES.map((c) => (
                <option key={c} value={c}>
                  {t[`ctype_${c}`]}
                </option>
              ))}
            </select>
          </label>
        )}
        {problems.length > 0 && (
          <div role="alert">
            <ul className="reasons">
              {problems.map((p) => (
                <li key={p}>{t[`xp_problem_${p}`] ?? p}</li>
              ))}
            </ul>
          </div>
        )}
        <div className="actions">
          <button type="submit" disabled={busy} aria-disabled={busy}>
            {busy ? t.users_loading : t.xp_ask}
          </button>
        </div>
      </form>
      <p role={message && !good ? 'alert' : 'status'} ref={note} tabIndex={-1} className={message && !good ? 'form-error' : 'table-note'}>
        {message && t[`xp_msg_${message}`]}
      </p>
      {jobs.length > 0 && (
        <div className="table-wrap" tabIndex={0} role="region" aria-label={t.xp_jobs}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">{t.xp_report}</th>
                <th scope="col">{t.xp_asked}</th>
                <th scope="col">{t.ord_status}</th>
                <th scope="col">{t.xp_until}</th>
                <th scope="col">{t.xp_action}</th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((j) => (
                <tr key={j.id}>
                  <th scope="row">{t[`xp_type_${j.exportType}`] ?? j.exportType}</th>
                  <td>{formatWhen(j.createdAt, lang)}</td>
                  <td>{t[`xp_status_${j.status}`] ?? j.status}</td>
                  <td>{j.status === 'READY' && j.expiresAt ? formatWhen(j.expiresAt, lang) : '-'}</td>
                  <td>
                    {j.status === 'READY' && (
                      <button type="button" onClick={() => download(j)}>
                        {t.xp_download}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="table-note">{t.xp_imports}</p>
      {stepUp}
    </section>
  );
}
