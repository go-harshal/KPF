// Customer transaction statements (PRD 14; D-0285): one account per delivery address. Entries are only added. Only Super Admin adds an
// opening balance (once per account) or a correction. A balance is what the customer owes: debits less credits.
import { ObjectId } from 'mongodb';
import { ApiError } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { CUSTOMER_ADDRESSES, CUSTOMER_PROFILES } from '../db/customers.js';
import { executeIdempotent, parseIdempotencyKey, requestHash } from '../db/idempotency.js';
import { LEDGER_ACCOUNTS, LEDGER_ENTRIES, SIDES } from '../db/ledgers.js';
import { ledgerAccountOf } from './ledger-posting.js';
import { decodeCursor, encodeCursor } from './onboarding-service.js';
import { parseLimit } from './session-service.js';

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const validation = (path, message) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', {
    meta: { errors: [{ path, message }] },
  });
const conflict = (code, detail) => new ApiError(409, code, 'Not allowed', detail);
const oidOf = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);
const iso = (d) => new Date(d).toISOString();
const IST_OFFSET_MS = 330 * 60_000;
/** The day in India of a moment, as YYYY-MM-DD. */
export const indiaDay = (at) => new Date(new Date(at).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
const MAX_AMOUNT_PAISE = 10_000_000_000; // 10 crore rupees: larger is a typing slip

const signed = (e) => (e.side === 'DEBIT' ? Number(e.amountPaise) : -Number(e.amountPaise));
const SUM_SIGNED = { $sum: { $cond: [{ $eq: ['$side', 'DEBIT'] }, '$amountPaise', { $multiply: ['$amountPaise', -1] }] } };

export function createLedgerService({ client, db, clock = () => new Date(), consolidated = async () => false }) {
  const accounts = db.collection(LEDGER_ACCOUNTS);
  const entries = db.collection(LEDGER_ENTRIES);
  const addresses = db.collection(CUSTOMER_ADDRESSES);
  const profiles = db.collection(CUSTOMER_PROFILES);

  async function balancesOf(ids) {
    if (!ids.length) return new Map();
    const rows = await entries
      .aggregate([{ $match: { accountId: { $in: ids } } }, { $group: { _id: '$accountId', b: SUM_SIGNED } }])
      .toArray();
    return new Map(rows.map((r) => [String(r._id), Number(r.b)]));
  }

  async function toResources(rows, { staff }) {
    if (!rows.length) return [];
    const balances = await balancesOf(rows.map((a) => a._id));
    const addr = new Map((await addresses.find({ _id: { $in: rows.map((a) => a.addressId) } }).toArray()).map((a) => [String(a._id), a]));
    const names = staff
      ? new Map(
          (
            await profiles
              .find({ userId: { $in: rows.map((a) => a.customerUserId) } }, { projection: { userId: 1, fullName: 1 } })
              .toArray()
          ).map((p) => [String(p.userId), p.fullName]),
        )
      : new Map();
    return rows.map((a) => {
      const address = addr.get(String(a.addressId));
      const name = names.get(String(a.customerUserId));
      return {
        id: String(a._id),
        accountType: 'CUSTOMER_ADDRESS',
        customerId: String(a.customerUserId),
        addressId: String(a.addressId),
        ...(a.pinCode ? { pinCode: a.pinCode } : {}),
        ...(address?.label ? { addressLabel: address.label } : {}),
        ...(name ? { customerName: name } : {}),
        balancePaise: balances.get(String(a._id)) ?? 0,
        currency: 'INR',
        status: address?.isActive === true ? 'ACTIVE' : 'INACTIVE',
        createdAt: iso(a.createdAt),
      };
    });
  }

  // Every delivery address has a statement, also before anything has happened on it.
  async function ensureAccounts(customerUserId) {
    const at = clock();
    for (const a of await addresses.find({ customerUserId, isActive: true }).limit(100).toArray())
      await ledgerAccountOf(db, { customerUserId, addressId: a._id, pinCodeId: a.pinCodeId ?? null, pinCode: a.pinCode ?? null, at });
  }

  async function page(filter, query) {
    const limit = parseLimit(query.limit);
    const f = { ...filter };
    if (query.cursor !== undefined) {
      const c = decodeCursor(query.cursor);
      f.$or = [{ createdAt: { $lt: c.t } }, { createdAt: c.t, _id: { $lt: c.i } }];
    }
    const rows = await accounts
      .find(f)
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .toArray();
    const shown = rows.slice(0, limit);
    return { rows: shown, nextCursor: rows.length > limit ? encodeCursor(shown[shown.length - 1]) : null };
  }

  /** The customers a Marketing member may see: their own, in their assigned PIN codes. null means no restriction. */
  async function scopedCustomers(scope) {
    if (scope === null || scope === undefined) return null;
    const fs = (Array.isArray(scope) ? scope : [[scope]]).flatMap((g) => (Array.isArray(g) ? g : [g]));
    for (const f of fs) if (f?.kind !== 'marketingScope') throw new TypeError('unexpected ledger scope filter');
    if (fs.length === 0) return null;
    const owner = oidOf(String(fs[0].onboardedBy));
    const pins = (fs[0].pins ?? []).map((p) => oidOf(String(p))).filter(Boolean);
    if (!owner || pins.length === 0) return [];
    const rows = await profiles
      .find({ createdByMarketingUserId: owner, primaryPinCodeId: { $in: pins } }, { projection: { userId: 1 } })
      .toArray();
    return rows.map((r) => r.userId);
  }

  // The latest entries of the given accounts, oldest of them first. `nextCursor` asks for the older ones.
  async function period(accountIds, query, { staff }) {
    const limit = parseLimit(query.limit);
    const f = { accountId: { $in: accountIds } };
    if (query.cursor !== undefined) {
      const c = decodeCursor(query.cursor);
      f.$or = [{ txnAt: { $lt: c.t } }, { txnAt: c.t, _id: { $lt: c.i } }];
    }
    const rows = await entries
      .find(f)
      .sort({ txnAt: -1, _id: -1 })
      .limit(limit + 1)
      .toArray();
    const shown = rows.slice(0, limit);
    const oldest = shown[shown.length - 1];
    let opening = 0;
    if (oldest) {
      const before = await entries
        .aggregate([
          {
            $match: {
              accountId: { $in: accountIds },
              $or: [{ txnAt: { $lt: oldest.txnAt } }, { txnAt: oldest.txnAt, _id: { $lt: oldest._id } }],
            },
          },
          { $group: { _id: null, b: SUM_SIGNED } },
        ])
        .toArray();
      opening = Number(before[0]?.b ?? 0);
    }
    const chronological = [...shown].reverse();
    const total = (side) => chronological.filter((e) => e.side === side).reduce((n, e) => n + Number(e.amountPaise), 0);
    return {
      entries: chronological.map((e) => ({
        id: String(e._id),
        ledgerAccountId: String(e.accountId),
        entryType: e.entryType,
        side: e.side,
        amountPaise: Number(e.amountPaise),
        currency: 'INR',
        ...(e.referenceType ? { referenceType: e.referenceType } : {}),
        ...(e.referenceId ? { referenceId: e.referenceId } : {}),
        ...(e.description ? { description: e.description } : {}),
        postedAt: iso(e.txnAt),
        // Who entered it is shown to staff only.
        ...(staff && e.createdBy ? { createdBy: { id: e.createdBy.id, displayName: e.createdBy.fullName } } : {}),
      })),
      openingBalancePaise: opening,
      debitTotalPaise: total('DEBIT'),
      creditTotalPaise: total('CREDIT'),
      closingBalancePaise: opening + chronological.reduce((n, e) => n + signed(e), 0),
      ...(chronological.length
        ? { from: indiaDay(chronological[0].txnAt), to: indiaDay(chronological[chronological.length - 1].txnAt) }
        : {}),
      ...(rows.length > limit ? { nextCursor: encodeCursor({ createdAt: oldest.txnAt, _id: oldest._id }) } : {}),
    };
  }

  async function statement(account, query, { staff }) {
    const [resource] = await toResources([account], { staff });
    return { account: resource, ...(await period([account._id], query, { staff })) };
  }

  // All of one customer's addresses together (PRD 14.3), only while the Super Admin has switched the view on. It reads the same
  // entries as the separate statements; nothing is merged or copied.
  async function combined(customerUserId, query, { staff }) {
    if (!(await consolidated())) throw notFound();
    await ensureAccounts(customerUserId);
    const rows = await accounts.find({ customerUserId }).sort({ createdAt: 1, _id: 1 }).limit(200).toArray();
    return {
      status: 200,
      data: {
        accounts: await toResources(rows, { staff }),
        ...(await period(
          rows.map((a) => a._id),
          query,
          { staff },
        )),
      },
    };
  }

  const accountById = async (id, session) => {
    const _id = oidOf(id);
    const a = _id ? await accounts.findOne({ _id }, { session }) : null;
    if (!a) throw notFound();
    return a;
  };

  function amountAndReason(body, { min }) {
    if (!Number.isInteger(body.amountPaise) || body.amountPaise < min || body.amountPaise > MAX_AMOUNT_PAISE)
      throw validation('amountPaise', 'AMOUNT_NOT_VALID');
    if (!SIDES.includes(body.side)) throw validation('side', 'SIDE_NOT_VALID');
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if (reason.length < 5 || reason.length > 500) throw validation('reason', 'REASON_LENGTH');
    return reason;
  }

  async function addEntry(session, account, fields, { actor, ip, requestId, action, reason }) {
    const at = clock();
    const _id = new ObjectId();
    const doc = {
      _id,
      accountId: account._id,
      customerUserId: account.customerUserId,
      referenceType: null,
      referenceId: null,
      description: reason,
      createdBy: { id: String(actor.id), fullName: actor.fullName },
      createdAt: at,
      sourceType: 'ADJUSTMENT',
      sourceId: String(_id),
      txnAt: at,
      ...fields,
    };
    await entries.insertOne(doc, { session });
    await appendAuditEvent(
      db,
      {
        actorUserId: String(actor.id),
        actorRole: actor.role,
        actorName: actor.fullName,
        action,
        module: 'ledgers',
        targetType: 'ledgerAccount',
        targetId: String(account._id),
        before: null,
        after: { entryId: String(_id), side: doc.side, amountPaise: doc.amountPaise },
        ip: ip ?? null,
        requestId,
        reason,
      },
      { session, clock },
    );
    return doc;
  }

  // Staff opening a customer's money records is recorded (PRD 19.4: sensitive data access is audited). The customer's own reads are not.
  const viewed = (targetType, targetId, { actor, ip, requestId }) =>
    appendAuditEvent(
      db,
      {
        actorUserId: String(actor.id),
        actorRole: actor.role,
        actorName: actor.fullName,
        action: 'LEDGER_VIEWED',
        module: 'ledgers',
        targetType,
        targetId: String(targetId),
        ip: ip ?? null,
        requestId,
      },
      { clock },
    );

  async function idempotent(operationId, scopeId, idempotencyKey, fingerprint, work) {
    const key = parseIdempotencyKey(idempotencyKey);
    return executeIdempotent(
      { client, db },
      { scope: `${operationId}:${scopeId}`, key, requestHash: requestHash({ operationId, id: scopeId, body: fingerprint }) },
      work,
      { clock },
    );
  }

  return Object.freeze({
    async ownerOf(id) {
      const _id = oidOf(id);
      const a = _id ? await accounts.findOne({ _id }, { projection: { customerUserId: 1 } }) : null;
      return a ? { ownerId: String(a.customerUserId) } : null;
    },

    // What the engine needs to judge a Marketing caller.
    async scopeRecordOf(id) {
      const _id = oidOf(id);
      const a = _id ? await accounts.findOne({ _id }) : null;
      if (!a) return null;
      const p = await profiles.findOne({ userId: a.customerUserId }, { projection: { createdByMarketingUserId: 1, primaryPinCodeId: 1 } });
      return {
        scopeRecord: {
          onboardedBy: p?.createdByMarketingUserId ? String(p.createdByMarketingUserId) : '',
          pins: p?.primaryPinCodeId ? [String(p.primaryPinCodeId)] : [],
        },
        resource: { id: String(a._id) },
      };
    },

    async listMine({ user, query }) {
      await ensureAccounts(user._id);
      const filter = { customerUserId: user._id };
      if (query.addressId !== undefined) {
        const id = oidOf(query.addressId);
        if (!id) throw validation('addressId', 'ID_NOT_VALID');
        filter.addressId = id;
      }
      const { rows, nextCursor } = await page(filter, query);
      return { items: await toResources(rows, { staff: false }), nextCursor };
    },

    async statementMine({ user, id, query }) {
      const account = await accountById(id);
      if (String(account.customerUserId) !== String(user._id)) throw notFound();
      return { status: 200, data: await statement(account, query, { staff: false }) };
    },

    async combinedMine({ user, query }) {
      return combined(user._id, query, { staff: false });
    },

    // What the engine needs to judge a Marketing caller who asks for a customer by the customer's id.
    async customerScopeRecord(id) {
      const _id = oidOf(id);
      const p = _id ? await profiles.findOne({ userId: _id }, { projection: { createdByMarketingUserId: 1, primaryPinCodeId: 1 } }) : null;
      if (!p) return null;
      return {
        scopeRecord: {
          onboardedBy: p.createdByMarketingUserId ? String(p.createdByMarketingUserId) : '',
          pins: p.primaryPinCodeId ? [String(p.primaryPinCodeId)] : [],
        },
        resource: { id: String(_id) },
      };
    },

    async combinedOf({ id, query, actor, ip, requestId }) {
      const out = await combined(oidOf(id), query, { staff: true });
      await viewed('customer', id, { actor, ip, requestId });
      return out;
    },

    async list({ query, scope = null }) {
      const allowed = await scopedCustomers(scope);
      const filter = {};
      if (query.customerId !== undefined) {
        const id = oidOf(query.customerId);
        if (!id) throw validation('customerId', 'ID_NOT_VALID');
        if (allowed && !allowed.some((c) => String(c) === String(id))) return { items: [], nextCursor: null };
        if (await profiles.findOne({ userId: id }, { projection: { _id: 1 } })) await ensureAccounts(id);
        filter.customerUserId = id;
      } else if (allowed) filter.customerUserId = { $in: allowed };
      if (query.pinCodeId !== undefined) {
        const id = oidOf(query.pinCodeId);
        if (!id) throw validation('pinCodeId', 'ID_NOT_VALID');
        filter.pinCodeId = id;
      }
      const { rows, nextCursor } = await page(filter, query);
      return { items: await toResources(rows, { staff: true }), nextCursor };
    },

    async statementOf({ id, query, actor, ip, requestId }) {
      const account = await accountById(id);
      const data = await statement(account, query, { staff: true });
      await viewed('ledgerAccount', account._id, { actor, ip, requestId });
      return { status: 200, data };
    },

    async openingBalance({ actor, id, body, idempotencyKey, ip, requestId }) {
      if (body.accountId !== id) throw validation('accountId', 'DIFFERS_FROM_THE_ADDRESSED_ACCOUNT');
      const reason = amountAndReason(body, { min: 0 });
      const day = typeof body.effectiveDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.effectiveDate) ? body.effectiveDate : null;
      const at = day ? new Date(`${day}T00:00:00+05:30`) : null;
      if (!at || Number.isNaN(at.getTime()) || indiaDay(at) !== day) throw validation('effectiveDate', 'DATE_NOT_VALID');
      if (day > indiaDay(clock())) throw validation('effectiveDate', 'DATE_IN_THE_FUTURE');
      const account = await accountById(id);
      const taken = () => conflict('OPENING_BALANCE_EXISTS', 'This account already has an opening balance. Add a correction instead.');
      try {
        const done = await idempotent('post_admin_ledgers_id_opening_balance', id, idempotencyKey, body, async (session) => {
          if (await entries.findOne({ sourceType: 'OPENING', sourceId: id }, { session })) throw taken();
          await addEntry(
            session,
            account,
            {
              entryType: 'OPENING_BALANCE',
              side: body.side,
              amountPaise: body.amountPaise,
              sourceType: 'OPENING',
              sourceId: id,
              txnAt: at,
            },
            { actor, ip, requestId, action: 'LEDGER_OPENING_BALANCE_ADDED', reason },
          );
          return { status: 200, body: { id } };
        });
        const [data] = await toResources([account], { staff: true });
        return { status: done.status, data };
      } catch (err) {
        if (err?.code === 11000) throw taken();
        throw err;
      }
    },

    async adjust({ actor, body, idempotencyKey, ip, requestId }) {
      const reason = amountAndReason(body, { min: 1 });
      if (body.evidenceAssetIds?.length) throw validation('evidenceAssetIds', 'NOT_SUPPORTED_YET');
      const account = await accountById(body.accountId);
      const done = await idempotent('post_admin_ledger_adjustments', String(actor.id), idempotencyKey, body, async (session) => {
        const doc = await addEntry(
          session,
          account,
          { entryType: 'ADJUSTMENT', side: body.side, amountPaise: body.amountPaise },
          { actor, ip, requestId, action: 'LEDGER_ADJUSTMENT_ADDED', reason },
        );
        return { status: 200, body: { id: String(doc._id), at: iso(doc.createdAt) } };
      });
      return { status: done.status, data: { id: done.body.id, status: 'POSTED', processedAt: done.body.at } };
    },

    /** Every entry of one account, oldest first, for the Excel file. */
    async exportRows(id, max) {
      const account = await accountById(id);
      const rows = await entries
        .find({ accountId: account._id })
        .sort({ txnAt: 1, _id: 1 })
        .limit(max + 1)
        .toArray();
      const [resource] = await toResources([account], { staff: true });
      return { account: resource, rows };
    },
  });
}
