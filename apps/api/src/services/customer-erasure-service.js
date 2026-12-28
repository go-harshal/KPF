// POST /admin/customers/{id}/delete (PRD 7.6; D-0266, D-0355): permanent deletion of a customer account.
//
// ONLY an account that is DEACTIVATED or REJECTED, and never one under a legal hold. With nothing that may have to be kept by law
// (no order, ticket, grievance, payment or coupon use) the account is deleted as described below. With such records it is refused,
// unless the Super Admin asks to CLOSE it and keep them (`keepRecords`): then the sign-in, contact details, devices and preferences
// are erased, and the records stay under the name and billing address they were made with. That is refused while anything is still
// open: an order, ticket, complaint, refund, cash entry or a balance on a statement.
//
// What goes: name, e-mail, mobile numbers, password, profile, addresses, cart, price quotes, favourites, devices, notices, unused
// coupons, sessions, links, queued mail, the text of privacy requests and the bytes of the customer's own files.
// What stays: the user row as an archival identity (status DELETED), consent records (no identifying data; evidence that consent was
// given), privacy requests (without their free text) and the audit log, which nobody can edit.
import { ObjectId } from 'mongodb';
import { ApiError } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { CUSTOMER_ADDRESSES, CUSTOMER_PROFILES } from '../db/customers.js';
import { OPEN_TICKET_STATUSES } from '../db/tickets.js';
import { runInTransaction } from '../db/transaction.js';

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const conflict = (code, detail, meta) => new ApiError(409, code, 'Not allowed', detail, meta ? { meta } : undefined);

/** Records that stop a deletion: collection, and the word the refusal names it by. */
export const BLOCKING_RECORDS = Object.freeze([
  ['orders', 'ORDERS'],
  ['tickets', 'TICKETS'],
  ['grievances', 'GRIEVANCES'],
  ['payments', 'PAYMENTS'],
  ['couponRedemptions', 'COUPON_USE'],
  ['ledgerEntries', 'LEDGER'],
]);
// Removed outright. Those keyed by customerUserId, then those keyed by userId.
const BY_CUSTOMER = [
  CUSTOMER_ADDRESSES,
  'carts',
  'orderQuotes',
  'favourites',
  'devices',
  'notifications',
  'couponAssignments',
  'ledgerAccounts',
];
const BY_USER = [CUSTOMER_PROFILES, 'authSessions', 'activationClaims', 'emailVerificationTokens', 'passwordResetTokens'];
// What a closed account loses; its profile, addresses and statements belong to the records that stay.
const KEPT_ON_CLOSE = new Set([CUSTOMER_PROFILES, CUSTOMER_ADDRESSES, 'ledgerAccounts']);
const FINISHED_ORDERS = ['COLLECTED', 'COMPLETED', 'REJECTED', 'CANCELLED'];

/** What still has to be settled before an account with records can be closed. */
async function openItems(db, userId, session) {
  const any = async (name, filter) => (await db.collection(name).countDocuments(filter, { session, limit: 1 })) > 0;
  const open = [];
  if (await any('orders', { customerUserId: userId, status: { $nin: FINISHED_ORDERS } })) open.push('OPEN_ORDERS');
  if (await any('tickets', { customerUserId: userId, status: { $in: [...OPEN_TICKET_STATUSES] } })) open.push('OPEN_TICKETS');
  if (await any('grievances', { customerUserId: userId, status: { $ne: 'RESOLVED' } })) open.push('OPEN_COMPLAINTS');
  if (
    (await any('payments', {
      customerUserId: userId,
      $or: [{ status: { $in: ['AUTHORIZED', 'REFUND_PENDING', 'DISPUTED'] } }, { refundRequired: true }],
    })) ||
    (await any('cashCollectionRequests', {
      customerId: userId,
      status: { $in: ['PENDING_CUSTOMER_CONFIRMATION', 'PENDING_APPROVAL', 'DISPUTED'] },
    }))
  )
    open.push('MONEY_PENDING');
  const owing = await db
    .collection('ledgerEntries')
    .aggregate(
      [
        { $match: { customerUserId: userId } },
        {
          $group: {
            _id: '$accountId',
            balance: { $sum: { $cond: [{ $eq: ['$side', 'DEBIT'] }, '$amountPaise', { $multiply: ['$amountPaise', -1] }] } },
          },
        },
        { $match: { balance: { $ne: 0 } } },
        { $limit: 1 },
      ],
      { session },
    )
    .toArray();
  if (owing.length) open.push('BALANCE_NOT_ZERO');
  return open;
}

