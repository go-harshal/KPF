// Cash, bank, expense, supplier and Razorpay clearing statements (PRD 14.1, 14.2; D-0290, D-0345). Super Admin only (the policy decides). A transaction
// statement, not double-entry bookkeeping. balance = debits less credits:
//   cash, bank   debit = money in, credit = money out; the balance is the money held
//   expense      debit = money spent, credit = money got back; the balance is what has been spent
//   supplier     credit = we owe them more, debit = we paid them; a negative balance is what is still owed
//   gateway      debit = a customer paid online, credit = refunded, kept as fee, or paid to the bank; the balance is what Razorpay holds
import { ObjectId } from 'mongodb';
import { ApiError } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { BOOK_ACCOUNTS, BOOK_ENTRIES, CASH_NAME_KEY, GATEWAY_NAME_KEY } from '../db/books.js';
import { executeIdempotent, parseIdempotencyKey, requestHash } from '../db/idempotency.js';
import { LEDGER_ENTRIES, SIDES } from '../db/ledgers.js';
import { PAYMENTS } from '../db/payments.js';
import { indiaDay } from './ledger-service.js';
import { decodeCursor, encodeCursor } from './onboarding-service.js';
import { parseLimit } from './session-service.js';

export const MAX_BOOK_ACCOUNTS = 200;
const MAX_AMOUNT_PAISE = 10_000_000_000; // 10 crore rupees: larger is a typing slip
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const validation = (path, message) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', {
    meta: { errors: [{ path, message }] },
  });
const conflict = (code, detail) => new ApiError(409, code, 'Not allowed', detail);
const oidOf = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);
const iso = (d) => new Date(d).toISOString();
const SUM_SIGNED = { $sum: { $cond: [{ $eq: ['$side', 'DEBIT'] }, '$amountPaise', { $multiply: ['$amountPaise', -1] }] } };

