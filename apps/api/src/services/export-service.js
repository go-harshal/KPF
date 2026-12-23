// Excel exports of the sales reports (D-0139; PRD 14, 16.4). Super Admin only. Asking creates a job and answers 202; the worker builds the
// file; the file is kept for EXPORT_TTL_MS after it is ready and then removed. Every file carries a visible "confidential" banner, a
// printed header and footer, and the name of the person who asked. Asking and downloading are both audited.
import crypto from 'node:crypto';
import { ObjectId } from 'mongodb';
import { ApiError } from '@kpf/shared';
import { appendAuditEvent, readAuditEvents } from '../db/audit.js';
import { executeIdempotent, parseIdempotencyKey, requestHash } from '../db/idempotency.js';
import { AUDIT_EXPORT_MAX_DAYS, AUDIT_EXPORT_MAX_ROWS, EXPORT_JOBS, MAX_OPEN_EXPORTS } from '../db/exports.js';
import { auditWorkbook } from '../reports/audit-sheet.js';
import { buildXlsx } from '../reports/xlsx.js';
import { indiaDay } from './ledger-service.js';
import { StorageError } from '../uploads/storage.js';
import { maskIp } from './audit-read-service.js';
import { createBookService } from './book-service.js';
import { createLedgerService } from './ledger-service.js';

export const EXPORT_TTL_MS = 15 * 60 * 1000;
const STALE_PROCESSING_MS = 10 * 60 * 1000;
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const KIND = { SALES_MONTHLY: 'MONTHLY', SALES_YEARLY: 'YEARLY' };
const FILTER_KEYS = {
  SALES_MONTHLY: ['year', 'month', 'pinCodeId', 'customerType'],
  SALES_YEARLY: ['financialYear', 'pinCodeId', 'customerType'],
  LEDGER: ['accountId'],
  BOOK: ['accountId'],
};
const LEDGER_EXPORT_MAX_ROWS = 10000;
const LEDGER_WORDS = {
  OPENING_BALANCE: 'Opening balance',
  SALE: 'Sale',
  PAYMENT_CASH: 'Cash received',
  PAYMENT_ONLINE: 'Online payment',
  REFUND: 'Refund',
  ADJUSTMENT: 'Correction',
};
const BOOK_WORDS = {
  OPENING_BALANCE: 'Opening balance',
  ENTRY: 'Entry',
  COUNTER_CASH: 'Counter cash received',
  CASH_REVERSAL: 'Cash entry reversed',
  ONLINE_PAYMENT: 'Online payment received',
  ONLINE_REFUND: 'Online refund',
  GATEWAY_FEE: 'Razorpay fee',
};
const BOOK_KIND_WORDS = { CASH: 'Cash', BANK: 'Bank', EXPENSE: 'Expense', SUPPLIER: 'Supplier', GATEWAY: 'Razorpay clearing' };
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const validation = (path, message) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', {
    meta: { errors: [{ path, message }] },
  });
const oidOf = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);
const iso = (d) => new Date(d).toISOString();

