// Dashboard, KPI list and sales reports (D-0137; PRD 16). Numbers are computed from the orders, customer and ticket records when asked;
// nothing is stored except each user's chosen cards. Marketing sees order numbers inside its own scope only. Viewing a report is audited.
// The Super Admin can switch figures off for a role (the KPI_ROLE_WIDGETS setting; D-0276).
import { ObjectId } from 'mongodb';
import { ApiError, workingTime } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { CUSTOMER_PROFILES } from '../db/customers.js';
import { DASHBOARD_PREFERENCES, MAX_SELECTED_KPIS } from '../db/dashboard.js';
import { INVENTORY_BALANCES, INVENTORY_MOVEMENTS, LOCATION_CODE } from '../db/inventory.js';
import { PRODUCTS } from '../db/catalogue.js';
import { COUPON_ASSIGNMENTS } from '../db/coupons.js';
import { ORDERS } from '../db/orders.js';
import { INVOICES } from '../db/invoices.js';
import { LEDGER_ENTRIES } from '../db/ledgers.js';
import { PAYMENTS, REFUNDS, STOCK_EXCEPTIONS } from '../db/payments.js';
import { TICKETS, TICKET_MESSAGES, OPEN_TICKET_STATUSES } from '../db/tickets.js';
import { USERS_COLLECTION } from '../db/users.js';
import { salesBreakdown } from '../reports/sales-breakdown.js';
import { ticketFigures } from '../reports/ticket-report.js';
import { parseIfMatch } from '../db/version.js';
import { dashboardRange, describeRange, financialYearRange, monthRange, PeriodError, previousRange } from '../reports/periods.js';
import { KPI_LIBRARY, kpisFor, NOW_KPI_IDS } from '../reports/kpis.js';

const TYPES = ['TRADER', 'RESTAURANT', 'SHOP_OWNER', 'CUSTOMER'];
const NOT_SALES = ['CANCELLED', 'REJECTED'];
const validation = (path, message) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', {
    meta: { errors: [{ path, message }] },
  });
const oidOf = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);
const num = (v) => (v === null || v === undefined ? 0 : Number(v));
const periodGuard = (fn) => {
  try {
    return fn();
  } catch (err) {
    if (err instanceof PeriodError) throw validation(err.path, err.message);
    throw err;
  }
};

// A staff member restricted from an area sees none of its figures on the dashboard either (D-0268).
const AREA_OF_GROUP = Object.freeze({
  orders: 'orders',
  sales: 'orders',
  customers: 'endUsers',
  support: 'tickets',
  inventory: 'inventory',
  payments: 'payments',
});
const AREA_OF_QUEUE_ITEM = Object.freeze({
  ORDERS_AWAITING_APPROVAL: 'orders',
  CUSTOMERS_AWAITING_APPROVAL: 'endUsers',
  OPEN_TICKETS: 'tickets',
  PAYMENTS_NEEDING_REVIEW: 'payments',
  LOW_STOCK_ITEMS: 'inventory',
});
const hidden = (denies, area) => (denies ?? []).some((d) => d.fn === area && d.level === 'read');
const permittedKpis = (role, denies) => kpisFor(role).filter((k) => !hidden(denies, AREA_OF_GROUP[k.permissionKey.split('.')[1]]));

