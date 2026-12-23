// Marketing-assisted onboarding drafts (PRD 7.3, Q-16; D-0106): POST and PATCH /admin/onboarding/drafts.
//
// A draft is the same three records a self-registration ends up with (a customer account, its profile and its address), but the
// account has NO password and NO session, the profile is marked DRAFT (so it is never in the review queue) and there is no consent
// yet: the customer gives that themselves through the hand-off (PRD 7.3 step 3). The draft reserves the mobile number and the
// email address from the first save, so the same person cannot be drafted twice or collide when they submit.
//
// WHO: Super Admin and General Manager (anywhere), Marketing (only in a PIN code assigned to them, and only their own drafts).
// The authorisation step has decided that before this runs; the service re-checks the two Marketing rules because the engine
// judges only the PIN code on the stored record, not the new one a change moves the draft to.
import { ObjectId } from 'mongodb';
import { isDeepStrictEqual } from 'node:util';
import { ApiError, handoffRules, onboardingRules as rules } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { CUSTOMER_ADDRESSES, CUSTOMER_PROFILES, deleteDraftRecords } from '../db/customers.js';
import { ONBOARDING_HANDOFFS } from '../db/onboarding-handoffs.js';
import { runInTransaction } from '../db/transaction.js';
import { parseIfMatch, updateVersioned } from '../db/version.js';
import { buildCustomerRecords, insertCustomerRecords } from './customer-records.js';
import { toOnboardingResource } from './onboarding-service.js';
import { assertOwnPhoto } from './profile-photo.js';

const HEX24 = /^[0-9a-f]{24}$/i;
const objectIdOf = (v) => (typeof v === 'string' && HEX24.test(v) ? new ObjectId(v) : null);
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
// `message` is always a fixed code, never text the caller sent.
const validation = (errors) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', { meta: { errors } });
const scopeDenied = () => new ApiError(403, 'SCOPE_DENIED', 'Outside your scope', 'This record is outside the PIN codes assigned to you.');
// The same answer whichever of the two was taken, so it does not say which one belongs to somebody else.
const inUse = () =>
  new ApiError(
    409,
    'DRAFT_DETAILS_IN_USE',
    'Details already in use',
    'The mobile number or email address already belongs to another account.',
  );

const same = (a, b) => isDeepStrictEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));
const pick = (obj, keys) => Object.fromEntries(keys.map((k) => [k, obj[k] ?? null]));
const PROFILE_KEYS = [
  'fullName',
  'businessName',
  'requestedCustomerTypes',
  'primaryPinCodeId',
  'alternateMobile',
  'gstin',
  'profilePhotoAssetId',
  'additionalInfo',
];
const ADDRESS_KEYS = [
  'contactName',
  'contactMobile',
  'businessName',
  'addressLine1',
  'addressLine2',
  'landmark',
  'stateId',
  'districtId',
  'talukaId',
  'villageCityId',
  'pinCodeId',
  'pinCode',
  'stateName',
  'districtName',
  'talukaName',
  'villageCityName',
];
const USER_KEYS = ['fullName', 'email', 'emailKey', 'mobile', 'mobileKey'];

// What an audit event keeps: no full contact details (the mobile is masked, the email is left out).
const auditView = (profile, user, address) => ({
  status: 'DRAFT',
  businessName: profile.businessName,
  requestedCustomerTypes: profile.requestedCustomerTypes,
  pinCode: address.pinCode,
  mobileMasked: rules.maskMobile(user.mobile),
  version: profile.version,
});

