'use client';
// Support ticket analytics (PRD 18.2): counts, ageing, response and resolution times, and counts by category, priority, manager,
// District, PIN code and customer. The API records that the report was viewed, so it is asked only when the button is pressed.
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { apiGet, formatWhen, query } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';

const DIMENSIONS = ['CATEGORY', 'PRIORITY', 'MANAGER', 'DISTRICT', 'PIN_CODE', 'CUSTOMER'];

export default function TicketReport({ lang }) {
  const t = messages[lang];
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [state, setState] = useState('idle'); // idle | loading | ready | denied | invalid | failed
  const [report, setReport] = useState(null);
  const latest = useRef(0);
  const heading = useRef(null);

  async function show(e) {
    e.preventDefault();
    if (Boolean(from) !== Boolean(to)) return setState('invalid');
    const request = ++latest.current;
    setState('loading');
    const res = await apiGet(`/admin/reports/tickets${query(from ? { from, to } : {})}`);
    if (request !== latest.current) return;
    if (!res.ok) return setState(res.status === 403 ? 'denied' : res.status === 422 ? 'invalid' : 'failed');
    setReport(res.data);
    setState('ready');
  }
  useEffect(() => {
    if (state === 'ready') heading.current?.focus();
  }, [state, report]);

  const fact = (label, value) => (
    <div className="fact" key={label}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
  const hours = (v) => (v === null || v === undefined ? t.tr_none : v);
  const name = (dimension, key) => {
    if (!key) return t.sl_unassigned;
    return dimension === 'PRIORITY' ? (t[`tprio_${key}`] ?? key) : key;
  };
  const table = (dimension) => {
    const list = report.breakdown.filter((r) => r.dimension === dimension);
    const caption = t[`tr_by_${dimension}`];
    return (
      <div key={dimension}>
        <h2>{caption}</h2>
        {list.length === 0 ? (
          <p className="table-note">{t.tr_nothing}</p>
        ) : (
          <div className="table-wrap" tabIndex={0} role="region" aria-label={caption}>
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">{t[`tr_dim_${dimension}`]}</th>
                  <th scope="col">{t.tr_opened}</th>
                  <th scope="col">{t.tr_openNow}</th>
                  <th scope="col">{t.tr_resolved}</th>
                </tr>
              </thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.id}>
                    <th scope="row">{name(dimension, r.key)}</th>
                    <td>{r.opened}</td>
                    <td>{r.openNow}</td>
                    <td>{r.resolved}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  };

  return (
    <section aria-labelledby="tr-h">
      <p>
        <Link href="/portal/reports">{t.sl_title}</Link>
      </p>
      <h1 id="tr-h">{t.tr_title}</h1>
      <p>{t.tr_intro}</p>
      <form method="post" className="filters" onSubmit={show} noValidate>
        <label>
          {t.tr_from}
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label>
          {t.tr_to}
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <button type="submit" disabled={state === 'loading'} aria-disabled={state === 'loading'}>
          {state === 'loading' ? t.users_loading : t.sl_show}
        </button>
      </form>
      {(state === 'denied' || state === 'invalid' || state === 'failed') && (
        <p role="alert" className="form-error">
          {state === 'denied' ? t.sl_denied : state === 'invalid' ? t.tr_invalid : t.errDown}
        </p>
      )}
      {state === 'ready' && report && (
        <>
          <h2 tabIndex={-1} ref={heading}>
            {`${t.sl_period}: ${report.from} – ${report.to}`}
          </h2>
          <dl className="facts totals">
            {fact(t.tr_opened, report.opened)}
            {fact(t.tr_resolved, report.resolved)}
            {fact(t.tr_openNow, report.openNow)}
            {fact(t.tr_escalated, report.escalatedNow)}
            {fact(t.tr_reopened, report.reopenedNow)}
            {fact(t.tr_awaiting, report.awaitingFirstResponse)}
            {fact(t.tr_firstHours, hours(report.averageFirstResponseHours))}
            {fact(t.tr_resolveHours, hours(report.averageResolutionHours))}
            {fact(t.sl_generated, formatWhen(report.generatedAt, lang))}
          </dl>
          {report.truncated && <p className="table-note">{t.tr_truncated}</p>}
          <h2>{t.tr_ageing}</h2>
          <dl className="facts totals">{report.ageing.map((a) => fact(t[`tr_age_${a.band}`], a.count))}</dl>
          {DIMENSIONS.map(table)}
        </>
      )}
    </section>
  );
}
