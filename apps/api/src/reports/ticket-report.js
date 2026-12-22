// Support ticket analytics (PRD 16.2 "Support KPIs", 18.2; D-0262): open and closed counts, ageing, first response time, resolution
// time, and counts by category, priority, assigned manager, District, PIN code and customer. "Closed" is Resolved: there is no other
// closed state. Response targets (SLA) are not reported because no ticket policy is published (PRD 18.3).
import { CUSTOMER_ADDRESSES, CUSTOMER_PROFILES } from '../db/customers.js';
import { GEO_NODES } from '../db/geo.js';
import { OPEN_TICKET_STATUSES, TICKET_MESSAGES, TICKETS } from '../db/tickets.js';

export const TICKET_REPORT_MAX_TICKETS = 20000;
export const TICKET_REPORT_MAX_ROWS = 500;
const HOUR_MS = 3600 * 1000;
const DAY_MS = 24 * HOUR_MS;
const AGE_BANDS = Object.freeze([
  ['UNDER_1_DAY', 1],
  ['1_TO_3_DAYS', 4],
  ['4_TO_7_DAYS', 8],
  ['OVER_7_DAYS', Infinity],
]);

const average = (spans) => (spans.length === 0 ? null : Math.round((spans.reduce((a, b) => a + b, 0) / spans.length / HOUR_MS) * 10) / 10);

export async function ticketFigures(db, { from, to }, now) {
  const inPeriod = { $gte: from, $lt: to };
  const rows = await db
    .collection(TICKETS)
    .find(
      { $or: [{ createdAt: inPeriod }, { resolvedAt: inPeriod }, { status: { $in: OPEN_TICKET_STATUSES } }] },
      {
        projection: {
          status: 1,
          category: 1,
          priority: 1,
          assignee: 1,
          customerUserId: 1,
          pinCodeId: 1,
          createdByType: 1,
          createdAt: 1,
          resolvedAt: 1,
        },
      },
    )
    .sort({ createdAt: -1, _id: -1 })
    .limit(TICKET_REPORT_MAX_TICKETS + 1)
    .toArray();
  const truncated = rows.length > TICKET_REPORT_MAX_TICKETS;
  const list = truncated ? rows.slice(0, TICKET_REPORT_MAX_TICKETS) : rows;

  const open = (t) => OPEN_TICKET_STATUSES.includes(t.status);
  const openedNow = (t) => t.createdAt >= from && t.createdAt < to;
  const resolvedNow = (t) => t.resolvedAt && t.resolvedAt >= from && t.resolvedAt < to;

  const answered = new Map(
    (
      await db
        .collection(TICKET_MESSAGES)
        .aggregate([
          { $match: { ticketId: { $in: list.map((t) => t._id) }, authorType: 'STAFF' } },
          { $group: { _id: '$ticketId', first: { $min: '$createdAt' } } },
        ])
        .toArray()
    ).map((m) => [String(m._id), m.first]),
  );
  // First response is about tickets a customer opened; a ticket staff opened is internal and has nobody waiting.
  const fromCustomers = list.filter((t) => t.createdByType === 'CUSTOMER');

  const customerIds = [...new Set(list.map((t) => String(t.customerUserId ?? '')))].filter(Boolean);
  const ids = list.map((t) => t.customerUserId).filter(Boolean);
  const [addresses, profiles] = await Promise.all([
    db
      .collection(CUSTOMER_ADDRESSES)
      .find(
        { customerUserId: { $in: ids }, isActive: true },
        { projection: { customerUserId: 1, pinCodeId: 1, districtName: 1, isDefault: 1 } },
      )
      .toArray(),
    customerIds.length
      ? db
          .collection(CUSTOMER_PROFILES)
          .find({ userId: { $in: ids } }, { projection: { userId: 1, fullName: 1, businessName: 1 } })
          .toArray()
      : [],
  ]);
  const home = new Map();
  for (const a of addresses) if (a.isDefault || !home.has(String(a.customerUserId))) home.set(String(a.customerUserId), a);
  const names = new Map(profiles.map((p) => [String(p.userId), p.businessName || p.fullName || '']));
  const pinIdOf = (t) => t.pinCodeId ?? home.get(String(t.customerUserId))?.pinCodeId ?? null;
  const pins = new Map(
    (
      await db
        .collection(GEO_NODES)
        .find({ _id: { $in: list.map(pinIdOf).filter(Boolean) } }, { projection: { code: 1 } })
        .toArray()
    ).map((n) => [String(n._id), n.code]),
  );

  const DIMENSIONS = [
    ['CATEGORY', (t) => ({ id: t.category, key: t.category })],
    ['PRIORITY', (t) => ({ id: t.priority, key: t.priority })],
    ['MANAGER', (t) => ({ id: t.assignee?.id ?? '', key: t.assignee?.fullName ?? '' })],
    [
      'DISTRICT',
      (t) => {
        const name = home.get(String(t.customerUserId))?.districtName ?? '';
        return { id: name, key: name };
      },
    ],
    [
      'PIN_CODE',
      (t) => {
        const code = pins.get(String(pinIdOf(t))) ?? '';
        return { id: code, key: code };
      },
    ],
    ['CUSTOMER', (t) => ({ id: String(t.customerUserId ?? ''), key: names.get(String(t.customerUserId)) ?? '' })],
  ];
  const breakdown = [];
  for (const [dimension, of] of DIMENSIONS) {
    const groups = new Map();
    for (const t of list) {
      const counts = [openedNow(t), open(t), resolvedNow(t)];
      if (!counts.some(Boolean)) continue;
      const { id, key } = of(t);
      const g = groups.get(id) ?? { dimension, id, key, opened: 0, openNow: 0, resolved: 0 };
      g.opened += counts[0] ? 1 : 0;
      g.openNow += counts[1] ? 1 : 0;
      g.resolved += counts[2] ? 1 : 0;
      groups.set(id, g);
    }
    breakdown.push(
      ...[...groups.values()]
        .sort((a, b) => b.opened + b.openNow - (a.opened + a.openNow) || a.key.localeCompare(b.key))
        .slice(0, TICKET_REPORT_MAX_ROWS),
    );
  }

  const openList = list.filter(open);
  const ageing = AGE_BANDS.map(([band]) => ({ band, count: 0 }));
  for (const t of openList) {
    const days = Math.floor((now - t.createdAt) / DAY_MS);
    ageing[AGE_BANDS.findIndex(([, below]) => days < below)].count += 1;
  }

  return {
    opened: list.filter(openedNow).length,
    resolved: list.filter(resolvedNow).length,
    openNow: openList.length,
    escalatedNow: openList.filter((t) => t.status === 'ESCALATED').length,
    reopenedNow: openList.filter((t) => t.status === 'REOPENED').length,
    awaitingFirstResponse: fromCustomers.filter((t) => open(t) && !answered.has(String(t._id))).length,
    averageFirstResponseHours: average(
      fromCustomers.filter((t) => openedNow(t) && answered.has(String(t._id))).map((t) => answered.get(String(t._id)) - t.createdAt),
    ),
    averageResolutionHours: average(list.filter(resolvedNow).map((t) => t.resolvedAt - t.createdAt)),
    truncated,
    ageing,
    breakdown,
  };
}
