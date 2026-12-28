// GST invoices (PRD 10.6, 10.7; D-0335). One invoice per order, numbered without gaps within the financial year, written once and its
// contents never changed. It is issued when the order is paid, or earlier for cash that the Marketing team is going to collect (PRD
// 13.3: cash only against an issued invoice; D-0336). An unpaid invoiced order that is cancelled marks its invoice cancelled; the number
// is kept and not used again. Nothing is issued until the Super Admin has entered the company's own details and switched invoices on;
// orders paid before that get theirs from the worker's next run.
import { ObjectId } from 'mongodb';
import { ApiError, billingAddressLine, invoiceRules } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { PRODUCTS } from '../db/catalogue.js';
import { CUSTOMER_ADDRESSES, CUSTOMER_PROFILES } from '../db/customers.js';
import { CREDIT_NOTES, INVOICES } from '../db/invoices.js';
import { COUNTERS, ORDERS } from '../db/orders.js';
import { PAYMENTS, REFUNDS } from '../db/payments.js';
import { runInTransaction } from '../db/transaction.js';
import { renderInvoicePdf } from './invoice-pdf.js';
import { marketingQuery } from './order-service.js';
import { maskRecipient } from './masking.js';

export const PAID_FOR_INVOICE = ['CAPTURED', 'PARTIALLY_REFUNDED'];
// An invoice is for goods that are going to be handed over: not for a cancelled order, nor while its stock is short.
const NOT_BILLED = ['CANCELLED', 'STOCK_EXCEPTION'];
const UNPAID = [null, undefined, 'CREATED', 'PENDING', 'FAILED', 'CANCELLED'];
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const oidOf = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);
const iso = (d) => d.toISOString();

export function toCreditNoteResource(n) {
  return {
    id: String(n._id),
    creditNoteNumber: n.creditNoteNumber,
    invoiceId: String(n.invoiceId),
    invoiceNumber: n.invoiceNumber,
    orderId: String(n.orderId),
    refundId: String(n.refundId),
    taxablePaise: n.totals.taxablePaise,
    gstIncludedPaise: n.totals.gstIncludedPaise,
    totalPaise: n.totals.totalPaise,
    currency: 'INR',
    issuedAt: iso(n.issuedAt),
  };
}

export function toInvoiceResource(i, language = 'en', notes = []) {
  return {
    id: String(i._id),
    invoiceNumber: i.invoiceNumber,
    kind: i.kind,
    orderId: String(i.orderId),
    orderNumber: i.orderNumber,
    customerId: String(i.customerUserId),
    ...(i.addressId ? { addressId: String(i.addressId) } : {}),
    billingName: i.recipient.name,
    ...(i.recipient.gstin ? { gstin: i.recipient.gstin } : {}),
    lines: i.lines,
    subtotalPaise: i.totals.subtotalPaise,
    gstIncludedPaise: i.totals.gstIncludedPaise,
    totalPaise: i.totals.totalPaise,
    currency: 'INR',
    issuedAt: iso(i.issuedAt),
    ...(i.cancelledAt ? { cancelledAt: iso(i.cancelledAt) } : {}),
    ...(notes.length ? { creditNotes: notes.map(toCreditNoteResource) } : {}),
    language,
  };
}

