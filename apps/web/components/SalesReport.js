'use client';
// Sales reports (A20): one calendar month or one financial year, as the server totals them. Viewing a report is audited by the API,
// so the page asks only when the person presses the button, never on every change of a choice. Orders are counted by the day they
// were placed; cancelled and rejected orders are left out; refunds show zero until refunds exist (all stated on the page).
import Link from 'next/link';
import { Fragment, useEffect, useRef, useState } from 'react';
import { apiGet, formatWhen, query } from '../lib/api-client.js';
import { formatPaise } from '../lib/format.js';
import { buildExportRequest, currentFinancialStart, CUSTOMER_TYPES, financialYearLabel, lastYears } from '../lib/export-rules.js';
import { messages } from '../lib/i18n.js';

const MORE = ['PRODUCT', 'VARIANT', 'CATEGORY', 'PRICING_CLASS', 'CUSTOMER', 'DISTRICT', 'TALUKA', 'MARKETING_MEMBER', 'MANAGER'];

export default function SalesReport({ lang }) {
  const t = messages[lang];
  const [now] = useState(() => new Date());
  const fy = currentFinancialStart(now);
  const [type, setType] = useState('SALES_MONTHLY');
  const [year, setYear] = useState(String(now.getFullYear()));
  const [month, setMonth] = useState(String(now.getMonth() + 1));
  const [financialYear, setFinancialYear] = useState(financialYearLabel(fy));
  const [customerType, setCustomerType] = useState('');
  const [problems, setProblems] = useState([]);
  const [state, setState] = useState('idle'); // idle | loading | ready | denied | invalid | failed
  const [report, setReport] = useState(null);
  const latest = useRef(0);
  const heading = useRef(null);

  async function show(e) {
    e.preventDefault();
    const checked = buildExportRequest(type, { year, month, financialYear, customerType });
    if (checked.problems.length) return setProblems(checked.problems);
    setProblems([]);
    const ticket = ++latest.current;
    setState('loading');
    const path = type === 'SALES_MONTHLY' ? '/admin/reports/sales/monthly' : '/admin/reports/sales/yearly';
    const res = await apiGet(`${path}${query(checked.body.filters)}`);
    if (ticket !== latest.current) return;
    if (!res.ok) return setState(res.status === 403 ? 'denied' : res.status === 422 ? 'invalid' : 'failed');
    setReport(res.data);
    setState('ready');
  }
  useEffect(() => {
    if (state === 'ready') heading.current?.focus();
  }, [state, report]);

  const money = (p) => formatPaise(p, lang);
  const rows = (dimension) => (report?.breakdown ?? []).filter((r) => r.dimension === dimension);
  const table = (dimension, caption, label) => {
    const list = rows(dimension);
    return (
      <>
        <h2>{caption}</h2>
        {list.length === 0 ? (
          <p className="table-note">{t.sl_none}</p>
        ) : (
          <div className="table-wrap" tabIndex={0} role="region" aria-label={caption}>
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">{label}</th>
                  <th scope="col">{t.sl_orders}</th>
                  <th scope="col">{t.sl_gross}</th>
                  <th scope="col">{t.sl_discount}</th>
                  <th scope="col">{t.sl_net}</th>
                </tr>
              </thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.id ?? r.key}>
                    <th scope="row">{dimension === 'CUSTOMER_TYPE' ? (t[`ctype_${r.key}`] ?? r.key) : r.key || t.sl_unassigned}</th>
                    <td>{r.orders}</td>
                    <td>{money(r.grossSalesPaise)}</td>
                    <td>{money(r.discountPaise)}</td>
                    <td>{money(r.netSalesPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </>
    );
  };
  const fact = (label, value) => (
    <div className="fact">
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
  return (
    <section aria-labelledby="sr-h">
      <h1 id="sr-h">{t.sl_title}</h1>
      <p>{t.sl_intro}</p>
      <form method="post" className="filters" onSubmit={show} noValidate>
        <label>
          {t.xp_report}
          <select value={type} onChange={(e) => setType(e.target.value)}>
            <option value="SALES_MONTHLY">{t.xp_type_SALES_MONTHLY}</option>
            <option value="SALES_YEARLY">{t.xp_type_SALES_YEARLY}</option>
          </select>
        </label>
        {type === 'SALES_MONTHLY' ? (
          <>
            <label>
              {t.xp_year}
              <select value={year} onChange={(e) => setYear(e.target.value)}>
                {lastYears(now.getFullYear()).map((y) => (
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
              {lastYears(fy)
                .map(financialYearLabel)
                .map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
            </select>
          </label>
        )}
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
        <button type="submit" disabled={state === 'loading'} aria-disabled={state === 'loading'}>
          {state === 'loading' ? t.users_loading : t.sl_show}
        </button>
      </form>
      {problems.length > 0 && (
        <div role="alert">
          <ul className="reasons">
            {problems.map((p) => (
              <li key={p}>{t[`xp_problem_${p}`] ?? p}</li>
            ))}
          </ul>
        </div>
      )}
      <p className="table-note">{t.sl_basis}</p>
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.sl_denied}
        </p>
      )}
      {state === 'invalid' && (
        <p role="alert" className="form-error">
          {t.xp_msg_invalid}
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="form-error">
          {t.errDown}
        </p>
      )}
      {state === 'ready' && report && (
        <>
          <h2 tabIndex={-1} ref={heading}>
            {`${t.sl_period}: ${report.period}`}
          </h2>
          <dl className="facts totals">
            {fact(t.sl_orders, report.totalOrders)}
            {fact(t.sl_gross, money(report.grossSalesPaise))}
            {fact(t.sl_discount, money(report.discountPaise))}
            {fact(t.sl_refund, money(report.refundPaise))}
            {fact(t.sl_net, money(report.netSalesPaise))}
            {fact(t.sl_invoiced, money(report.invoicedPaise))}
            {fact(t.sl_collected, money(report.collectedPaise))}
            {report.generatedAt && fact(t.sl_generated, formatWhen(report.generatedAt, lang))}
          </dl>
          {table('CUSTOMER_TYPE', t.sl_byType, t.ordl_type)}
          {table('PIN_CODE', t.sl_byPin, t.ord_pin)}
          {MORE.map((d) => (
            <Fragment key={d}>{table(d, t[`sl_by_${d}`], t[`sl_dim_${d}`])}</Fragment>
          ))}
          <p>
            <Link href="/portal/data">{t.sl_toExcel}</Link>
          </p>
        </>
      )}
    </section>
  );
}
