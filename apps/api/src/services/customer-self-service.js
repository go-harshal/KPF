// The signed-in customer's own profile: GET /customers/me and PATCH /customers/me (PRD 7.3 step 7, 7.5; D-0104).
//
//  - GET works while the account is PENDING_APPROVAL, ACTIVE, REJECTED or SUSPENDED (the engine's `profile` gate). That is how a
//    customer who is not yet approved sees the "Not Activated" state, and how a rejected customer reads the reason. A customer
//    never sees which staff member decided: the approver's name is left out of this view (PROPOSAL, D-0104).
//  - PATCH works only for an ACTIVE account (the engine's `active` gate) and only for the fields PRD 7.5 allows: full name,
//    alternate mobile, GSTIN, profile photograph and additional information. Mobile number, email address and business name
//    are not in the contract's patch schema and cannot be sent; an unknown field is refused by the contract validator.
//  - There is no If-Match on this operation in the contract, so two edits made at the same moment are both applied (last write
//    wins on a field) and each one bumps the version. That is a known limit, not a lock.
import { ApiError, uniquenessKeys } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { CUSTOMER_ADDRESSES, CUSTOMER_PROFILES } from '../db/customers.js';
import { runInTransaction } from '../db/transaction.js';
import { toOnboardingResource } from './onboarding-service.js';

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');

// What the customer sees: the CustomerResource inside the onboarding resource, without the approver's identity.
export function toSelfResource({ profile, user, addresses }) {
  const { customer } = toOnboardingResource({ profile, user, addresses });
  const own = { ...customer };
  delete own.approvedBy;
  return own;
}

export function createCustomerSelfService({ client, db, clock = () => new Date() }) {
  const users = db.collection('users');
  const profiles = db.collection(CUSTOMER_PROFILES);
  const addresses = db.collection(CUSTOMER_ADDRESSES);

  async function read(userId, session) {
    // One after another: inside a transaction the first operation starts it, and two operations on one session must not overlap.
    const profile = await profiles.findOne({ userId }, { session });
    const user = await users.findOne({ _id: userId, principalType: 'CUSTOMER' }, { session });
    if (!profile || !user) throw notFound();
    const rows = await addresses
      .find({ customerUserId: userId, isActive: true }, { session })
      .sort({ isDefault: -1, createdAt: 1, _id: 1 })
      .toArray();
    return { profile, user, addresses: rows };
  }

  return Object.freeze({
    async me({ user }) {
      return { status: 200, data: toSelfResource(await read(user._id)) };
    },

    async patch({ user, body, ip, requestId }) {
      const userId = user._id;
      const changes = {};
      if (body.fullName !== undefined) changes.fullName = body.fullName.trim();
      if (body.alternateMobile !== undefined) {
        const stored = uniquenessKeys.mobileStorage(body.alternateMobile);
        if (stored === null) throw new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The alternate mobile number is not valid.');
        changes.alternateMobile = stored;
      }
      if (body.gstin !== undefined) changes.gstin = body.gstin;
      if (body.profileImageAssetId !== undefined) changes.profilePhotoAssetId = body.profileImageAssetId;
      if (body.additionalInformation !== undefined) changes.additionalInfo = body.additionalInformation;
      if (changes.fullName !== undefined && changes.fullName.length < 2) {
        throw new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The full name must have at least 2 characters.', {
          meta: { errors: [{ path: 'fullName', message: 'NAME_TOO_SHORT' }] },
        });
      }

      const out = await runInTransaction(client, async (session) => {
        const current = await read(userId, session);
        const before = {};
        const after = {};
        for (const [key, value] of Object.entries(changes)) {
          const was = key === 'fullName' ? current.profile.fullName : current.profile[key];
          if (was !== value) {
            before[key] = was ?? null;
            after[key] = value;
          }
        }
        if (Object.keys(after).length === 0) return current; // nothing differs: no write, no version, no audit event
        const at = clock();
        const profile = await profiles.findOneAndUpdate(
          { userId },
          { $set: { ...after, updatedAt: at }, $inc: { version: 1 } },
          { session, returnDocument: 'after' },
        );
        if (after.fullName !== undefined) {
          await users.updateOne({ _id: userId }, { $set: { fullName: after.fullName, updatedAt: at } }, { session });
        }
        await appendAuditEvent(
          db,
          {
            actorUserId: String(userId),
            actorRole: 'CUSTOMER',
            actorName: current.user.fullName,
            action: 'customer.profile.update',
            module: 'customers',
            targetType: 'customer',
            targetId: String(userId),
            before,
            after,
            ip: ip ?? null,
            requestId,
            reason: null,
          },
          { session, clock },
        );
        return { ...current, profile, user: { ...current.user, fullName: after.fullName ?? current.user.fullName } };
      });
      return { status: 200, data: toSelfResource(out) };
    },
  });
}