export function createDashboardService({ db, clock = () => new Date(), settings = null }) {
  const orders = db.collection(ORDERS);
  const profiles = db.collection(CUSTOMER_PROFILES);
  const tickets = db.collection(TICKETS);
  const prefs = db.collection(DASHBOARD_PREFERENCES);
  const balances = db.collection(INVENTORY_BALANCES);
  const payments = db.collection(PAYMENTS);

  // What this person may see: the role's figures, less the areas they are restricted from and what is switched off for the role.
  async function visibleKpis(role, denies) {
    const off = new Set((await settings?.hiddenKpis(role)) ?? []);
    return permittedKpis(role, denies).filter((k) => !off.has(k.id));
  }

  // Marketing's record scope as the engine returns it: onboarded by me AND an assigned PIN code. null means everything.
  function orderScope(scope) {
    if (scope === null || scope === undefined) return {};
    const filters = (Array.isArray(scope) ? scope : [[scope]]).flatMap((g) => (Array.isArray(g) ? g : [g]));
    for (const f of filters) if (f?.kind !== 'marketingScope') throw new TypeError(`unexpected scope filter ${String(f?.kind)}`);
    if (filters.length === 0) return {};
    if (filters.length > 1) throw new TypeError('more than one scope filter is not supported');
    const owner = oidOf(String(filters[0].onboardedBy));
    const pins = (filters[0].pins ?? []).map((p) => oidOf(String(p))).filter(Boolean);
    if (!owner || pins.length === 0) return { _id: { $in: [] } };
    return { onboardedBy: owner, pinCodeId: { $in: pins } };
  }

  const money = (rows) => rows[0] ?? { orders: 0, gross: 0, discount: 0, net: 0 };
  async function orderFigures(base, range) {
    const inRange = { ...base, createdAt: { $gte: range.from, $lt: range.to } };
    const [counts, sales] = await Promise.all([
      orders
        .aggregate([
          { $match: inRange },
          {
            $group: {
              _id: '$status',
              n: { $sum: 1 },
              approved: { $sum: { $cond: [{ $ne: [{ $ifNull: ['$approvedAt', null] }, null] }, 1, 0] } },
            },
          },
        ])
        .toArray(),
      orders
        .aggregate([
          { $match: { ...inRange, status: { $nin: NOT_SALES } } },
          {
            $group: {
              _id: null,
              orders: { $sum: 1 },
              gross: { $sum: '$subtotalPaise' },
              discount: { $sum: '$discountPaise' },
              net: { $sum: '$totalPaise' },
            },
          },
        ])
        .toArray(),
    ]);
    const counted = { ...inRange, status: { $nin: NOT_SALES } };
    const [repeat, withCoupon] = await Promise.all([
      orders
        .aggregate([
          { $match: counted },
          { $group: { _id: '$customerUserId', n: { $sum: 1 } } },
          { $match: { n: { $gte: 2 } } },
          { $count: 'n' },
        ])
        .toArray(),
      orders.countDocuments({ ...counted, discountPaise: { $gt: 0 } }),
    ]);
    // First-time customers: of those who ordered in the period, the ones with no counted order before it.
    const buyers = await orders
      .aggregate([{ $match: counted }, { $group: { _id: '$customerUserId', net: { $sum: '$totalPaise' } } }])
      .toArray();
    const before = new Set(
      (
        await orders
          .aggregate([
            {
              $match: {
                customerUserId: { $in: buyers.map((b) => b._id) },
                createdAt: { $lt: range.from },
                status: { $nin: NOT_SALES },
              },
            },
            { $group: { _id: '$customerUserId' } },
          ])
          .toArray()
      ).map((r) => String(r._id)),
    );
    const fresh = buyers.filter((b) => !before.has(String(b._id)));
    const [size] = await orders
      .aggregate([{ $match: counted }, { $group: { _id: null, lines: { $avg: { $size: { $ifNull: ['$lines', []] } } } } }])
      .toArray();
    const oneDecimal = (n) => Math.round(n * 10) / 10;
    const freshNet = fresh.reduce((a, b) => a + num(b.net), 0);
    const by = Object.fromEntries(counts.map((c) => [c._id, c.n]));
    const s = money(sales);
    return {
      orders_placed: counts.reduce((a, c) => a + c.n, 0),
      orders_pending_approval: by.PENDING_APPROVAL ?? 0,
      orders_approved: counts.reduce((a, c) => a + c.approved, 0),
      orders_rejected: by.REJECTED ?? 0,
      orders_cancelled: by.CANCELLED ?? 0,
      orders_completed: by.COMPLETED ?? 0,
      repeat_customers: repeat[0]?.n ?? 0,
      repeat_customer_rate: percent(repeat[0]?.n ?? 0, buyers.length),
      orders_per_customer: buyers.length > 0 ? oneDecimal(s.orders / buyers.length) : 0,
      products_per_order: oneDecimal(size?.lines ?? 0),
      orders_with_coupon: withCoupon,
      first_time_customers: fresh.length,
      new_customer_sales: freshNet,
      returning_customer_sales: num(s.net) - freshNet,
      gross_order_value: num(s.gross),
      discount_given: num(s.discount),
      net_order_value: num(s.net),
      average_order_value: s.orders > 0 ? Math.floor(num(s.net) / s.orders) : 0,
    };
  }
  async function managerFigures(range) {
    const created = { $gte: range.from, $lt: range.to };
    const decided = (...decisions) =>
      profiles.countDocuments({ 'approval.history': { $elemMatch: { decision: { $in: decisions }, at: created } } });
    const [active, approved, rejected, reopened, resolution, oldest] = await Promise.all([
      db.collection(USERS_COLLECTION).countDocuments({ principalType: 'CUSTOMER', accountStatus: 'ACTIVE' }),
      decided('APPROVED', 'OVERRIDE_APPROVED'),
      decided('REJECTED'),
      tickets.countDocuments({ status: 'REOPENED' }),
      tickets
        .aggregate([
          { $match: { resolvedAt: created } },
          { $group: { _id: null, ms: { $avg: { $subtract: ['$resolvedAt', '$createdAt'] } } } },
        ])
        .toArray(),
      tickets.findOne({ status: { $in: OPEN_TICKET_STATUSES } }, { sort: { createdAt: 1 }, projection: { createdAt: 1 } }),
    ]);
    const [registrations, pending, open, escalated, opened, resolved] = await Promise.all([
      profiles.countDocuments({ 'approval.status': { $ne: 'DRAFT' }, createdAt: created }),
      profiles.countDocuments({ 'approval.status': 'PENDING' }),
      tickets.countDocuments({ status: { $in: OPEN_TICKET_STATUSES } }),
      tickets.countDocuments({ status: 'ESCALATED' }),
      tickets.countDocuments({ createdAt: created }),
      tickets.countDocuments({ resolvedAt: created }),
    ]);
    const assigned = await db.collection(COUPON_ASSIGNMENTS).countDocuments({ assignedAt: created });
    const [converted, firstResponse, onTime] = await Promise.all([firstOrderRate(range), firstResponseHours(range), resolvedOnTime(range)]);
    return {
      tickets_on_time_rate: onTime,
      registration_approval_rate: percent(approved, approved + rejected),
      first_order_rate: converted,
      ticket_first_response_hours: firstResponse,
      coupons_assigned: assigned,
      new_registrations: registrations,
      pending_customer_approvals: pending,
      tickets_open: open,
      tickets_escalated: escalated,
      tickets_opened: opened,
      tickets_resolved: resolved,
      active_customers: active,
      registrations_approved: approved,
      registrations_rejected: rejected,
      tickets_reopened: reopened,
      ticket_resolution_hours: resolution[0] ? Math.floor(resolution[0].ms / 3_600_000) : 0,
      oldest_open_ticket_days: oldest ? Math.floor((clock().getTime() - oldest.createdAt.getTime()) / 86_400_000) : 0,
    };
  }

  const percent = (part, whole) => (whole > 0 ? Math.floor((part * 100) / whole) : 0);

  // Registrations that Marketing prepared. A Marketing user's own scope is the same as for orders: theirs, in their PIN codes.
  async function onboardingFigures(range, scope) {
    const mine = orderScope(scope);
    let who = { createdByMarketingUserId: { $ne: null } };
    if (mine._id) who = { _id: { $in: [] } };
    else if (mine.onboardedBy) who = { createdByMarketingUserId: mine.onboardedBy, primaryPinCodeId: mine.pinCodeId };
    const count = await profiles.countDocuments({
      ...who,
      'approval.status': { $ne: 'DRAFT' },
      createdAt: { $gte: range.from, $lt: range.to },
    });
    return { onboarded_customers: count };
  }

  // Of the approved customers who registered in the period, how many have ordered at all.
  async function firstOrderRate(range) {
    const [row] = await profiles
      .aggregate([
        { $match: { 'approval.status': 'APPROVED', createdAt: { $gte: range.from, $lt: range.to } } },
        {
          $lookup: {
            from: ORDERS,
            localField: 'userId',
            foreignField: 'customerUserId',
            pipeline: [{ $match: { status: { $nin: NOT_SALES } } }, { $limit: 1 }, { $project: { _id: 1 } }],
            as: 'ordered',
          },
        },
        { $group: { _id: null, all: { $sum: 1 }, ordered: { $sum: { $size: '$ordered' } } } },
      ])
      .toArray();
    return percent(row?.ordered ?? 0, row?.all ?? 0);
  }

  // Of the tickets resolved in the period whose priority has a resolution target, how many met it (D-0267, D-0278 hours).
  async function resolvedOnTime(range) {
    const [targets, rules] = await Promise.all([settings?.ticketTargets(), settings?.ticketPolicy()]);
    if (!targets) return 0;
    const rows = await tickets
      .find(
        { resolvedAt: { $gte: range.from, $lt: range.to } },
        { projection: { _id: 0, priority: 1, createdAt: 1, reopenedAt: 1, resolvedAt: 1 } },
      )
      .toArray();
    let measured = 0;
    let met = 0;
    for (const t of rows) {
      const hours = targets[t.priority]?.resolveHours;
      if (!hours) continue;
      measured += 1;
      const due = workingTime.addHours(t.reopenedAt ?? t.createdAt, hours, rules?.workingHours ?? null, rules?.closedDays ?? []);
      if (t.resolvedAt <= due) met += 1;
    }
    return percent(met, measured);
  }

  async function firstResponseHours(range) {
    const [row] = await tickets
      .aggregate([
        { $match: { createdByType: 'CUSTOMER', createdAt: { $gte: range.from, $lt: range.to } } },
        {
          $lookup: {
            from: TICKET_MESSAGES,
            localField: '_id',
            foreignField: 'ticketId',
            pipeline: [{ $match: { authorType: 'STAFF' } }, { $sort: { createdAt: 1 } }, { $limit: 1 }, { $project: { createdAt: 1 } }],
            as: 'reply',
          },
        },
        { $unwind: '$reply' },
        { $group: { _id: null, ms: { $avg: { $subtract: ['$reply.createdAt', '$createdAt'] } } } },
      ])
      .toArray();
    return row ? Math.floor(row.ms / 3_600_000) : 0;
  }

  // Money received and returned is read from the statement entries, which are written in the same transaction as the money event.
  async function paymentFigures(range) {
    const within = { $gte: range.from, $lt: range.to };
    const sum = async (name, match, field) => {
      const [row] = await db
        .collection(name)
        .aggregate([{ $match: match }, { $group: { _id: null, total: { $sum: field }, n: { $sum: 1 } } }])
        .toArray();
      return { total: num(row?.total), n: row?.n ?? 0 };
    };
    const entries = (entryType) => sum(LEDGER_ENTRIES, { entryType, txnAt: within }, '$amountPaise');
    const ordersOf = async (entryType) => {
      const [row] = await db
        .collection(LEDGER_ENTRIES)
        .aggregate([{ $match: { entryType, txnAt: within } }, { $group: { _id: '$referenceId' } }, { $count: 'n' }])
        .toArray();
      return row?.n ?? 0;
    };
    const [online, cash, reversed, refunded, onlineOrders, cashOrders, refunds, fees, failed, invoiced, unpaid, waiting] =
      await Promise.all([
        entries('PAYMENT_ONLINE'),
        entries('PAYMENT_CASH'),
        entries('CASH_REVERSAL'),
        entries('REFUND'),
        ordersOf('PAYMENT_ONLINE'),
        ordersOf('PAYMENT_CASH'),
        db.collection(REFUNDS).countDocuments({ status: 'PROCESSED', processedAt: within }),
        sum(PAYMENTS, { capturedAt: within }, '$providerFeePaise'),
        payments.countDocuments({ status: 'FAILED', createdAt: within }),
        sum(INVOICES, { issuedAt: within, cancelledAt: null }, '$totals.totalPaise'),
        sum(ORDERS, { status: 'PAYMENT_PENDING' }, '$totalPaise'),
        db.collection('cashCollectionRequests').countDocuments({ status: { $in: ['PENDING_APPROVAL', 'DISPUTED'] } }),
      ]);
    return {
      collected_amount: online.total + cash.total - reversed.total,
      online_collected: online.total,
      cash_collected: cash.total - reversed.total,
      online_paid_orders: onlineOrders,
      cash_paid_orders: cashOrders,
      refund_count: refunds,
      refund_amount: refunded.total,
      gateway_fees: fees.total,
      failed_payments: failed,
      invoiced_sales: invoiced.total,
      unpaid_amount: unpaid.total,
      cash_awaiting_decision: waiting,
    };
  }

  // Of the orders a sales report counts: what has been invoiced, received and refunded so far (PRD 16.4). The report stays one of
  // orders by the day they were placed, so money that arrived later for those orders is counted with them.
  async function settledFigures(filter) {
    const [row] = await orders
      .aggregate([
        { $match: filter },
        { $project: { _id: 1, ref: { $toString: '$_id' } } },
        {
          $lookup: {
            from: INVOICES,
            localField: '_id',
            foreignField: 'orderId',
            pipeline: [{ $match: { cancelledAt: null } }, { $project: { _id: 0, total: '$totals.totalPaise' } }],
            as: 'invoices',
          },
        },
        { $lookup: { from: LEDGER_ENTRIES, localField: 'ref', foreignField: 'referenceId', as: 'money' } },
        {
          $project: {
            invoiced: { $sum: '$invoices.total' },
            entries: {
              $map: { input: '$money', as: 'm', in: { type: '$$m.entryType', amount: '$$m.amountPaise' } },
            },
          },
        },
        {
          $project: {
            invoiced: 1,
            ...Object.fromEntries(
              ['PAYMENT_ONLINE', 'PAYMENT_CASH', 'CASH_REVERSAL', 'REFUND'].map((type) => [
                type,
                { $sum: { $map: { input: '$entries', as: 'e', in: { $cond: [{ $eq: ['$$e.type', type] }, '$$e.amount', 0] } } } },
              ]),
            ),
          },
        },
        {
          $group: {
            _id: null,
            invoiced: { $sum: '$invoiced' },
            online: { $sum: '$PAYMENT_ONLINE' },
            cash: { $sum: '$PAYMENT_CASH' },
            reversed: { $sum: '$CASH_REVERSAL' },
            refunded: { $sum: '$REFUND' },
          },
        },
      ])
      .toArray();
    return {
      invoiced: num(row?.invoiced),
      collected: num(row?.online) + num(row?.cash) - num(row?.reversed),
      refunded: num(row?.refunded),
    };
  }

  // Available means what the customer app shows (PRD 9.3): stock on hand for the product, or for any option still on sale.
  async function inventoryFigures(range) {
    const movements = db.collection(INVENTORY_MOVEMENTS);
    const posted = { $gte: range.from, $lt: range.to };
    const limit = await settings?.lowStockThreshold();
    const [published, stocked, receipts, adjustments, issues, wastage, low, exceptions, differences] = await Promise.all([
      db
        .collection(PRODUCTS)
        .find({ status: 'PUBLISHED', visibility: 'VISIBLE' }, { projection: { variants: 1 } })
        .toArray(),
      balances
        .find({ locationCode: LOCATION_CODE, onHandMicro: { $gt: 0 } }, { projection: { _id: 0, productId: 1, variantId: 1 } })
        .toArray(),
      movements.countDocuments({ movementType: 'RECEIPT', postedAt: posted }),
      movements.countDocuments({ movementType: { $in: ['ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'COUNT_VARIANCE'] }, postedAt: posted }),
      movements.countDocuments({ movementType: 'STOCK_ISSUE', postedAt: posted }),
      movements.countDocuments({ movementType: 'WASTAGE', postedAt: posted }),
      limit === null || limit === undefined ? 0 : balances.countDocuments({ onHandMicro: { $lte: limit * 1_000_000 } }),
      db.collection(STOCK_EXCEPTIONS).countDocuments({ status: 'OPEN' }),
      movements.countDocuments({ movementType: 'COUNT_VARIANCE', postedAt: posted }),
    ]);
    const keys = new Set(stocked.map((b) => `${b.productId}:${b.variantId ?? ''}`));
    const available = published.filter((p) => {
      const active = (p.variants ?? []).filter((v) => v.isActive);
      return active.length > 0 ? active.some((v) => keys.has(`${p._id}:${v._id}`)) : keys.has(`${p._id}:`);
    }).length;
    return {
      products_available: available,
      products_unavailable: published.length - available,
      stock_receipts: receipts,
      stock_adjustments: adjustments,
      stock_issues: issues,
      stock_wastage: wastage,
      low_stock_products: low,
      open_stock_exceptions: exceptions,
      stock_count_differences: differences,
    };
  }

  const toDefinition = (k) => ({
    id: k.id,
    label: k.label,
    format: k.format,
    permissionKey: k.permissionKey,
    description: k.description,
    roles: [...k.roles],
  });
  const sortedWidgets = (permitted, row) => {
    if (!row) return permitted;
    const chosen = row.selectedKpiIds.map((id) => permitted.find((k) => k.id === id)).filter(Boolean);
    const pos = new Map(row.layout.map((l) => [l.kpiId, l.position]));
    return chosen
      .map((k, i) => ({ k, i }))
      .sort((a, b) => (pos.get(a.k.id) ?? 1000 + a.i) - (pos.get(b.k.id) ?? 1000 + b.i))
      .map((x) => x.k);
  };

  async function figuresFor({ widgets, role, scope, range }) {
    return {
      ...(widgets.some((k) => /^dashboard\.(orders|sales)$/.test(k.permissionKey)) ? await orderFigures(orderScope(scope), range) : {}),
      ...(role !== 'MARKETING' && widgets.some((k) => /^dashboard\.(customers|support)$/.test(k.permissionKey))
        ? await managerFigures(range)
        : {}),
      ...(role !== 'MARKETING' && widgets.some((k) => k.permissionKey === 'dashboard.inventory') ? await inventoryFigures(range) : {}),
      ...(role !== 'MARKETING' && widgets.some((k) => k.permissionKey === 'dashboard.payments') ? await paymentFigures(range) : {}),
      ...(widgets.some((k) => k.id === 'onboarded_customers') ? await onboardingFigures(range, scope) : {}),
    };
  }

  async function buildDashboard({ user, role, scope, denies, rangeName, from, to, compare = false }) {
    const now = clock();
    const range = periodGuard(() => dashboardRange(rangeName, now, { from, to }));
    const row = await prefs.findOne({ userId: user._id });
    const widgets = sortedWidgets(await visibleKpis(role, denies), row);
    const figures = await figuresFor({ widgets, role, scope, range });
    const earlier = compare ? previousRange(rangeName, range, now) : null;
    // figures of this moment have no earlier value
    const before = earlier
      ? await figuresFor({ widgets: widgets.filter((k) => !NOW_KPI_IDS.includes(k.id)), role, scope, range: earlier })
      : null;
    return {
      data: {
        role,
        widgets: widgets.map((k) => ({
          id: k.id,
          label: k.label,
          value: figures[k.id] ?? 0,
          ...(before && !NOW_KPI_IDS.includes(k.id) ? { previous: before[k.id] ?? 0 } : {}),
          format: k.format,
          permissionKey: k.permissionKey,
        })),
        generatedAt: now.toISOString(),
        dateRange: { range: rangeName, ...describeRange(range) },
        ...(earlier ? { comparedWith: { ...describeRange(earlier), sameElapsed: earlier.sameElapsed } } : {}),
      },
      version: row?.version ?? null,
    };
  }

  const DAY_MS = 24 * 3600 * 1000;
  const ISO_DAY = '%Y-%m-%d';
  const parseRangeQuery = (query) => {
    const unknown = Object.keys(query).filter((k) => !['range', 'from', 'to'].includes(k));
    if (unknown.length > 0) throw validation(unknown[0], 'PARAMETER_NOT_ALLOWED');
    return periodGuard(() => dashboardRange(query.range ?? 'MONTH', clock(), { from: query.from, to: query.to }));
  };

  return Object.freeze({
    // One point per India-time day, zeros included, for the chart (D-0146). Same order rules as the sales reports.
    async trend({ scope, denies, query }) {
      const range = parseRangeQuery(query);
      // Restricted from orders: no series at all, rather than a line of zeros that would read as "no sales".
      if (hidden(denies, 'orders'))
        return {
          status: 200,
          data: { dateRange: { range: query.range ?? 'MONTH', ...describeRange(range) }, basis: 'ORDER_DATE', currency: 'INR', points: [] },
        };
      const rows = await orders
        .aggregate([
          { $match: { ...orderScope(scope), createdAt: { $gte: range.from, $lt: range.to }, status: { $nin: NOT_SALES } } },
          {
            $group: {
              _id: { $dateToString: { format: ISO_DAY, date: '$createdAt', timezone: '+05:30' } },
              orders: { $sum: 1 },
              net: { $sum: '$totalPaise' },
            },
          },
        ])
        .toArray();
      const by = new Map(rows.map((r) => [r._id, r]));
      const points = [];
      for (let t = range.from.getTime(); t < range.to.getTime(); t += DAY_MS) {
        const date = describeRange({ from: new Date(t), to: new Date(t + DAY_MS) }).from;
        const r = by.get(date);
        points.push({ date, orders: r?.orders ?? 0, netSalesPaise: num(r?.net) });
      }
      return {
        status: 200,
        data: { dateRange: { range: query.range ?? 'MONTH', ...describeRange(range) }, basis: 'ORDER_DATE', currency: 'INR', points },
      };
    },

    // Work waiting right now, whatever the date (D-0146). Marketing sees its own orders only and no customer or ticket counts.
    async actionQueue({ role, scope, denies }) {
      const now = clock();
      const items = [
        { id: 'ORDERS_AWAITING_APPROVAL', count: await orders.countDocuments({ ...orderScope(scope), status: 'PENDING_APPROVAL' }) },
      ];
      if (role !== 'MARKETING') {
        const [customers, open] = await Promise.all([
          profiles.countDocuments({ 'approval.status': 'PENDING' }),
          tickets.countDocuments({ status: { $in: OPEN_TICKET_STATUSES } }),
        ]);
        items.push({ id: 'CUSTOMERS_AWAITING_APPROVAL', count: customers }, { id: 'OPEN_TICKETS', count: open });
        // Payments needing review (D-0149): money arrived for an order that can no longer be paid (a refund is due) or the payment is
        // disputed. Shown to the roles that may read payments.
        items.push({
          id: 'PAYMENTS_NEEDING_REVIEW',
          count: await payments.countDocuments({ $or: [{ refundRequired: true }, { status: 'DISPUTED' }] }),
        });
        // Low stock (D-0149): stock lines at or below the one threshold the owner set, in whole units. No threshold, no item.
        const limit = role === 'SUPER_ADMIN' || role === 'GENERAL_MANAGER' ? await settings?.lowStockThreshold() : null;
        if (limit !== null && limit !== undefined)
          items.push({ id: 'LOW_STOCK_ITEMS', count: await balances.countDocuments({ onHandMicro: { $lte: limit * 1_000_000 } }) });
      }
      const shown = items.filter((i) => !hidden(denies, AREA_OF_QUEUE_ITEM[i.id]));
      return { status: 200, data: { items: shown, generatedAt: now.toISOString() } };
    },

    async dashboard({ user, role, scope, denies, query }) {
      const unknown = Object.keys(query).filter((k) => !['range', 'from', 'to', 'compare'].includes(k));
      if (unknown.length > 0) throw validation(unknown[0], 'PARAMETER_NOT_ALLOWED');
      if (query.compare !== undefined && query.compare !== 'PREVIOUS') throw validation('compare', 'VALUE_NOT_VALID');
      const rangeName = query.range ?? 'MONTH';
      const compare = query.compare === 'PREVIOUS';
      const r = await buildDashboard({ user, role, scope, denies, rangeName, from: query.from, to: query.to, compare });
      return { status: 200, data: r.data, version: r.version };
    },

    async catalogue({ role, denies }) {
      return { items: (await visibleKpis(role, denies)).map(toDefinition), nextCursor: null };
    },

    // Replace the user's chosen cards. The first save needs no version; after that If-Match must carry the current one.
    async savePreferences({ user, role, scope, denies, body, ifMatch }) {
      const permitted = new Set((await visibleKpis(role, denies)).map((k) => k.id));
      const ids = body.selectedKpiIds;
      if (!Array.isArray(ids) || ids.length > MAX_SELECTED_KPIS) throw validation('selectedKpiIds', 'LIST_TOO_LONG');
      for (const id of ids) {
        if (!KPI_LIBRARY.some((k) => k.id === id)) throw validation('selectedKpiIds', 'KPI_UNKNOWN');
        if (!permitted.has(id)) throw validation('selectedKpiIds', 'KPI_NOT_PERMITTED');
      }
      if (new Set(ids).size !== ids.length) throw validation('selectedKpiIds', 'DUPLICATE_KPI');
      const layout = body.layout ?? [];
      if (!Array.isArray(layout) || layout.length > MAX_SELECTED_KPIS) throw validation('layout', 'LIST_TOO_LONG');
      const seen = new Set();
      for (const l of layout) {
        if (!ids.includes(l.kpiId)) throw validation('layout', 'KPI_NOT_SELECTED');
        if (seen.has(l.kpiId)) throw validation('layout', 'DUPLICATE_KPI');
        if (!Number.isInteger(l.position) || l.position < 0 || l.position > 999) throw validation('layout', 'POSITION_NOT_VALID');
        seen.add(l.kpiId);
      }
      const at = clock();
      const existing = await prefs.findOne({ userId: user._id });
      const set = { selectedKpiIds: ids, layout: layout.map((l) => ({ kpiId: l.kpiId, position: l.position })), updatedAt: at };
      if (!existing) {
        try {
          await prefs.insertOne({ userId: user._id, ...set, version: 1, createdAt: at });
        } catch (err) {
          if (err?.code !== 11000) throw err;
          throw new ApiError(
            412,
            'VERSION_MISMATCH',
            'Record changed',
            'Your dashboard settings were changed elsewhere. Reload and try again.',
          );
        }
      } else {
        const expected = parseIfMatch(ifMatch);
        const done = await prefs.findOneAndUpdate({ userId: user._id, version: expected }, { $set: set, $inc: { version: 1 } });
        if (!done)
          throw new ApiError(
            412,
            'VERSION_MISMATCH',
            'Record changed',
            'Your dashboard settings were changed elsewhere. Reload and try again.',
          );
      }
      const r = await buildDashboard({ user, role, scope, denies, rangeName: 'MONTH' });
      return { status: 200, data: r.data, version: r.version };
    },

    // One report: totals and a breakdown by customer type and by PIN code, for orders placed in the period (order date).
    async salesFigures({ kind, query, scope }) {
      const allowed = kind === 'MONTHLY' ? ['year', 'month', 'pinCodeId', 'customerType'] : ['financialYear', 'pinCodeId', 'customerType'];
      const unknown = Object.keys(query).filter((k) => !allowed.includes(k));
      if (unknown.length > 0) throw validation(unknown[0], 'PARAMETER_NOT_ALLOWED');
      let range;
      let period;
      if (kind === 'MONTHLY') {
        const year = /^\d{4}$/.test(String(query.year)) ? Number(query.year) : NaN;
        const month = /^\d{1,2}$/.test(String(query.month)) ? Number(query.month) : NaN;
        if (!(year >= 2000 && year <= 2100)) throw validation('year', 'YEAR_NOT_VALID');
        if (!(month >= 1 && month <= 12)) throw validation('month', 'MONTH_NOT_VALID');
        range = monthRange(year, month);
        period = `${year}-${String(month).padStart(2, '0')}`;
      } else {
        range = periodGuard(() => financialYearRange(query.financialYear));
        period = query.financialYear;
      }
      const filter = { ...orderScope(scope), createdAt: { $gte: range.from, $lt: range.to }, status: { $nin: NOT_SALES } };
      if (query.pinCodeId !== undefined) {
        const pin = oidOf(query.pinCodeId);
        if (!pin) throw validation('pinCodeId', 'ID_NOT_VALID');
        filter.pinCodeId = filter.pinCodeId ? { $in: filter.pinCodeId.$in.filter((x) => String(x) === String(pin)) } : pin;
      }
      if (query.customerType !== undefined) {
        if (!TYPES.includes(query.customerType)) throw validation('customerType', 'CUSTOMER_TYPE_NOT_VALID');
        filter.selectedCustomerType = query.customerType;
      }
      const sums = {
        orders: { $sum: 1 },
        gross: { $sum: '$subtotalPaise' },
        discount: { $sum: '$discountPaise' },
        net: { $sum: '$totalPaise' },
      };
      const [facet] = await orders
        .aggregate([
          { $match: filter },
          {
            $facet: {
              total: [{ $group: { _id: null, ...sums } }],
              byType: [{ $group: { _id: '$selectedCustomerType', ...sums } }, { $sort: { _id: 1 } }],
              byPin: [{ $group: { _id: '$pinCode', ...sums } }, { $sort: { net: -1, _id: 1 } }, { $limit: 200 }],
            },
          },
        ])
        .toArray();
      const t = money(facet.total);
      const settled = await settledFigures(filter);
      const row = (dimension) => (r) => ({
        dimension,
        key: r._id,
        orders: r.orders,
        grossSalesPaise: num(r.gross),
        discountPaise: num(r.discount),
        netSalesPaise: num(r.net),
      });
      return {
        period,
        basis: 'ORDER_DATE',
        totalOrders: t.orders,
        grossSalesPaise: num(t.gross),
        discountPaise: num(t.discount),
        refundPaise: settled.refunded,
        invoicedPaise: settled.invoiced,
        collectedPaise: settled.collected,
        netSalesPaise: num(t.net),
        currency: 'INR',
        breakdown: [
          ...facet.byType.map(row('CUSTOMER_TYPE')),
          ...facet.byPin.map(row('PIN_CODE')),
          ...(await salesBreakdown(db, orders, filter)),
        ],
        generatedAt: clock().toISOString(),
      };
    },

    // One report as the API sends it: figures plus a trace that somebody looked (PRD 16.4).
    // Support ticket analytics (PRD 18.2; D-0262). With no dates: the last 30 days, today included. Viewing it is audited.
    async ticketReport({ query, actor, ip, requestId }) {
      const now = clock();
      const DAY_MS = 24 * 3600 * 1000;
      const chosen = query.from !== undefined || query.to !== undefined;
      const range = periodGuard(() =>
        chosen
          ? dashboardRange('CUSTOM', now, { from: query.from, to: query.to })
          : (({ to }) => ({ from: new Date(to.getTime() - 30 * DAY_MS), to }))(dashboardRange('TODAY', now)),
      );
      const { from, to } = describeRange(range);
      const data = { from, to, generatedAt: now.toISOString(), ...(await ticketFigures(db, range, now)) };
      await appendAuditEvent(
        db,
        {
          actorUserId: String(actor.id),
          actorRole: actor.role,
          actorName: actor.fullName,
          action: 'REPORT_VIEWED',
          module: 'reports',
          targetType: 'ticketReport',
          targetId: `${from}..${to}`,
          before: null,
          after: { from, to },
          ip: ip ?? null,
          requestId,
          reason: null,
        },
        { clock },
      );
      return { status: 200, data };
    },

    async salesReport({ kind, query, scope, actor, ip, requestId }) {
      const data = await this.salesFigures({ kind, query, scope });
      await appendAuditEvent(
        db,
        {
          actorUserId: String(actor.id),
          actorRole: actor.role,
          actorName: actor.fullName,
          action: 'REPORT_VIEWED',
          module: 'reports',
          targetType: 'salesReport',
          targetId: `${kind}:${data.period}`,
          before: null,
          after: { kind, period: data.period, pinCodeId: query.pinCodeId ?? null, customerType: query.customerType ?? null },
          ip: ip ?? null,
          requestId,
          reason: null,
        },
        { clock },
      );
      return { status: 200, data };
    },
  });
}
