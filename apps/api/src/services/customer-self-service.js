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
import { ObjectId } from 'mongodb';
import { ApiError, uniquenessKeys } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { FILE_ASSETS } from '../db/assets.js';
import { CUSTOMER_ADDRESSES, CUSTOMER_PROFILES } from '../db/customers.js';
import { runInTransaction } from '../db/transaction.js';
import { toOnboardingResource } from './onboarding-service.js';

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');

// What the customer sees: the CustomerResource inside the onboarding resource, without the approver's identity.
export function toSelfResource({ profile, user, addresses }) {
  const { customer } = toOnboardingResource({ profile, user, addresses });
  const own = { ...customer };
  delete own.approvedBy;
  // The customer's own optional details, which they may change (PATCH /customers/me) and so must be able to read back (D-0215). Staff
  // views of the customer do not carry them.
  if (profile.alternateMobile) own.alternateMobile = profile.alternateMobile;
  if (profile.gstin) own.gstin = profile.gstin;
  if (profile.additionalInfo) own.additionalInformation = profile.additionalInfo;
  if (profile.profilePhotoAssetId) own.profileImageAssetId = String(profile.profilePhotoAssetId);
  return own;
}

export function createCustomerSelfService({ client, db, clock = () => new Date() }) {
  const users = db.collection('users');
  const profiles = db.collection(CUSTOMER_PROFILES);
  const addresses = db.collection(CUSTOMER_ADDRESSES);
  const assets = db.collection(FILE_ASSETS);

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

    // The customer's own edit (no If-Match in the contract).
    async patch({ user, body, ip, requestId }) {
      const out = await core({
        userId: user._id,
        body,
        actor: { id: String(user._id), role: 'CUSTOMER' },
        expectedVersion: null,
        action: 'customer.profile.update',
        ip,
        requestId,
      });
      return { status: 200, data: toSelfResource(out) };
    },

    // Staff edit of the same five fields (PATCH /admin/customers/{id}); a stale version is 412. Returns the updated records.
    async patchAsStaff({ id, body, actor, expectedVersion, ip, requestId }) {
      if (typeof id !== 'string' || !ObjectId.isValid(id)) throw notFound();
      return core({
        userId: new ObjectId(id),
        body,
        actor: { id: String(actor.id), role: actor.role, name: actor.fullName },
        expectedVersion,
        action: 'customer.profile.update.staff',
        ip,
        requestId,
      });
    },
  });

  async function checkPhoto(id, owners) {
    const found =
      /^[a-f0-9]{24}$/i.test(id) &&
      (await assets.countDocuments(
        { _id: new ObjectId(id), ownerId: { $in: owners }, purpose: 'PROFILE_IMAGE', status: 'AVAILABLE' },
        { limit: 1 },
      )) === 1;
    if (!found)
      throw new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The photograph is not available.', {
        meta: { errors: [{ path: 'profileImageAssetId', message: 'ASSET_NOT_USABLE' }] },
      });
  }

  async function core({ userId, body, actor, expectedVersion, action, ip, requestId }) {
    const changes = {};
    if (body.fullName !== undefined) changes.fullName = body.fullName.trim();
    if (body.alternateMobile !== undefined) {
      const stored = uniquenessKeys.mobileStorage(body.alternateMobile);
      if (stored === null) throw new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The alternate mobile number is not valid.');
      changes.alternateMobile = stored;
    }
    if (body.gstin !== undefined) changes.gstin = body.gstin;
    // An empty value takes the photograph off. Any other must be a checked photograph that this customer, or the person editing,
    // uploaded for this purpose: an id of somebody else's file is refused (D-0294).
    if (body.profileImageAssetId !== undefined) changes.profilePhotoAssetId = body.profileImageAssetId || null;
    if (changes.profilePhotoAssetId) await checkPhoto(changes.profilePhotoAssetId, [userId, new ObjectId(actor.id)]);
    if (body.additionalInformation !== undefined) changes.additionalInfo = body.additionalInformation;
    if (changes.fullName !== undefined && changes.fullName.length < 2) {
      throw new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The full name must have at least 2 characters.', {
        meta: { errors: [{ path: 'fullName', message: 'NAME_TOO_SHORT' }] },
      });
    }

    const out = await runInTransaction(client, async (session) => {
      const current = await read(userId, session);
      // A draft is not a customer yet; staff reach it through the drafts operations only.
      if (expectedVersion !== null && current.profile.approval?.status === 'DRAFT') throw notFound();
      if (expectedVersion !== null && current.profile.version !== expectedVersion)
        throw new ApiError(412, 'VERSION_MISMATCH', 'Version mismatch', 'The record changed since you loaded it. Reload and try again.');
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
        { userId, version: current.profile.version },
        { $set: { ...after, updatedAt: at }, $inc: { version: 1 } },
        { session, returnDocument: 'after' },
      );
      if (after.fullName !== undefined) {
        await users.updateOne({ _id: userId }, { $set: { fullName: after.fullName, updatedAt: at } }, { session });
      }
      await appendAuditEvent(
        db,
        {
          actorUserId: actor.id,
          actorRole: actor.role,
          actorName: actor.name ?? current.user.fullName,
          action,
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
    return out;
  }
}
