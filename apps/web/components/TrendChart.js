// Orders and sales trend (A02): net sales per day as bars, with the same numbers in a table for anyone who cannot see the chart.
// Values come from the API as whole paise; nothing is calculated here except the bar heights.
import { formatDay, formatKpi, formatPaise } from '../lib/format.js';
import { messages } from '../lib/i18n.js';

const W = 640;
const H = 180;

export default function TrendChart({ trend, lang }) {
  const t = messages[lang];
  const points = trend?.points ?? [];
  const max = Math.max(0, ...points.map((p) => p.netSalesPaise));
  const gap = points.length > 60 ? 0 : 2;
  const step = points.length ? W / points.length : W;
  const totalOrders = points.reduce((a, p) => a + p.orders, 0);
  const totalNet = points.reduce((a, p) => a + p.netSalesPaise, 0);
  return (
    <section className="panel" aria-labelledby="trend-h">
      <h2 id="trend-h">{t.dash_trend}</h2>
      {points.length === 0 || max === 0 ? (
        <p>{t.dash_trendEmpty}</p>
      ) : (
        <>
          <p className="table-note">
            {t.dash_trendMax}: {formatPaise(max, lang)}
          </p>
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="trend"
            role="img"
            aria-label={`${t.dash_trend}: ${formatKpi({ format: 'CURRENCY', value: totalNet }, lang)}, ${totalOrders} ${t.dash_trendOrders}`}
          >
            <line x1="0" y1={H - 0.5} x2={W} y2={H - 0.5} className="trend__axis" />
            {points.map((p, i) => {
              const h = max ? Math.round((p.netSalesPaise / max) * (H - 4)) : 0;
              return <rect key={p.date} x={i * step} y={H - h} width={Math.max(step - gap, 1)} height={h} className="trend__bar" />;
            })}
          </svg>
        </>
      )}
      {points.length > 0 && (
        <details>
          <summary>{t.dash_trendTable}</summary>
          <div className="table-wrap" tabIndex={0} role="region" aria-label={t.dash_trend}>
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">{t.dash_trendDay}</th>
                  <th scope="col">{t.dash_trendOrders}</th>
                  <th scope="col">{t.dash_trendNet}</th>
                </tr>
              </thead>
              <tbody>
                {points.map((p) => (
                  <tr key={p.date}>
                    <th scope="row">{formatDay(p.date, lang)}</th>
                    <td>{p.orders}</td>
                    <td>{formatPaise(p.netSalesPaise, lang)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </section>
  );
}