export function createExportService({
  client,
  db,
  storage,
  dashboard,
  clock = () => new Date(),
  // Built here unless given, so the worker (which does the building) cannot be left without one.
  ledger = createLedgerService({ client, db, clock }),
  books = createBookService({ client, db, clock }),
}) {
  const jobs = db.collection(EXPORT_JOBS);

  const audit = (action, job, actor, { ip, requestId }, after = null) =>
    appendAuditEvent(
      db,
      {
        actorUserId: actor.id ? String(actor.id) : null,
        actorRole: actor.role,
        actorName: actor.fullName ?? null,
        action,
        module: 'exports',
        targetType: 'exportJob',
        targetId: String(job._id),
        before: null,
        after: { exportType: job.exportType, filters: job.filters, ...(after ?? {}) },
        ip: ip ?? null,
        requestId,
        reason: null,
      },
      { clock },
    );

  const toResource = (j, baseUrl) => ({
    id: String(j._id),
    exportType: j.exportType,
    status: j.status,
    createdAt: iso(j.createdAt),
    ...(j.expiresAt ? { expiresAt: iso(j.expiresAt) } : {}),
    ...(j.status === 'READY' ? { downloadUrl: `${baseUrl}/admin/exports/${j._id}/download` } : {}),
    watermarked: true,
  });

  function checkShape(body, types) {
    if (!types.includes(body.exportType)) throw validation('exportType', 'EXPORT_TYPE_NOT_AVAILABLE');
    if (body.format !== undefined && body.format !== 'XLSX') throw validation('format', 'ONLY_XLSX');
    if (body.watermark !== undefined && body.watermark !== true) throw validation('watermark', 'MUST_BE_TRUE');
    const f = body.filters;
    if (!f || typeof f !== 'object' || Array.isArray(f)) throw validation('filters', 'MUST_BE_AN_OBJECT');
    return f;
  }

  function checkBody(body) {
    const f = checkShape(body, Object.keys(FILTER_KEYS));
    const allowed = FILTER_KEYS[body.exportType];
    const filters = {};
    for (const [k, v] of Object.entries(f)) {
      if (!allowed.includes(k)) throw validation(`filters.${k}`, 'FILTER_NOT_ALLOWED');
      if (typeof v !== 'string' && typeof v !== 'number') throw validation(`filters.${k}`, 'MUST_BE_TEXT_OR_NUMBER');
      filters[k] = String(v);
    }
    return filters;
  }

  // The audit export (D-0248): a period is required, and module, action and person narrow it the way the screen does.
  function auditFilters(body) {
    const f = checkShape(body, ['AUDIT']);
    const filters = {};
    for (const [k, v] of Object.entries(f)) {
      if (!['from', 'to', 'module', 'action', 'actorId'].includes(k)) throw validation(`filters.${k}`, 'FILTER_NOT_ALLOWED');
      if (typeof v !== 'string' || v.length < 1 || v.length > 100) throw validation(`filters.${k}`, 'TEXT_LENGTH');
      filters[k] = v;
    }
    for (const k of ['from', 'to'])
      if (!/^\d{4}-\d{2}-\d{2}/.test(filters[k] ?? '') || Number.isNaN(Date.parse(filters[k])))
        throw validation(`filters.${k}`, 'DATE_NOT_VALID');
    const span = Date.parse(filters.to) - Date.parse(filters.from);
    if (span < 0) throw validation('filters.from', 'AFTER_TO');
    if (span > AUDIT_EXPORT_MAX_DAYS * 86400000) throw validation('filters.to', 'PERIOD_TOO_LONG');
    return filters;
  }

  // Never later than the moment the export was asked for, so the file does not depend on when the worker got to it.
  const auditQuery = (filters, askedAt) => ({
    createdAt: { $gte: new Date(filters.from), $lte: new Date(Math.min(Date.parse(filters.to), askedAt.getTime())) },
    ...(filters.module ? { module: filters.module } : {}),
    ...(filters.action ? { action: filters.action } : {}),
    ...(filters.actorId ? { actorUserId: filters.actorId } : {}),
  });

  // One account's statement (PRD 14.3; D-0285): every entry, oldest first, with the running balance.
  async function ledgerFile(job) {
    const { account, rows } = await ledger.exportRows(job.filters.accountId, LEDGER_EXPORT_MAX_ROWS);
    const stamp = iso(clock());
    const who = job.requestedByName ?? 'Super Admin';
    const bold = (v) => ({ v, bold: true });
    const rupees = (paise) => ({ v: paise / 100 });
    let balance = 0;
    const lines = rows.slice(0, LEDGER_EXPORT_MAX_ROWS).map((e) => {
      const amount = Number(e.amountPaise);
      balance += e.side === 'DEBIT' ? amount : -amount;
      return [
        { v: indiaDay(e.txnAt) },
        { v: LEDGER_WORDS[e.entryType] ?? e.entryType },
        { v: e.description ?? '' },
        e.side === 'DEBIT' ? rupees(amount) : { v: '' },
        e.side === 'CREDIT' ? rupees(amount) : { v: '' },
        rupees(balance),
      ];
    });
    return buildXlsx(
      [
        {
          name: 'Statement',
          widths: [14, 24, 40, 14, 14, 14],
          rows: [
            [bold(`CONFIDENTIAL - Kunal Poultry Farms - statement - exported by ${who} on ${stamp}`)],
            [bold('Customer'), { v: account.customerName ?? '' }],
            [bold('Address'), { v: [account.addressLabel, account.pinCode].filter(Boolean).join(', ') }],
            [bold('Balance due (INR)'), rupees(account.balancePaise)],
            [{ v: 'A transaction statement, not a tax invoice or a statutory book of account. A negative balance is an advance.' }],
            ...(rows.length > LEDGER_EXPORT_MAX_ROWS ? [[bold(`Only the first ${LEDGER_EXPORT_MAX_ROWS} entries are in this file.`)]] : []),
            [],
            ['Date', 'Entry', 'Details', 'Debit', 'Credit', 'Balance'].map(bold),
            ...lines,
          ],
        },
      ],
      {
        title: 'Transaction statement',
        header: 'CONFIDENTIAL - Kunal Poultry Farms',
        footer: `Exported by ${who} on ${stamp}`,
      },
    );
  }

  // One cash, bank, expense or supplier statement (PRD 14.3; D-0290): every entry, oldest first, with the running balance.
  async function bookFile(job) {
    const { account, rows } = await books.exportRows(job.filters.accountId, LEDGER_EXPORT_MAX_ROWS);
    const stamp = iso(clock());
    const who = job.requestedByName ?? 'Super Admin';
    const bold = (v) => ({ v, bold: true });
    const rupees = (paise) => ({ v: paise / 100 });
    let balance = 0;
    const lines = rows.slice(0, LEDGER_EXPORT_MAX_ROWS).map((e) => {
      const amount = Number(e.amountPaise);
      balance += e.side === 'DEBIT' ? amount : -amount;
      return [
        { v: indiaDay(e.txnAt) },
        { v: BOOK_WORDS[e.entryType] ?? e.entryType },
        { v: e.description ?? '' },
        e.side === 'DEBIT' ? rupees(amount) : { v: '' },
        e.side === 'CREDIT' ? rupees(amount) : { v: '' },
        rupees(balance),
      ];
    });
    return buildXlsx(
      [
        {
          name: 'Statement',
          widths: [14, 24, 40, 14, 14, 14],
          rows: [
            [bold(`CONFIDENTIAL - Kunal Poultry Farms - statement - exported by ${who} on ${stamp}`)],
            [bold(BOOK_KIND_WORDS[account.kind] ?? account.kind), { v: account.name }],
            [bold('Balance (INR)'), rupees(account.balancePaise)],
            [{ v: 'A transaction statement, not a statutory book of account. Balance is debit less credit.' }],
            ...(rows.length > LEDGER_EXPORT_MAX_ROWS ? [[bold(`Only the first ${LEDGER_EXPORT_MAX_ROWS} entries are in this file.`)]] : []),
            [],
            ['Date', 'Entry', 'Details', 'Debit', 'Credit', 'Balance'].map(bold),
            ...lines,
          ],
        },
      ],
      {
        title: 'Transaction statement',
        header: 'CONFIDENTIAL - Kunal Poultry Farms',
        footer: `Exported by ${who} on ${stamp}`,
      },
    );
  }

  async function fileFor(job) {
    if (job.exportType === 'LEDGER') return ledgerFile(job);
    if (job.exportType === 'BOOK') return bookFile(job);
    if (job.exportType !== 'AUDIT')
      return workbookFor(job, await dashboard.salesFigures({ kind: KIND[job.exportType], query: job.filters, scope: null }));
    const events = await readAuditEvents(db, { filter: auditQuery(job.filters, job.createdAt), limit: AUDIT_EXPORT_MAX_ROWS });
    const stamp = iso(clock());
    const who = job.requestedByName ?? 'Super Admin';
    return auditWorkbook({
      events,
      banner: `CONFIDENTIAL - Kunal Poultry Farms - audit log ${job.filters.from} to ${job.filters.to} - exported by ${who} on ${stamp}`,
      footer: `Exported by ${who} on ${stamp}`,
      maskIp,
    });
  }

  async function queue({ actor, exportType, filters, idem, scope, status, baseUrl, ip, requestId }) {
    const result = await executeIdempotent(
      { client, db },
      {
        scope: `${scope}:${actor.id}`,
        key: idem,
        requestHash: requestHash({ operationId: scope, body: { exportType, filters } }),
      },
      async (session) => {
        const open = await jobs.countDocuments(
          { requestedBy: new ObjectId(String(actor.id)), status: { $in: ['QUEUED', 'PROCESSING'] } },
          { session },
        );
        if (open >= MAX_OPEN_EXPORTS)
          throw new ApiError(409, 'EXPORT_LIMIT_REACHED', 'Too many exports', 'Wait for your earlier exports to finish.');
        const at = clock();
        const job = {
          _id: new ObjectId(),
          requestedBy: new ObjectId(String(actor.id)),
          requestedByName: actor.fullName ?? 'Super Admin',
          exportType,
          filters,
          status: 'QUEUED',
          createdAt: at,
          updatedAt: at,
        };
        await jobs.insertOne(job, { session });
        await audit('EXPORT_REQUESTED', job, actor, { ip, requestId });
        return { status, body: toResource(job, baseUrl) };
      },
      { clock },
    );
    return { status: result.status, data: result.body };
  }

  async function expireIfDue(job) {
    if (job.status !== 'READY' || job.expiresAt > clock()) return job;
    const done = await jobs.findOneAndUpdate(
      { _id: job._id, status: 'READY' },
      { $set: { status: 'EXPIRED', storageKey: null, updatedAt: clock() } },
      { returnDocument: 'after' },
    );
    if (job.storageKey) await storage.remove('assets', job.storageKey).catch(() => {});
    return done ?? { ...job, status: 'EXPIRED' };
  }

  const money = (paise) => paise / 100;
  function workbookFor(job, report) {
    const stamp = iso(clock());
    const banner = `CONFIDENTIAL - Kunal Poultry Farms - exported by ${job.requestedByName ?? 'Super Admin'} on ${stamp}`;
    const bold = (v) => ({ v, bold: true });
    const summary = [
      [bold(banner)],
      [],
      [bold('Sales report'), report.period],
      ['Basis', 'Orders counted by the day they were placed (India time); cancelled and rejected orders left out'],
      ['Currency', 'INR (rupees)'],
      [],
      [bold('Item'), bold('Value')],
      ['Orders', report.totalOrders],
      ['Gross sales (before discounts)', money(report.grossSalesPaise)],
      ['Discounts', money(report.discountPaise)],
      ['Refunds', money(report.refundPaise)],
      ['Invoiced for these orders', money(report.invoicedPaise)],
      ['Collected for these orders (refunds not taken off)', money(report.collectedPaise)],
      ['Net sales (after discounts, GST included)', money(report.netSalesPaise)],
    ];
    const split = (dimension, label) => [
      [bold(banner)],
      [],
      [bold(label), bold('Orders'), bold('Gross sales'), bold('Discounts'), bold('Net sales')],
      ...report.breakdown
        .filter((b) => b.dimension === dimension)
        .map((b) => [b.key || 'Not assigned', b.orders, money(b.grossSalesPaise), money(b.discountPaise), money(b.netSalesPaise)]),
    ];
    return buildXlsx(
      [
        { name: 'Summary', widths: [44, 60], rows: summary },
        { name: 'By customer type', widths: [24, 10, 16, 16, 16], rows: split('CUSTOMER_TYPE', 'Customer type') },
        { name: 'By PIN code', widths: [24, 10, 16, 16, 16], rows: split('PIN_CODE', 'PIN code') },
        ...[
          ['PRODUCT', 'Product'],
          ['VARIANT', 'Variant'],
          ['CATEGORY', 'Category'],
          ['PRICING_CLASS', 'Pricing class'],
          ['CUSTOMER', 'Customer'],
          ['DISTRICT', 'District'],
          ['TALUKA', 'Taluka'],
          ['MARKETING_MEMBER', 'Marketing member'],
          ['MANAGER', 'Manager'],
        ].map(([dimension, label]) => ({
          name: `By ${label.toLowerCase()}`,
          widths: [40, 10, 16, 16, 16],
          rows: split(dimension, label),
        })),
      ],
      {
        title: `Sales report ${report.period}`,
        header: 'CONFIDENTIAL - Kunal Poultry Farms',
        footer: `Exported by ${job.requestedByName ?? 'Super Admin'} on ${stamp}`,
      },
    );
  }

  return Object.freeze({
    async create({ actor, body, idempotencyKey, baseUrl, ip, requestId }) {
      const idem = parseIdempotencyKey(idempotencyKey);
      const filters = checkBody(body);
      // Reading the figures once now refuses bad periods, accounts and filters before a job is queued.
      if (body.exportType === 'LEDGER') await ledger.exportRows(filters.accountId, 1);
      else if (body.exportType === 'BOOK') await books.exportRows(filters.accountId, 1);
      else await dashboard.salesFigures({ kind: KIND[body.exportType], query: filters, scope: null });
      return queue({ actor, exportType: body.exportType, filters, idem, scope: 'post_admin_exports', status: 202, baseUrl, ip, requestId });
    },

    async createAudit({ actor, body, idempotencyKey, baseUrl, ip, requestId }) {
      const idem = parseIdempotencyKey(idempotencyKey);
      const filters = auditFilters(body);
      const found = await readAuditEvents(db, { filter: auditQuery(filters, clock()), limit: AUDIT_EXPORT_MAX_ROWS + 1 });
      if (found.length > AUDIT_EXPORT_MAX_ROWS) throw validation('filters.from', 'TOO_MANY_ROWS');
      const scope = 'post_admin_audit_events_export';
      return queue({ actor, exportType: 'AUDIT', filters, idem, scope, status: 200, baseUrl, ip, requestId });
    },

    async get({ actor, id, baseUrl }) {
      const _id = oidOf(id);
      const found = _id ? await jobs.findOne({ _id, requestedBy: new ObjectId(String(actor.id)) }) : null;
      if (!found) throw notFound();
      return { status: 200, data: toResource(await expireIfDue(found), baseUrl) };
    },

    // The file itself. 404 for a job that is not yours or not ready; 410 once it has expired.
    async download({ actor, id, ip, requestId }) {
      const _id = oidOf(id);
      const found = _id ? await jobs.findOne({ _id, requestedBy: new ObjectId(String(actor.id)) }) : null;
      if (!found) throw notFound();
      const job = await expireIfDue(found);
      if (job.status === 'EXPIRED')
        throw new ApiError(410, 'EXPORT_EXPIRED', 'Export expired', 'This file is no longer available. Ask for a new export.');
      if (job.status !== 'READY' || !job.storageKey) throw notFound();
      let buffer;
      try {
        buffer = await storage.read('assets', job.storageKey, { maxBytes: Number(job.bytes) });
      } catch (err) {
        if (err instanceof StorageError) throw notFound();
        throw err;
      }
      await audit('EXPORT_DOWNLOADED', job, actor, { ip, requestId });
      return { type: XLSX_TYPE, buffer, name: `kpf-${job.exportType.toLowerCase().replace(/_/g, '-')}-${String(job._id).slice(-6)}.xlsx` };
    },

    // Worker: builds queued exports, fails ones stuck in PROCESSING, and removes files whose time is up.
    async processQueued({ limit = 5 } = {}) {
      const now = clock();
      const stuck = await jobs.updateMany(
        { status: 'PROCESSING', startedAt: { $lt: new Date(now.getTime() - STALE_PROCESSING_MS) } },
        { $set: { status: 'FAILED', errorCode: 'TIMED_OUT', updatedAt: now } },
      );
      let built = 0;
      let failed = stuck.modifiedCount;
      for (let n = 0; n < limit; n++) {
        const job = await jobs.findOneAndUpdate(
          { status: 'QUEUED' },
          { $set: { status: 'PROCESSING', startedAt: clock(), updatedAt: clock() } },
          { sort: { createdAt: 1 }, returnDocument: 'after' },
        );
        if (!job) break;
        try {
          const buffer = await fileFor(job);
          const storageKey = await storage.put(buffer, 'assets');
          const readyAt = clock();
          await jobs.updateOne(
            { _id: job._id, status: 'PROCESSING' },
            {
              $set: {
                status: 'READY',
                storageKey,
                bytes: buffer.length,
                checksumSha256: crypto.createHash('sha256').update(buffer).digest('hex'),
                readyAt,
                expiresAt: new Date(readyAt.getTime() + EXPORT_TTL_MS),
                errorCode: null,
                updatedAt: readyAt,
              },
            },
          );
          built += 1;
        } catch (err) {
          failed += 1;
          await jobs.updateOne(
            { _id: job._id, status: 'PROCESSING' },
            { $set: { status: 'FAILED', errorCode: String(err?.code ?? 'GENERATION_FAILED').slice(0, 60), updatedAt: clock() } },
          );
        }
      }
      return { built, failed };
    },

    async sweepExpired({ limit = 100 } = {}) {
      const due = await jobs
        .find({ status: 'READY', expiresAt: { $lt: clock() } })
        .limit(limit)
        .toArray();
      for (const job of due) await expireIfDue(job);
      return { expired: due.length };
    },
  });
}