export function createDraftService({ client, db, clock = () => new Date(), geography }) {
  const users = db.collection('users');
  const profiles = db.collection(CUSTOMER_PROFILES);
  const addresses = db.collection(CUSTOMER_ADDRESSES);
  const handoffs = db.collection(ONBOARDING_HANDOFFS);

  // Checks the body and the two Marketing rules. Returns the checked customer data.
  function check(body, actor, assignedPins) {
    const data = rules.checkDraftData(body);
    if (!data.ok) throw validation([{ path: data.field, message: data.reason }]);
    const pin = body.address?.pinCodeId;
    // The contract carries the PIN code twice (the address and `marketingPinCodeId`). They must name the same place: the first is
    // what the draft is stored under, the second is what the Marketing rule is judged on.
    if (typeof pin !== 'string' || body.marketingPinCodeId !== pin)
      throw validation([{ path: 'marketingPinCodeId', message: 'PIN_MISMATCH' }]);
    if (actor.role === 'MARKETING' && !assignedPins.includes(pin)) throw scopeDenied();
    return data.value;
  }

  async function resourceOf({ profile, user, address }, session) {
    const owner = profile.createdByMarketingUserId
      ? await users.findOne({ _id: profile.createdByMarketingUserId }, { projection: { fullName: 1 }, session })
      : null;
    return toOnboardingResource({ profile, user, addresses: [address], marketingOwner: owner });
  }

  const auditEvent = (action, actor, userId, before, after, { ip, requestId }) => ({
    actorUserId: String(actor.id),
    actorRole: actor.role,
    actorName: actor.fullName,
    action,
    module: 'onboarding',
    targetType: 'customer',
    targetId: String(userId),
    before,
    after,
    ip: ip ?? null,
    requestId,
    reason: null,
  });

  // The one place a draft's data is changed. `locked` makes a waiting or open hand-off refuse the change (staff); `guard` adds the
  // caller's own rule. A new email address clears the verification and the email link issued for the old one.
  async function change({ userId, expected, body, data, auditActor, action, locked, guard, ip, requestId }) {
    const placeCopies = await geography.resolveServiceableAddress(body.address);
    if (placeCopies === null) throw new ApiError(422, 'PIN_NOT_SERVICEABLE', 'PIN code not served', 'We do not serve this PIN code yet.');
    const at = clock();
    try {
      return await runInTransaction(client, async (session) => {
        const profile = await profiles.findOne({ userId }, { session });
        const user = profile ? await users.findOne({ _id: userId, principalType: 'CUSTOMER' }, { session }) : null;
        if (!profile || !user) throw notFound();
        if (profile.approval.status !== 'DRAFT' || user.accountStatus !== 'DRAFT')
          throw new ApiError(409, 'DRAFT_NOT_EDITABLE', 'Not a draft', 'Only a draft the customer has not submitted can be changed.');
        await guard(profile, user, session);
        if (locked) {
          const handoff = await handoffs.findOne({ draftUserId: userId }, { session });
          if (handoffRules.locksDraft(handoffRules.stateOf(handoff, at)))
            throw new ApiError(
              409,
              'HANDOFF_ISSUED',
              'Hand-off in progress',
              'A hand-off link is waiting or open for this draft. Revoke it before changing the draft.',
            );
        }
        if (profile.version !== expected)
          throw new ApiError(412, 'VERSION_MISMATCH', 'Version mismatch', 'The record changed since you loaded it. Reload and try again.');
        const clash = await users.findOne(
          { _id: { $ne: userId }, $or: [{ emailKey: data.emailKey }, { mobileKey: data.mobileKey }] },
          { projection: { _id: 1 }, session },
        );
        if (clash) throw inUse();
        const address = await addresses.findOne({ customerUserId: userId, isDefault: true, isActive: true }, { session });
        if (!address) throw new Error('a draft always has its address; this one does not'); // a defect, not a refusal

        // A photograph that is being newly named must be one the person making this change, or the customer, uploaded.
        const photo = data.profileImageAssetId;
        if (photo && photo !== profile.profilePhotoAssetId) await assertOwnPhoto(db, photo, [userId, auditActor.id], session);

        const next = buildCustomerRecords({
          user: { _id: userId, fullName: data.fullName, mobile: `+91${data.mobileKey}` },
          source: profile.source,
          marketingUserId: profile.createdByMarketingUserId,
          createdByUserId: profile.createdByUserId,
          approvalStatus: 'DRAFT',
          profile: data,
          address: { ...body.address, ...placeCopies },
          at,
        });
        const userSet = {
          fullName: data.fullName,
          email: data.email,
          emailKey: data.emailKey,
          mobile: `+91${data.mobileKey}`,
          mobileKey: data.mobileKey,
        };
        const profileSet = pick(next.profile, PROFILE_KEYS);
        const addressSet = pick(next.address, ADDRESS_KEYS);
        const unchanged =
          same(pick(user, USER_KEYS), userSet) &&
          same(pick(profile, PROFILE_KEYS), profileSet) &&
          same(pick(address, ADDRESS_KEYS), addressSet);
        if (unchanged)
          return { resource: await resourceOf({ profile, user, address }, session), version: profile.version, emailChanged: false };

        const emailChanged = user.emailKey !== data.emailKey;
        await users.updateOne(
          { _id: userId },
          { $set: { ...userSet, ...(emailChanged ? { emailVerifiedAt: null } : {}), updatedAt: at } },
          { session },
        );
        if (emailChanged) await handoffs.updateOne({ draftUserId: userId }, { $set: { emailVerify: null } }, { session });
        const updated = await updateVersioned(profiles, { userId }, expected, { $set: profileSet }, { session, now: clock });
        await addresses.updateOne({ _id: address._id }, { $set: { ...addressSet, updatedAt: at }, $inc: { version: 1 } }, { session });
        const newUser = { ...user, ...userSet };
        const newAddress = { ...address, ...addressSet };
        await appendAuditEvent(
          db,
          auditEvent(action, auditActor, userId, auditView(profile, user, address), auditView(updated, newUser, newAddress), {
            ip,
            requestId,
          }),
          { session, clock },
        );
        return {
          resource: await resourceOf({ profile: updated, user: newUser, address: newAddress }, session),
          version: updated.version,
          emailChanged,
        };
      });
    } catch (err) {
      if (err?.code === 11000) throw inUse();
      throw err;
    }
  }

  return Object.freeze({
    // Undoing a customer import (D-0325): the draft is removed only while the customer has not finished it, staff have not changed it
    // and nobody is completing it right now. Otherwise the reason it is kept is returned as a code.
    async removeUnused({ userId, actor, ip, requestId }) {
      return runInTransaction(client, async (session) => {
        const user = await users.findOne({ _id: userId }, { session, projection: { accountStatus: 1 } });
        if (!user) return null;
        const profile = await profiles.findOne({ userId }, { session });
        if (user.accountStatus !== 'DRAFT' || profile?.approval?.status !== 'DRAFT') return 'KEPT_ACCOUNT_IN_USE';
        if (profile.version !== 1) return 'KEPT_CHANGED_SINCE_IMPORT';
        const live = { draftUserId: userId, revokedAt: null, submittedAt: null, sessionExpiresAt: { $gt: clock() } };
        if (await handoffs.findOne(live, { session })) return 'KEPT_BEING_COMPLETED';
        await users.deleteOne({ _id: userId, accountStatus: 'DRAFT' }, { session });
        await deleteDraftRecords(db, userId, { session });
        // the removed person's details are kept nowhere
        await appendAuditEvent(db, auditEvent('onboarding.draft.remove_imported', actor, userId, null, null, { ip, requestId }), {
          session,
          clock,
        });
        return null;
      });
    },

    // For the router's load step (the engine judges a Marketing caller on the stored record). null when there is no such draft.
    async recordOf(id) {
      const userId = objectIdOf(id);
      if (!userId) return null;
      const p = await profiles.findOne(
        { userId },
        { projection: { 'approval.status': 1, createdByMarketingUserId: 1, primaryPinCodeId: 1 } },
      );
      if (!p) return null;
      return {
        id: String(userId),
        // Only a record still in DRAFT passes the engine's recordStatus:DRAFT condition; anything else is a submitted customer.
        status: p.approval.status === 'DRAFT' ? 'DRAFT' : 'SUBMITTED',
        onboardedBy: p.createdByMarketingUserId ? String(p.createdByMarketingUserId) : '',
        pins: p.primaryPinCodeId ? [String(p.primaryPinCodeId)] : [],
      };
    },

    // `within(session)` lets the customer import record the row in the same transaction that makes the draft (D-0318).
    async create({ body, actor, assignedPins = [], ip, requestId, within }) {
      const data = check(body, actor, assignedPins);
      const placeCopies = await geography.resolveServiceableAddress(body.address);
      if (placeCopies === null) throw new ApiError(422, 'PIN_NOT_SERVICEABLE', 'PIN code not served', 'We do not serve this PIN code yet.');
      const at = clock();
      if (data.profileImageAssetId) await assertOwnPhoto(db, data.profileImageAssetId, [actor.id]);
      try {
        return await runInTransaction(client, async (session) => {
          const clash = await users.findOne(
            { $or: [{ emailKey: data.emailKey }, { mobileKey: data.mobileKey }] },
            { projection: { _id: 1 }, session },
          );
          if (clash) throw inUse();
          const userDoc = {
            principalType: 'CUSTOMER',
            fullName: data.fullName,
            email: data.email,
            emailKey: data.emailKey,
            emailVerifiedAt: null,
            mobile: `+91${data.mobileKey}`,
            mobileKey: data.mobileKey,
            passwordHash: null,
            managementRole: null,
            accountStatus: 'DRAFT',
            failedLoginCount: 0,
            lockedUntil: null,
            lastLoginAt: null,
            authVersion: 1,
            mfaRequired: false,
            createdAt: at,
            updatedAt: at,
          };
          userDoc._id = (await users.insertOne(userDoc, { session })).insertedId;
          const docs = buildCustomerRecords({
            user: userDoc,
            source: 'MARKETING_HANDOFF',
            marketingUserId: actor.role === 'MARKETING' ? actor.id : null,
            createdByUserId: actor.id,
            approvalStatus: 'DRAFT',
            profile: data,
            address: { ...body.address, ...placeCopies },
            at,
          });
          await insertCustomerRecords(db, session, docs);
          if (within) await within(session, userDoc._id);
          await appendAuditEvent(
            db,
            auditEvent('onboarding.draft.create', actor, userDoc._id, null, auditView(docs.profile, userDoc, docs.address), {
              ip,
              requestId,
            }),
            { session, clock },
          );
          return { resource: await resourceOf({ profile: docs.profile, user: userDoc, address: docs.address }, session), version: 1 };
        });
      } catch (err) {
        if (err?.code === 11000) throw inUse();
        throw err;
      }
    },

    // Staff change. The body is the same as for create (one request schema). Allowed only while the draft is still a draft, the
    // customer has not submitted and no hand-off is waiting or open (SEC-071: from then on only the customer changes it). Sending
    // the same data again changes nothing: no write, no new version, no audit event.
    async update({ id, ifMatch, body, actor, assignedPins = [], ip, requestId }) {
      const userId = objectIdOf(id);
      if (!userId) throw notFound();
      const expected = parseIfMatch(ifMatch);
      const data = check(body, actor, assignedPins);
      return change({
        userId,
        expected,
        body,
        data,
        auditActor: actor,
        action: 'onboarding.draft.update',
        locked: true,
        guard: (profile) => {
          if (actor.role === 'MARKETING' && String(profile.createdByMarketingUserId) !== String(actor.id)) throw scopeDenied();
        },
        ip,
        requestId,
      });
    },

    // The customer's own change through their hand-off session (services/handoff-service.js). The body has been merged and checked
    // by the caller; there is no staff scope to apply, and the lock does not apply to the person it exists to protect.
    changeAsCustomer: ({ userId, expected, body, auditActor, ip, requestId }) =>
      change({
        userId,
        expected,
        body,
        data: (() => {
          const d = rules.checkDraftData(body);
          if (!d.ok) throw validation([{ path: d.field, message: d.reason }]);
          return d.value;
        })(),
        auditActor,
        action: 'onboarding.draft.customer_update',
        locked: false,
        guard: () => {},
        ip,
        requestId,
      }),
  });
}