export function createCustomerErasureService({ client, db, storage, clock = () => new Date(), log = () => {} }) {
  const users = db.collection('users');
  const assets = db.collection('fileAssets');

  return Object.freeze({
    async erase({ id, body, actor, ip, requestId }) {
      if (typeof id !== 'string' || !ObjectId.isValid(id) || String(new ObjectId(id)) !== id) throw notFound();
      const userId = new ObjectId(id);
      const { files, deletedAt, kept } = await runInTransaction(client, async (session) => {
        const user = await users.findOne({ _id: userId, principalType: 'CUSTOMER', accountStatus: { $ne: 'DELETED' } }, { session });
        const profile = await db.collection(CUSTOMER_PROFILES).findOne({ userId }, { session });
        // A draft that was never submitted is not a customer account yet; the draft clean-up job removes it.
        if (!user || !profile || user.accountStatus === 'DRAFT') throw notFound();
        if (!['DEACTIVATED', 'REJECTED'].includes(user.accountStatus))
          throw conflict('STATUS_NOT_ALLOWED', 'Deactivate the account first.');
        const held = [];
        for (const [name, word] of BLOCKING_RECORDS)
          if ((await db.collection(name).countDocuments({ customerUserId: userId }, { session, limit: 1 })) > 0) held.push(word);
        const keep = held.length > 0 && body.keepRecords === true;
        if (held.length > 0 && !keep)
          throw conflict('CUSTOMER_HAS_RECORDS', 'This customer has records that may have to be kept.', {
            errors: held.map((word) => ({ path: 'records', message: word })),
          });
        if (
          (await db
            .collection('privacyRequests')
            .countDocuments({ customerUserId: userId, legalHoldApplied: true }, { session, limit: 1 })) > 0
        )
          throw conflict('LEGAL_HOLD', 'A legal hold applies to this customer.');
        const open = keep ? await openItems(db, userId, session) : [];
        if (open.length > 0)
          throw conflict('CUSTOMER_HAS_OPEN_ITEMS', 'Settle what is still open before closing this account.', {
            errors: open.map((word) => ({ path: 'records', message: word })),
          });

        const at = clock();
        const gone = await users.updateOne(
          { _id: userId, accountStatus: user.accountStatus },
          {
            $set: {
              accountStatus: 'DELETED',
              // a closed account keeps the name its orders and invoices were made under
              ...(keep ? {} : { fullName: 'Deleted customer' }),
              passwordHash: null,
              deactivationReason: null,
              deletedAt: at,
              updatedAt: at,
            },
            $unset: { email: '', emailKey: '', mobile: '', mobileKey: '', language: '', pendingRegistration: '' },
            $inc: { authVersion: 1 },
          },
          { session },
        );
        if (gone.modifiedCount !== 1) throw conflict('STATUS_NOT_ALLOWED', 'The account changed state during this change.');

        // The customer's own files, and the profile picture a staff member may have added for them. A closed account keeps what it
        // attached to tickets and complaints, which stay.
        const own = [{ ownerId: userId, ...(keep ? { purpose: 'PROFILE_IMAGE' } : {}) }];
        // Only a profile photograph is followed this way: a stored id pointing at any other file must not remove it (D-0294).
        if (ObjectId.isValid(profile.profilePhotoAssetId ?? ''))
          own.push({ _id: new ObjectId(profile.profilePhotoAssetId), purpose: 'PROFILE_IMAGE' });
        const found = await assets.find({ $or: own }, { session }).toArray();
        // Records written before D-0303 could name another customer's picture: only the customer's own or a staff upload goes.
        const owners = found.map((r) => r.ownerId).filter((o) => String(o) !== String(userId));
        const staff = owners.length
          ? await users.find({ _id: { $in: owners }, principalType: 'MANAGEMENT' }, { session, projection: { _id: 1 } }).toArray()
          : [];
        const allowed = new Set([String(userId), ...staff.map((u) => String(u._id))]);
        const rows = found.filter((r) => allowed.has(String(r.ownerId)));
        if (rows.length > 0)
          await assets.updateMany(
            { _id: { $in: rows.map((r) => r._id) } },
            { $set: { status: 'REJECTED', rejectReason: 'OWNER_DELETED', rejectedAt: at, displayName: 'deleted', updatedAt: at } },
            { session },
          );

        const gonePart = (name) => !keep || !KEPT_ON_CLOSE.has(name);
        for (const name of BY_CUSTOMER.filter(gonePart)) await db.collection(name).deleteMany({ customerUserId: userId }, { session });
        for (const name of BY_USER.filter(gonePart)) await db.collection(name).deleteMany({ userId }, { session });
        if (keep) {
          await db.collection(CUSTOMER_PROFILES).updateOne(
            { userId },
            {
              $set: { closedAt: at, alternateMobile: null, additionalInfo: null, profilePhotoAssetId: null, updatedAt: at },
              $inc: { version: 1 },
            },
            { session },
          );
          await db
            .collection(CUSTOMER_ADDRESSES)
            .updateMany({ customerUserId: userId }, { $set: { contactMobile: null, isActive: false, updatedAt: at } }, { session });
        }
        await db.collection('onboardingHandoffs').deleteMany({ draftUserId: userId }, { session });
        await db.collection('pushOutbox').deleteMany({ userId }, { session });
        if (user.email) await db.collection('emailOutbox').deleteMany({ to: user.email }, { session });
        await db.collection('privacyRequests').updateMany({ customerUserId: userId }, { $set: { details: null } }, { session });

        // No name, address or number: the event must not keep what was just erased.
        await appendAuditEvent(
          db,
          {
            actorUserId: String(actor.id),
            actorRole: actor.role,
            actorName: actor.fullName,
            action: keep ? 'customer.close' : 'customer.delete',
            module: 'customers',
            targetType: 'customer',
            targetId: id,
            before: { accountStatus: user.accountStatus },
            after: { accountStatus: 'DELETED', filesRemoved: rows.length, ...(keep ? { recordsKept: held } : {}) },
            ip: ip ?? null,
            requestId,
            reason: body.reason,
          },
          { session, clock },
        );
        return { files: rows, deletedAt: at, kept: keep };
      });
      await removeBytes(files, log);
      return { status: 200, data: { id, deletedAt: deletedAt.toISOString(), ...(kept ? { recordsKept: true } : {}) } };
    },
  });

  // Outside the transaction: storage cannot be rolled back. A file that cannot be removed now keeps its key, and the upload
  // clean-up job tries again.
  async function removeBytes(rows, write) {
    for (const row of rows) {
      try {
        if (row.quarantineKey) await storage.remove('quarantine', row.quarantineKey);
        if (row.storageKey) await storage.remove('assets', row.storageKey);
        await assets.updateOne({ _id: row._id }, { $set: { quarantineKey: null, storageKey: null } });
      } catch (err) {
        write('error', { message: 'erased file not removed yet', assetId: String(row._id), error: err.message });
      }
    }
  }
}
