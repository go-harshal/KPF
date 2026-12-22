// Display formats. Money arrives as whole paise (an integer, sometimes sent as a string) and is never put through floating point:
// the rupees and the paise are split with integer arithmetic, then the rupees are grouped the Indian way (12,34,567).
const grouping = (lang) => new Intl.NumberFormat(lang === 'hi' ? 'hi-IN' : 'en-IN', { maximumFractionDigits: 0, useGrouping: true });

function toBigInt(value) {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') return Number.isSafeInteger(value) ? BigInt(value) : null;
  if (typeof value === 'string' && /^-?\d{1,18}$/.test(value.trim())) return BigInt(value.trim());
  return null;
}

/** "₹1,23,456.78" from 12345678 paise. Returns "-" for anything that is not a whole number of paise. */
export function formatPaise(value, lang = 'en') {
  const p = toBigInt(value);
  if (p === null) return '-';
  const neg = p < 0n;
  const abs = neg ? -p : p;
  const rupees = abs / 100n;
  const rest = String(abs % 100n).padStart(2, '0');
  return `${neg ? '-' : ''}₹${grouping(lang).format(rupees)}.${rest}`;
}

/** A count with Indian digit grouping. */
export function formatCount(value, lang = 'en') {
  const n = toBigInt(value);
  return n === null ? '-' : grouping(lang).format(n);
}

/** One KPI value by its declared format. A format this screen does not know is shown as it came, not guessed at. */
export function formatKpi(kpi, lang = 'en') {
  if (kpi.format === 'CURRENCY') return formatPaise(kpi.value, lang);
  // A few figures are averages with one decimal place.
  if (kpi.format === 'NUMBER' && typeof kpi.value === 'number' && !Number.isInteger(kpi.value))
    return new Intl.NumberFormat(lang === 'hi' ? 'hi-IN' : 'en-IN', { maximumFractionDigits: 1 }).format(kpi.value);
  if (kpi.format === 'NUMBER') return formatCount(kpi.value, lang);
  if (kpi.format === 'PERCENT') return `${formatCount(kpi.value, lang)}%`;
  return String(kpi.value ?? '-');
}

/** A calendar day (yyyy-mm-dd, India time) for the person's language. No time-zone shift: the day is already an India day. */
export function formatDay(day, lang = 'en') {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day ?? ''));
  if (!m) return '';
  return new Intl.DateTimeFormat(lang === 'hi' ? 'hi-IN' : 'en-IN', { dateStyle: 'medium', timeZone: 'UTC' }).format(
    new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))),
  );
}

const DAY_MS = 24 * 3600 * 1000;
/** A day typed by the person (YYYY-MM-DD) as the start of that day in India time, as an ISO instant; plusDays moves it forward. */
export function dayStart(day, plusDays = 0) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
  const t = new Date(`${day}T00:00:00+05:30`).getTime();
  return Number.isNaN(t) ? undefined : new Date(t + plusDays * DAY_MS).toISOString();
}

/** Puts values into a message that has {name} places, e.g. fill('Band {n}', { n: 2 }). A place with no value is left as written. */
export function fill(template, values = {}) {
  return String(template).replace(/\{(\w+)\}/g, (whole, name) => (name in values ? String(values[name]) : whole));
}
