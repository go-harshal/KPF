'use client';
// Dashboard (A02): the KPI cards the API returns for this person's role and the chosen period. The server decides which cards a role
// gets and computes every figure; this screen only shows them. The chart and action queue have their own operations and the recent
// orders come from the orders list (D-0146). Payments needing review and low stock are not shown: the API cannot say yet.
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, formatWhen, query } from '../lib/api-client.js';
import { changeText } from '../lib/dashboard-compare.js';
import { formatDay, formatKpi } from '../lib/format.js';
import { messages } from '../lib/i18n.js';
import ActionQueue from './ActionQueue.js';
import KpiChooser from './KpiChooser.js';
import RecentOrders from './RecentOrders.js';
import TrendChart from './TrendChart.js';

const RANGES = ['TODAY', 'YESTERDAY', 'WEEK', 'MONTH', 'QUARTER', 'FINANCIAL_YEAR', 'CUSTOM'];

export default function Dashboard({ lang }) {
  const t = messages[lang];
  const [range, setRange] = useState('MONTH');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [data, setData] = useState(null);
  const [compare, setCompare] = useState(false);
  const [etag, setEtag] = useState(null); // the version of this person's saved card choices; null while none are saved
  const [trend, setTrend] = useState(null);
  const [queue, setQueue] = useState(null);
  const [recent, setRecent] = useState(null);
  const [extrasFailed, setExtrasFailed] = useState(false);
  const [state, setState] = useState('loading'); // loading | ready | denied | badRange | failed
  const latest = useRef(0);

  const load = useCallback(
    async (params) => {
      const ticket = ++latest.current;
      setState('loading');
      const [res, tr, qu, rc] = await Promise.all([
        apiGet(`/admin/dashboard${query({ ...params, compare: compare ? 'PREVIOUS' : undefined })}`),
        apiGet(`/admin/dashboard/trend${query(params)}`),
        apiGet('/admin/dashboard/action-queue'),
        apiGet(`/admin/orders${query({ limit: 8 })}`),
      ]);
      if (ticket !== latest.current) return;
      if (res.ok) {
        setData(res.data);
        setEtag(res.etag ?? null);
        setTrend(tr.ok && tr.data.points.length > 0 ? tr.data : null);
        setQueue(qu.ok ? qu.data : null);
        setRecent(rc.ok ? (rc.page?.items ?? []) : null);
        setExtrasFailed(!(tr.ok && qu.ok) || (!rc.ok && rc.status !== 403));
        setState('ready');
      } else setState(res.status === 403 ? 'denied' : res.status === 422 ? 'badRange' : 'failed');
    },
    [setState, compare],
  );

  useEffect(() => {
    // The custom range waits for the person to press Apply; every other range loads as soon as it is chosen.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (range !== 'CUSTOM') load({ range });
    else if (from && to && from <= to) load({ range, from, to });
    // the typed dates are read when the range or the comparison changes, not on every keystroke
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range, load]);

  const customReady = /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to) && from <= to;
  const shown = data?.dateRange;

  return (
    <section aria-labelledby="dash-h">
      <h1 id="dash-h">{t.dash_title}</h1>
      <p>{t.dash_intro}</p>

      <div className="filters">
        <label>
          {t.dash_range}
          <select value={range} onChange={(e) => setRange(e.target.value)}>
            {RANGES.map((r) => (
              <option key={r} value={r}>
                {t[`range_${r}`]}
              </option>
            ))}
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} />
          {t.dash_compare}
        </label>
        {range === 'CUSTOM' && (
          <form
            method="post"
            className="filters"
            onSubmit={(e) => {
              e.preventDefault();
              if (customReady) load({ range: 'CUSTOM', from, to });
            }}
          >
            <label>
              {t.dash_from}
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} required />
            </label>
            <label>
              {t.dash_to}
              <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} required />
            </label>
            <button type="submit" disabled={!customReady} aria-disabled={!customReady}>
              {t.dash_apply}
            </button>
          </form>
        )}
      </div>

      {data && (
        <KpiChooser
          lang={lang}
          widgets={data?.widgets ?? []}
          etag={etag}
          onSaved={(fresh, newTag) => {
            // The save answers with the dashboard for this month; take it as it is and reload the chosen period.
            setData((d) => ({ ...(d ?? {}), widgets: fresh.widgets }));
            setEtag(newTag ?? null);
            if (range !== 'CUSTOM') load({ range });
          }}
        />
      )}
      <p role="status" aria-live="polite" className="table-note">
        {state === 'loading' && t.users_loading}
        {state === 'ready' && shown && `${t.dash_period}: ${formatDay(shown.from, lang)} – ${formatDay(shown.to, lang)} (${t.dash_ist})`}
      </p>
      {state === 'ready' && data?.comparedWith && (
        <p className="table-note">
          {`${t.dash_comparedWith}: ${formatDay(data.comparedWith.from, lang)} – ${formatDay(data.comparedWith.to, lang)}`}
          {data.comparedWith.sameElapsed ? ` (${t.dash_sameElapsed})` : ''}
        </p>
      )}
      {state === 'denied' && (
        <p role="alert" className="form-error">
          {t.dash_denied}
        </p>
      )}
      {state === 'badRange' && (
        <p role="alert" className="form-error">
          {t.dash_badRange}
        </p>
      )}
      {state === 'failed' && (
        <p role="alert" className="form-error">
          {t.errDown}{' '}
          <button type="button" onClick={() => load(range === 'CUSTOM' ? { range, from, to } : { range })}>
            {t.retry}
          </button>
        </p>
      )}

      {state === 'ready' && data?.widgets?.length === 0 && <p>{t.dash_none}</p>}
      {data?.widgets?.length > 0 && (
        <ul className="kpis" aria-busy={state === 'loading'}>
          {data.widgets.map((w) => (
            <li key={w.id} className="kpi">
              <span className="kpi__label">{w.label?.[lang] || w.label?.en || w.id}</span>
              <span className="kpi__value">{formatKpi(w, lang)}</span>
              {w.previous !== undefined && (
                <span className="kpi__before">
                  {t.dash_before}: {formatKpi({ ...w, value: w.previous }, lang)} ({changeText(w, t)})
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {state === 'ready' && extrasFailed && <p className="table-note">{t.dash_extrasFailed}</p>}
      {state === 'ready' && (
        <div className="dash-grid">
          {trend && <TrendChart trend={trend} lang={lang} />}
          {queue && <ActionQueue queue={queue} lang={lang} />}
          {recent && <RecentOrders orders={recent} lang={lang} />}
        </div>
      )}
      {state === 'ready' && data?.generatedAt && (
        <p className="table-note">
          {t.dash_updated}: {formatWhen(data.generatedAt, lang)}
        </p>
      )}
    </section>
  );
}
