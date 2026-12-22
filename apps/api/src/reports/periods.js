// Reporting periods (D-0137; PRD 16.3, 16.4). All days are Indian Standard Time (UTC+05:30, no daylight saving). The financial year
// runs 1 April to 31 March. A range is { from, to } as Dates with `to` excluded, so a day is [00:00, next 00:00).
const IST_OFFSET_MS = 330 * 60 * 1000;
const DAY_MS = 24 * 3600 * 1000;
export const RANGES = Object.freeze(['TODAY', 'YESTERDAY', 'WEEK', 'MONTH', 'QUARTER', 'FINANCIAL_YEAR', 'CUSTOM']);
export const MAX_CUSTOM_DAYS = 400;

export class PeriodError extends Error {
  constructor(path, message) {
    super(message);
    this.name = 'PeriodError';
    this.path = path;
  }
}

// Midnight IST at the start of the given calendar day, as a Date.
const istMidnight = (y, m, d) => new Date(Date.UTC(y, m - 1, d) - IST_OFFSET_MS);
// Calendar parts of an instant as seen in IST.
function istParts(date) {
  const t = new Date(date.getTime() + IST_OFFSET_MS);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), dow: t.getUTCDay() };
}
const startOfFy = (y, m) => (m >= 4 ? y : y - 1);

export function monthRange(year, month) {
  return { from: istMidnight(year, month, 1), to: istMidnight(month === 12 ? year + 1 : year, month === 12 ? 1 : month + 1, 1) };
}

// "2026-27" is 1 April 2026 up to 1 April 2027.
export function financialYearRange(text) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(text));
  if (!m) throw new PeriodError('financialYear', 'FORMAT_YYYY_YY');
  const y = Number(m[1]);
  if (y < 2000 || y > 2100 || Number(m[2]) !== (y + 1) % 100) throw new PeriodError('financialYear', 'NOT_A_FINANCIAL_YEAR');
  return { from: istMidnight(y, 4, 1), to: istMidnight(y + 1, 4, 1) };
}

export const financialYearLabel = (y) => `${y}-${String((y + 1) % 100).padStart(2, '0')}`;

function parseDay(path, text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text ?? ''));
  if (!m) throw new PeriodError(path, 'DATE_YYYY_MM_DD');
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (y < 2000 || y > 2100 || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) throw new PeriodError(path, 'DATE_NOT_REAL');
  return { y, m: mo, d };
}

/** The range a dashboard shows. `from` and `to` (both included, YYYY-MM-DD) are used only with CUSTOM. */
export function dashboardRange(name, now, { from, to } = {}) {
  if (!RANGES.includes(name)) throw new PeriodError('range', 'RANGE_NOT_VALID');
  if (name !== 'CUSTOM' && (from !== undefined || to !== undefined)) throw new PeriodError('from', 'ONLY_WITH_CUSTOM');
  const { y, m, d, dow } = istParts(now);
  const today = istMidnight(y, m, d);
  switch (name) {
    case 'TODAY':
      return { from: today, to: new Date(today.getTime() + DAY_MS) };
    case 'YESTERDAY':
      return { from: new Date(today.getTime() - DAY_MS), to: today };
    case 'WEEK': {
      const sinceMonday = (dow + 6) % 7;
      const start = new Date(today.getTime() - sinceMonday * DAY_MS);
      return { from: start, to: new Date(start.getTime() + 7 * DAY_MS) };
    }
    case 'MONTH':
      return monthRange(y, m);
    case 'QUARTER': {
      const fy = startOfFy(y, m);
      const monthsIn = (m - 4 + 12) % 12; // 0 for April
      const qStart = monthsIn - (monthsIn % 3);
      const startMonth = ((3 + qStart) % 12) + 1;
      const startYear = startMonth >= 4 ? fy : fy + 1;
      const endTotal = startMonth + 3;
      return {
        from: istMidnight(startYear, startMonth, 1),
        to: istMidnight(startYear + (endTotal > 12 ? 1 : 0), ((endTotal - 1) % 12) + 1, 1),
      };
    }
    case 'FINANCIAL_YEAR': {
      const fy = startOfFy(y, m);
      return { from: istMidnight(fy, 4, 1), to: istMidnight(fy + 1, 4, 1) };
    }
    default: {
      const a = parseDay('from', from);
      const b = parseDay('to', to);
      const start = istMidnight(a.y, a.m, a.d);
      const end = new Date(istMidnight(b.y, b.m, b.d).getTime() + DAY_MS);
      if (end <= start) throw new PeriodError('to', 'TO_BEFORE_FROM');
      if ((end - start) / DAY_MS > MAX_CUSTOM_DAYS) throw new PeriodError('to', 'RANGE_TOO_LONG');
      return { from: start, to: end };
    }
  }
}

// The period before the chosen one, for comparison (PRD 16.3; D-0301): the day, week, month, quarter or financial year before, or for
// a custom range as many days just before it. While the chosen period is still running, only as much of the earlier one is taken as
// has passed of this one, so that a month ten days old is not set against a whole month.
export function previousRange(name, range, now) {
  const { y, m } = istParts(range.from);
  const back = (months) => {
    const total = y * 12 + (m - 1) - months;
    return istMidnight(Math.floor(total / 12), (total % 12) + 1, 1);
  };
  const length = range.to - range.from;
  const months = { MONTH: 1, QUARTER: 3, FINANCIAL_YEAR: 12 }[name];
  const from = months ? back(months) : new Date(range.from.getTime() - length);
  const elapsed = now - range.from;
  const sameElapsed = now >= range.from && now < range.to;
  const to = sameElapsed ? new Date(Math.min(from.getTime() + elapsed, range.from.getTime())) : range.from;
  return { from, to, sameElapsed };
}

// The text form of a range for the response: first and last day included, as YYYY-MM-DD in IST.
export function describeRange(range) {
  const day = (date) => {
    const p = istParts(date);
    return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
  };
  return { from: day(range.from), to: day(new Date(range.to.getTime() - 1)), timeZone: 'Asia/Kolkata' };
}
