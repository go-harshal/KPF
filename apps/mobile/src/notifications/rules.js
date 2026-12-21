const p = n => String(n).padStart(2, '0');
const dateOf = d => `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;

/** 'today', 'yesterday' or 'YYYY-MM-DD' for the day (on the phone's clock) a notification arrived. */
export function dayLabel(iso, now = new Date()) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const day = dateOf(d);
  if (day === dateOf(now)) return 'today';
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  return day === dateOf(yesterday) ? 'yesterday' : day;
}

/** 'HH:MM' on the phone's clock, or '' for a bad date. */
export function timeText(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Notifications in the order given, cut into runs that share a day: [{ label, items }]. */
export function groupByDay(items, now = new Date()) {
  const groups = [];
  for (const n of items) {
    const label = dayLabel(n.createdAt, now);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(n);
    else groups.push({ label, items: [n] });
  }
  return groups;
}

const WITH_ID = { orders: 'Order', tickets: 'Ticket', grievances: 'Grievance' };
const LISTS = { orders: 'Orders', offers: 'Offers', favourites: 'Favourites', support: 'Support' };

/**
 * Where a notice's link goes: { name, params } for a screen the app has, or null for no link or any form the contract does not list
 * (an unknown, malformed or hostile link is never followed). The forms are the ones D-0202 fixes in the contract.
 */
export function routeFor(actionUrl) {
  if (typeof actionUrl !== 'string') return null;
  let m = /^app:\/(orders|tickets|grievances)\/([A-Za-z0-9_-]{1,64})$/.exec(actionUrl);
  if (m) return { name: WITH_ID[m[1]], params: { id: m[2] } };
  m = /^app:\/(orders|offers|favourites|support)$/.exec(actionUrl);
  return m ? { name: LISTS[m[1]], params: undefined } : null;
}