export function createInvoiceService({ client, db, clock = () => new Date(), log = () => {} }) {
  const invoices = db.collection(INVOICES);
  const orders = db.collection(ORDERS);
  const settings = db.collection('settings');
  const creditNotes = db.collection(CREDIT_NOTES);
  const refunds = db.collection(REFUNDS);
  const payments = db.collection(PAYMENTS);

  const profile = async (session) => (await settings.findOne({ key: 'INVOICE_PROFILE' }, { session }))?.value ?? null;

  async function build(session, order, company) {
    const missingHsn = order.lines.filter((l) => !l.taxCode).map((l) => l.productId);
    const products = missingHsn.length
      ? await db
          .collection(PRODUCTS)
          .find({ _id: { $in: missingHsn } }, { session, projection: { taxCode: 1 } })
          .toArray()
      : [];
    // Orders placed before the HSN was copied onto their lines take the product's code.
    const hsnOf = new Map(products.map((p) => [String(p._id), p.taxCode ?? null]));
    const lines = invoiceRules.invoiceLines(
      order.lines.map((l) => ({ ...l, taxCode: l.taxCode ?? hsnOf.get(String(l.productId)) ?? null })),
    );
    return { lines, ...invoiceRules.invoiceReadiness(company, lines) };
  }

  async function recipientOf(session, order, company) {
    const [person, address] = await Promise.all([
      db.collection(CUSTOMER_PROFILES).findOne({ userId: order.customerUserId }, { session }),
      db.collection(CUSTOMER_ADDRESSES).findOne({ _id: order.addressId }, { session }),
    ]);
    return {
      name: person?.fullName ?? 'Customer',
      businessName: address?.businessName ?? person?.businessName ?? null,
      // what the customer asked to be billed at (D-0347); otherwise the registered address the order was priced for
      address: order.billingAddress
        ? billingAddressLine(order.billingAddress)
        : address
          ? [address.addressLine1, address.addressLine2, address.villageCityName, address.districtName, address.stateName, address.pinCode]
              .filter(Boolean)
              .join(', ')
          : null,
      gstin: order.buyerGstin ?? null,
      ...invoiceRules.recipientState(order.billingAddress ? order.billingAddress.state : address?.stateName, company),
    };
  }

  const actorSystem = { actorUserId: 'system', actorRole: 'SYSTEM', actorName: 'System' };

  /** Writes the invoice inside the caller's transaction. `billable(order)` says whether this order may be invoiced now. */
  async function issue(session, _id, { billable, actor = actorSystem, requestId = null, onProblems }) {
    const found = await invoices.findOne({ orderId: _id }, { session });
    if (found) return found;
    const order = await orders.findOne({ _id }, { session });
    if (!order || !billable(order)) return null;
    const company = await profile(session);
    const { lines, problems, kind } = await build(session, order, company);
    if (problems.length) {
      onProblems(order, problems);
      return null;
    }
    const at = clock();
    const financialYear = invoiceRules.financialYear(at);
    // The counter moves inside this transaction, so a failed issue leaves no gap in the numbers.
    const counter = await db
      .collection(COUNTERS)
      .findOneAndUpdate(
        { _id: `invoice:${company.numberPrefix}:${financialYear}` },
        { $inc: { seq: 1 } },
        { upsert: true, returnDocument: 'after', session },
      );
    const sequence = Number(counter.seq);
    const supplier = { ...company };
    delete supplier.enabled;
    delete supplier.numberPrefix;
    const doc = {
      _id: new ObjectId(),
      invoiceNumber: invoiceRules.invoiceNumberOf(company.numberPrefix, financialYear, sequence),
      financialYear,
      sequence,
      kind,
      orderId: _id,
      orderNumber: order.orderNumber,
      customerUserId: order.customerUserId,
      addressId: order.addressId ?? null,
      supplier,
      recipient: await recipientOf(session, order, company),
      lines,
      totals: invoiceRules.invoiceTotals(lines),
      issuedAt: at,
    };
    await invoices.insertOne(doc, { session });
    // Not a change of the order itself, so its version stays as it was.
    await orders.updateOne({ _id }, { $set: { invoiceId: doc._id, invoiceNumber: doc.invoiceNumber } }, { session });
    await appendAuditEvent(
      db,
      {
        ...actor,
        action: 'INVOICE_ISSUED',
        module: 'invoices',
        targetType: 'invoice',
        targetId: String(doc._id),
        before: null,
        after: { invoiceNumber: doc.invoiceNumber, orderId: String(_id), totalPaise: doc.totals.totalPaise },
        ip: null,
        requestId: requestId ?? `invoice-${iso(at)}`,
        reason: null,
      },
      { session, clock },
    );
    return doc;
  }

  async function guarded(_id, options) {
    try {
      return await runInTransaction(client, (session) => issue(session, _id, options));
    } catch (err) {
      // Two callers at once: the unique index let one through; give the other the same invoice.
      if (err?.code !== 11000) throw err;
      return invoices.findOne({ orderId: _id });
    }
  }

  /** The order's invoice, issuing it first when the order is paid and everything needed is there. Null when there is none. */
  async function ensureForOrder(orderId, { requestId = null } = {}) {
    const _id = typeof orderId === 'string' ? oidOf(orderId) : orderId;
    if (!_id) return null;
    const existing = await invoices.findOne({ orderId: _id });
    if (existing) return existing;
    if (!(await profile())?.enabled) return null;
    return guarded(_id, {
      requestId,
      billable: (o) => !NOT_BILLED.includes(o.status) && PAID_FOR_INVOICE.includes(o.paymentStatus),
      onProblems: (o, problems) => log('warn', { message: 'invoice not issued', orderNumber: o.orderNumber, problems }),
    });
  }

  /** The invoice for an approved order that is about to be paid in cash to the Marketing team. Asking again gives the same one. */
  async function issueForCash({ orderId, actor, scope = null, requestId = null }) {
    const _id = oidOf(orderId);
    const order = _id ? await orders.findOne({ $and: [{ _id }, marketingQuery(scope)] }) : null;
    if (!order) throw notFound();
    const unpaid = (o) => o.status === 'PAYMENT_PENDING' && UNPAID.includes(o.paymentStatus);
    let found = await invoices.findOne({ orderId: _id });
    if (!found) {
      if (!unpaid(order)) throw new ApiError(409, 'ORDER_NOT_PAYABLE', 'Not allowed', 'This order is not waiting for payment.');
      let problems = [];
      if ((await profile())?.enabled)
        found = await guarded(_id, {
          billable: unpaid,
          requestId,
          actor: { actorUserId: String(actor.id), actorRole: actor.role, actorName: actor.fullName },
          onProblems: (_o, list) => (problems = list),
        });
      else problems = ['INVOICES_SWITCHED_OFF'];
      if (!found)
        throw new ApiError(409, 'INVOICE_NOT_READY', 'Not allowed', 'The invoice cannot be issued yet. Ask the Super Admin.', {
          meta: { errors: problems.map((message) => ({ path: 'invoice', message })) },
        });
    }
    return { status: 201, data: toInvoiceResource(found) };
  }

  const owned = async (user, id) => {
    const _id = oidOf(id);
    const doc = _id ? await invoices.findOne({ _id, customerUserId: user._id }) : null;
    if (!doc) throw notFound();
    return doc;
  };
  const fileOf = async (doc, language) => {
    const lang = language === 'hi' ? 'hi' : 'en';
    return {
      buffer: await renderInvoicePdf(doc, lang),
      name: `${doc.invoiceNumber.replaceAll('/', '-')}${lang === 'hi' ? '-hi' : ''}.pdf`,
    };
  };

  const notesOf = (invoiceId, session) => creditNotes.find({ invoiceId }, { session }).sort({ issuedAt: 1 }).toArray();
  const conflictNote = (code, detail) => new ApiError(409, code, 'Not allowed', detail);

  /**
   * Which of these refunds have a credit note, and which could be given one: a completed return of the money that paid an order with
   * an invoice. A second payment sent back changes nothing that was charged.
   */
  async function creditStateOf(refundDocs) {
    if (!refundDocs.length) return new Map();
    const [notes, paid, billed] = await Promise.all([
      creditNotes.find({ refundId: { $in: refundDocs.map((r) => r._id) } }).toArray(),
      payments.find({ _id: { $in: refundDocs.map((r) => r.paymentId) }, settledOrder: true }, { projection: { _id: 1 } }).toArray(),
      invoices.find({ orderId: { $in: refundDocs.map((r) => r.orderId) }, cancelledAt: { $exists: false } }).toArray(),
    ]);
    const noteOf = new Map(notes.map((n) => [String(n.refundId), n]));
    const settled = new Set(paid.map((p) => String(p._id)));
    const invoiceOf = new Map(billed.map((i) => [String(i.orderId), i]));
    return new Map(
      refundDocs.map((r) => {
        const note = noteOf.get(String(r._id)) ?? null;
        const invoice = invoiceOf.get(String(r.orderId)) ?? null;
        const due = !note && r.status === 'PROCESSED' && settled.has(String(r.paymentId)) && Boolean(invoice);
        return [String(r._id), { note, invoice, due }];
      }),
    );
  }

  async function issueCreditNote({ refundId, actor, requestId = null, ip = null }) {
    const _id = oidOf(refundId);
    if (!_id) throw notFound();
    const write = () =>
      runInTransaction(client, async (session) => {
        const found = await creditNotes.findOne({ refundId: _id }, { session });
        if (found) return found;
        const refund = await refunds.findOne({ _id }, { session });
        if (!refund) throw notFound();
        if (refund.status !== 'PROCESSED') throw conflictNote('REFUND_NOT_PROCESSED', 'The provider has not completed this refund yet.');
        const payment = await payments.findOne({ _id: refund.paymentId }, { session });
        if (!payment?.settledOrder)
          throw conflictNote('REFUND_OF_EXTRA_PAYMENT', 'This returned money that was not the payment for the order: the invoice stands.');
        const invoice = await invoices.findOne({ orderId: refund.orderId }, { session });
        if (!invoice || invoice.cancelledAt) throw conflictNote('NO_INVOICE_TO_CREDIT', 'The order has no invoice in force to credit.');
        let lines;
        try {
          lines = invoiceRules.creditNoteLines(invoice, await notesOf(invoice._id, session), Number(refund.amountPaise));
        } catch (err) {
          if (err !== 'AMOUNT_NOT_COVERED') throw err;
          throw conflictNote('CREDIT_TOO_LARGE', 'This is more than what is left of the invoice after earlier credit notes.');
        }
        const at = clock();
        const financialYear = invoiceRules.financialYear(at);
        // the invoice's own prefix, so that switching invoices off or renaming the series later changes nothing here
        const prefix = invoice.invoiceNumber.split('/')[0];
        const counter = await db
          .collection(COUNTERS)
          .findOneAndUpdate(
            { _id: `creditNote:${prefix}:${financialYear}` },
            { $inc: { seq: 1 } },
            { upsert: true, returnDocument: 'after', session },
          );
        const sequence = Number(counter.seq);
        const doc = {
          _id: new ObjectId(),
          creditNoteNumber: invoiceRules.creditNoteNumberOf(prefix, financialYear, sequence),
          financialYear,
          sequence,
          kind: invoice.kind,
          invoiceId: invoice._id,
          invoiceNumber: invoice.invoiceNumber,
          invoiceIssuedAt: invoice.issuedAt,
          refundId: _id,
          orderId: invoice.orderId,
          orderNumber: invoice.orderNumber,
          customerUserId: invoice.customerUserId,
          supplier: invoice.supplier,
          recipient: invoice.recipient,
          lines,
          totals: invoiceRules.creditNoteTotals(lines),
          issuedAt: at,
        };
        await creditNotes.insertOne(doc, { session });
        // two notes against one invoice at the same moment must collide, or both would pass the check of what is left
        await invoices.updateOne({ _id: invoice._id }, { $inc: { creditNoteCount: 1 } }, { session });
        await appendAuditEvent(
          db,
          {
            actorUserId: String(actor.id),
            actorRole: actor.role,
            actorName: actor.fullName,
            action: 'CREDIT_NOTE_ISSUED',
            module: 'invoices',
            targetType: 'creditNote',
            targetId: String(doc._id),
            before: null,
            after: { creditNoteNumber: doc.creditNoteNumber, invoiceNumber: invoice.invoiceNumber, totalPaise: doc.totals.totalPaise },
            ip,
            requestId: requestId ?? `credit-note-${iso(at)}`,
            reason: refund.reason ?? null,
          },
          { session, clock },
        );
        return doc;
      });
    let doc;
    try {
      doc = await write();
    } catch (err) {
      if (err?.code !== 11000) throw err;
      doc = await creditNotes.findOne({ refundId: _id });
      if (!doc) throw err;
    }
    return { status: 201, data: toCreditNoteResource(doc) };
  }

  const creditFileOf = async (doc, language) => {
    const lang = language === 'hi' ? 'hi' : 'en';
    return {
      buffer: await renderInvoicePdf(doc, lang),
      name: `${doc.creditNoteNumber.replaceAll('/', '-')}${lang === 'hi' ? '-hi' : ''}.pdf`,
    };
  };

  return Object.freeze({
    ensureForOrder,
    issueForCash,
    issueCreditNote,
    creditStateOf,

    async creditNoteOwnerOf(id) {
      const _id = oidOf(id);
      const doc = _id ? await creditNotes.findOne({ _id }, { projection: { customerUserId: 1 } }) : null;
      return doc ? { ownerId: String(doc.customerUserId) } : null;
    },

    async downloadCreditNote({ user, id, language }) {
      const _id = oidOf(id);
      const doc = _id ? await creditNotes.findOne({ _id, customerUserId: user._id }) : null;
      if (!doc) throw notFound();
      return creditFileOf(doc, language);
    },

    async downloadCreditNoteForStaff({ id, language, hidden = [] }) {
      const _id = oidOf(id);
      const doc = _id ? await creditNotes.findOne({ _id }) : null;
      if (!doc) throw notFound();
      return creditFileOf(hidden.length ? maskRecipient(doc, hidden) : doc, language);
    },

    async ownerOf(id) {
      const _id = oidOf(id);
      const doc = _id ? await invoices.findOne({ _id }, { projection: { customerUserId: 1 } }) : null;
      return doc ? { ownerId: String(doc.customerUserId) } : null;
    },

    async get({ user, id, language }) {
      const doc = await owned(user, id);
      return { status: 200, data: toInvoiceResource(doc, language === 'hi' ? 'hi' : 'en', await notesOf(doc._id)) };
    },

    async download({ user, id, language }) {
      return fileOf(await owned(user, id), language);
    },

    /** The same file for staff at the farm counter, found by order. */
    async downloadForOrder({ orderId, language, scope = null, hidden = [] }) {
      const _id = oidOf(orderId);
      const order = _id ? await orders.findOne({ $and: [{ _id }, marketingQuery(scope)] }, { projection: { _id: 1 } }) : null;
      const doc = order ? await ensureForOrder(order._id) : null;
      if (!doc) throw notFound();
      return fileOf(hidden.length ? maskRecipient(doc, hidden) : doc, language);
    },

    /** The worker's catch-up: paid orders still without an invoice, oldest first. */
    async issueMissing({ limit = 50 } = {}) {
      if (!(await profile())?.enabled) return { issued: 0 };
      const due = await orders
        .find(
          { invoiceId: { $exists: false }, paymentStatus: { $in: PAID_FOR_INVOICE }, status: { $nin: NOT_BILLED } },
          { projection: { _id: 1 } },
        )
        .sort({ createdAt: 1 })
        .limit(limit)
        .toArray();
      let issued = 0;
      for (const order of due) if (await ensureForOrder(order._id)) issued += 1;
      return { issued };
    },
  });
}