export function createBookService({ client, db, clock = () => new Date() }) {
  const accounts = db.collection(BOOK_ACCOUNTS);
  const entries = db.collection(BOOK_ENTRIES);

  const gatewayEntries = [
    {
      $unionWith: {
        coll: LEDGER_ENTRIES,
        pipeline: [
          { $match: { entryType: { $in: ['PAYMENT_ONLINE', 'REFUND'] } } },
          {
            $set: {
              side: { $cond: [{ $eq: ['$entryType', 'PAYMENT_ONLINE'] }, 'DEBIT', 'CREDIT'] },
              entryType: { $cond: [{ $eq: ['$entryType', 'PAYMENT_ONLINE'] }, 'ONLINE_PAYMENT', 'ONLINE_REFUND'] },
              createdBy: null,
            },
          },
        ],
      },
    },
    {
      $unionWith: {
        coll: PAYMENTS,
        // the provider's charge, tax included, as it reported it with the payment
        pipeline: [
          { $match: { providerFeePaise: { $gt: 0 }, capturedAt: { $type: 'date' } } },
          {
            $project: {
              entryType: 'GATEWAY_FEE',
              side: 'CREDIT',
              amountPaise: '$providerFeePaise',
              txnAt: '$capturedAt',
              description: '$providerPaymentId',
              createdBy: null,
            },
          },
        ],
      },
    },
  ];

  // Every entry of one statement. For cash this includes the counter cash already on the customer statements (money in); for
  // Razorpay, the online payments and refunds on the customer statements and the fee kept from each payment.
  function entriesOf(account) {
    const own = [{ $match: { accountId: account._id } }];
    if (account.kind === 'GATEWAY') return [...own, ...gatewayEntries];
    if (account.kind !== 'CASH') return own;
    return [
      ...own,
      {
        $unionWith: {
          coll: LEDGER_ENTRIES,
          // money in, or (for a reversed entry) out again
          pipeline: [
            { $match: { entryType: { $in: ['PAYMENT_CASH', 'CASH_REVERSAL'] } } },
            {
              $set: {
                side: { $cond: [{ $eq: ['$entryType', 'PAYMENT_CASH'] }, 'DEBIT', 'CREDIT'] },
                entryType: { $cond: [{ $eq: ['$entryType', 'PAYMENT_CASH'] }, 'COUNTER_CASH', 'CASH_REVERSAL'] },
                createdBy: null,
              },
            },
          ],
        },
      },
    ];
  }

  const balanceOf = async (account, before = null) => {
    const match = before
      ? [{ $match: { $or: [{ txnAt: { $lt: before.txnAt } }, { txnAt: before.txnAt, _id: { $lt: before._id } }] } }]
      : [];
    const [row] = await entries.aggregate([...entriesOf(account), ...match, { $group: { _id: null, b: SUM_SIGNED } }]).toArray();
    return Number(row?.b ?? 0);
  };

  const toResource = async (a) => ({
    id: String(a._id),
    kind: a.kind,
    name: a.name,
    balancePaise: await balanceOf(a),
    currency: 'INR',
    createdAt: iso(a.createdAt),
  });

  // The two statements there is exactly one of are made when the list is first opened.
  async function ensureFixed() {
    for (const [kind, nameKey, name] of [
      ['CASH', CASH_NAME_KEY, 'Cash'],
      ['GATEWAY', GATEWAY_NAME_KEY, 'Razorpay'],
    ])
      await accounts.updateOne({ kind, nameKey }, { $setOnInsert: { name, createdBy: null, createdAt: clock() } }, { upsert: true });
  }

  const accountById = async (id, session) => {
    const _id = oidOf(id);
    const a = _id ? await accounts.findOne({ _id }, { session }) : null;
    if (!a) throw notFound();
    return a;
  };

  const audit = (session, action, account, after, { actor, ip, requestId, reason }) =>
    appendAuditEvent(
      db,
      {
        actorUserId: String(actor.id),
        actorRole: actor.role,
        actorName: actor.fullName,
        action,
        module: 'ledgers',
        targetType: 'bookAccount',
        targetId: String(account._id),
        before: null,
        after,
        ip: ip ?? null,
        requestId,
        reason: reason ?? null,
      },
      { session, clock },
    );

  const idempotent = (scope, fingerprint, idempotencyKey, work) =>
    executeIdempotent(
      { client, db },
      { scope, key: parseIdempotencyKey(idempotencyKey), requestHash: requestHash({ operationId: scope, body: fingerprint }) },
      work,
      { clock },
    );

  return Object.freeze({
    async list() {
      await ensureFixed();
      const rows = await accounts.find({}).sort({ kind: 1, nameKey: 1 }).limit(MAX_BOOK_ACCOUNTS).toArray();
      return { items: await Promise.all(rows.map(toResource)), nextCursor: null };
    },

    async create({ actor, body, idempotencyKey, ip, requestId }) {
      const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
      if (name.length < 2 || name.length > 80) throw validation('name', 'NAME_LENGTH');
      if (!['BANK', 'EXPENSE', 'SUPPLIER'].includes(body.kind)) throw validation('kind', 'KIND_NOT_VALID');
      const taken = () => conflict('STATEMENT_EXISTS', 'There is already a statement of this kind with this name.');
      try {
        const done = await idempotent(`post_admin_books:${actor.id}`, body, idempotencyKey, async (session) => {
          if ((await accounts.countDocuments({}, { session })) >= MAX_BOOK_ACCOUNTS)
            throw conflict('STATEMENT_LIMIT_REACHED', 'No more statements can be added.');
          const doc = {
            _id: new ObjectId(),
            kind: body.kind,
            name,
            nameKey: name.toLowerCase(),
            createdBy: { id: String(actor.id), fullName: actor.fullName },
            createdAt: clock(),
          };
          await accounts.insertOne(doc, { session });
          await audit(session, 'BOOK_STATEMENT_ADDED', doc, { kind: doc.kind, name }, { actor, ip, requestId });
          return { status: 201, body: { id: String(doc._id) } };
        });
        return { status: done.status, data: await toResource(await accountById(done.body.id)) };
      } catch (err) {
        if (err?.code === 11000) throw taken();
        throw err;
      }
    },

    async addEntry({ actor, id, body, idempotencyKey, ip, requestId }) {
      const opening = body.entryType === 'OPENING_BALANCE';
      if (!opening && body.entryType !== 'ENTRY') throw validation('entryType', 'ENTRY_TYPE_NOT_VALID');
      if (!Number.isInteger(body.amountPaise) || body.amountPaise < (opening ? 0 : 1) || body.amountPaise > MAX_AMOUNT_PAISE)
        throw validation('amountPaise', 'AMOUNT_NOT_VALID');
      if (!SIDES.includes(body.side)) throw validation('side', 'SIDE_NOT_VALID');
      const note = typeof body.note === 'string' ? body.note.trim() : '';
      if (note.length < 3 || note.length > 500) throw validation('note', 'NOTE_LENGTH');
      const day = typeof body.effectiveDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.effectiveDate) ? body.effectiveDate : null;
      const txnAt = day ? new Date(`${day}T00:00:00+05:30`) : null;
      if (!txnAt || Number.isNaN(txnAt.getTime()) || indiaDay(txnAt) !== day) throw validation('effectiveDate', 'DATE_NOT_VALID');
      if (day > indiaDay(clock())) throw validation('effectiveDate', 'DATE_IN_THE_FUTURE');
      const account = await accountById(id);
      const taken = () => conflict('OPENING_BALANCE_EXISTS', 'This statement already has an opening balance.');
      try {
        const done = await idempotent(`post_admin_books_id_entries:${id}`, body, idempotencyKey, async (session) => {
          const _id = new ObjectId();
          await entries.insertOne(
            {
              _id,
              accountId: account._id,
              entryType: body.entryType,
              side: body.side,
              amountPaise: body.amountPaise,
              txnAt,
              description: note,
              createdBy: { id: String(actor.id), fullName: actor.fullName },
              createdAt: clock(),
            },
            { session },
          );
          await audit(
            session,
            'BOOK_ENTRY_ADDED',
            account,
            { entryId: String(_id), entryType: body.entryType, side: body.side, amountPaise: body.amountPaise, effectiveDate: day },
            { actor, ip, requestId, reason: note },
          );
          return { status: 201, body: { id: String(_id) } };
        });
        return { status: done.status, data: await toResource(account) };
      } catch (err) {
        if (err?.code === 11000) throw taken();
        throw err;
      }
    },

    /** Which of these supplier names already have an opening balance, and how many more statements could be added. */
    async supplierState(names) {
      const rows = await accounts.find({ kind: 'SUPPLIER', nameKey: { $in: names.map((n) => n.toLowerCase()) } }).toArray();
      const opened = new Set(
        (
          await entries
            .find({ accountId: { $in: rows.map((r) => r._id) }, entryType: 'OPENING_BALANCE' }, { projection: { accountId: 1 } })
            .toArray()
        ).map((e) => String(e.accountId)),
      );
      return {
        existing: new Set(rows.map((r) => r.nameKey)),
        opened: new Set(rows.filter((r) => opened.has(String(r._id))).map((r) => r.nameKey)),
        room: Math.max(0, MAX_BOOK_ACCOUNTS - (await accounts.countDocuments({}))),
      };
    },

    /** One supplier's opening balance from a file (D-0298): the statement is added when there is none with this name. */
    async importSupplierOpening({ actor, name, amountPaise, side, effectiveDate, note, key, ip, requestId }) {
      const find = () => accounts.findOne({ kind: 'SUPPLIER', nameKey: name.toLowerCase() });
      let account = await find();
      if (!account) {
        try {
          await this.create({ actor, body: { kind: 'SUPPLIER', name }, idempotencyKey: `${key}-name`, ip, requestId });
        } catch (err) {
          // added by somebody else since the file was checked
          if (!(err instanceof ApiError) || err.code !== 'STATEMENT_EXISTS') throw err;
        }
        account = await find();
      }
      await this.addEntry({
        actor,
        id: String(account._id),
        body: { entryType: 'OPENING_BALANCE', side, amountPaise, effectiveDate, note },
        idempotencyKey: key,
        ip,
        requestId,
      });
    },

    // The latest entries, oldest of them first. `nextCursor` asks for the older ones.
    async statement({ id, query }) {
      const account = await accountById(id);
      const limit = parseLimit(query.limit);
      const pipeline = [...entriesOf(account)];
      if (query.cursor !== undefined) {
        const c = decodeCursor(query.cursor);
        pipeline.push({ $match: { $or: [{ txnAt: { $lt: c.t } }, { txnAt: c.t, _id: { $lt: c.i } }] } });
      }
      pipeline.push({ $sort: { txnAt: -1, _id: -1 } }, { $limit: limit + 1 });
      const rows = await entries.aggregate(pipeline).toArray();
      const shown = rows.slice(0, limit);
      const oldest = shown[shown.length - 1];
      const openingBalancePaise = oldest ? await balanceOf(account, oldest) : 0;
      const chronological = [...shown].reverse();
      const total = (side) => chronological.filter((e) => e.side === side).reduce((n, e) => n + Number(e.amountPaise), 0);
      const debit = total('DEBIT');
      const credit = total('CREDIT');
      return {
        status: 200,
        data: {
          account: await toResource(account),
          entries: chronological.map((e) => ({
            id: String(e._id),
            entryType: e.entryType,
            side: e.side,
            amountPaise: Number(e.amountPaise),
            currency: 'INR',
            ...(e.description ? { description: e.description } : {}),
            postedAt: iso(e.txnAt),
            ...(e.createdBy ? { createdBy: { id: e.createdBy.id, displayName: e.createdBy.fullName } } : {}),
          })),
          openingBalancePaise,
          debitTotalPaise: debit,
          creditTotalPaise: credit,
          closingBalancePaise: openingBalancePaise + debit - credit,
          ...(chronological.length
            ? { from: indiaDay(chronological[0].txnAt), to: indiaDay(chronological[chronological.length - 1].txnAt) }
            : {}),
          ...(rows.length > limit ? { nextCursor: encodeCursor({ createdAt: oldest.txnAt, _id: oldest._id }) } : {}),
        },
      };
    },

    /** Every entry of one statement, oldest first, for the Excel file. */
    async exportRows(id, max) {
      const account = await accountById(id);
      const rows = await entries.aggregate([...entriesOf(account), { $sort: { txnAt: 1, _id: 1 } }, { $limit: max + 1 }]).toArray();
      return { account: await toResource(account), rows };
    },
  });
}
