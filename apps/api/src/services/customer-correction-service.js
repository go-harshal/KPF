// Details a customer cannot change themselves (PRD 7.5: mobile number, business name) and the correction of a rejected sign-up
// (PRD 7.4), through POST /admin/customers/{id}/account-details (D-0269).
//
//  - Super Admin and General Manager change the mobile number and business name. The address can be corrected only on a REJECTED
//    sign-up and only by the Super Admin; an approved customer manages their own addresses.
//  - Every change needs a reason, is compare-and-set on the profile version and is audited with mobile numbers masked.
//  - The mobile number is a sign-in name, so changing it signs the customer out everywhere.
//  - The e-mail address is not changed here: that needs the new address to be proved first, which is not built.
import { ObjectId } from 'mongodb';
import { ApiError, addressRules, onboardingRules, uniquenessKeys } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { CUSTOMER_ADDRESSES, CUSTOMER_PROFILES } from '../db/customers.js';
import { runInTransaction } from '../db/transaction.js';

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const validation = (path, message) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', {
    meta: { errors: [{ path, message }] },
  });
const refused = (status, code, detail) => new ApiError(status, code, 'Not allowed', detail);
const CHANGEABLE = Object.freeze(['PENDING_APPROVAL', 'ACTIVE', 'REJECTED', 'SUSPENDED']);
const PLACE_KEYS = Object.freeze(['stateId', 'districtId', 'talukaId', 'villageCityId', 'pinCodeId']);

export function createCustomerCorrectionService({ client, db, geography, clock = () => new Date() }) {
  const users = db.collection('users');
  const profiles = db.collection(CUSTOMER_PROFILES);
  const addresses = db.collection(CUSTOMER_ADDRESSES);

  async function addressFields(address) {
    const fields = addressRules.checkAddressFields(address);
    if (!fields.ok) throw validation(`address.${fields.field}`, fields.reason);
    const copies = await geography.resolveServiceableAddress(address);
    if (!copies) throw validation('address.pinCodeId', 'NOT_SERVICEABLE');
    return {
      addressLine1: fields.value.addressLine1,
      addressLine2: fields.value.addressLine2 ?? null,
      landmark: fields.value.landmark ?? null,
      ...Object.fromEntries(PLACE_KEYS.map((k) => [k, new ObjectId(address[k])])),
      pinCode: copies.pinCode,
      stateName: copies.stateName,
      districtName: copies.districtName,
      talukaName: copies.talukaName,
      villageCityName: copies.villageCityName,
    };
  }

  return Object.freeze({
    async correct({ id, body, actor, ip, requestId }) {
      if (typeof id !== 'string' || !ObjectId.isValid(id)) throw notFound();
      const userId = new ObjectId(id);
      if (body.mobile === undefined && body.businessName === undefined && body.address === undefined)
        throw validation('mobile', 'NOTHING_TO_CHANGE');
      let mobile;
      if (body.mobile !== undefined) {
        mobile = uniquenessKeys.mobileStorage(body.mobile);
        if (mobile === null) throw validation('mobile', 'NOT_AN_INDIAN_MOBILE');
      }
      const businessName = body.businessName?.trim();
      if (businessName !== undefined && businessName.length < 2) throw validation('businessName', 'NAME_TOO_SHORT');
      const address = body.address === undefined ? null : await addressFields(body.address);

      try {
        await runInTransaction(client, async (session) => {
          const profile = await profiles.findOne({ userId }, { session });
          const user = await users.findOne({ _id: userId, principalType: 'CUSTOMER' }, { session });
          if (!profile || !user || profile.approval?.status === 'DRAFT' || user.accountStatus === 'DELETED') throw notFound();
          if (!CHANGEABLE.includes(user.accountStatus))
            throw refused(409, 'CUSTOMER_STATUS_NOT_ALLOWED', 'This account’s details cannot be changed in its present state.');
          if (profile.version !== body.expectedVersion)
            throw new ApiError(
              412,
              'VERSION_MISMATCH',
              'Version mismatch',
              'The record changed since you loaded it. Reload and try again.',
            );
          if (address) {
            if (actor.role !== 'SUPER_ADMIN')
              throw refused(403, 'SUPER_ADMIN_ONLY', 'Only the Super Admin can correct the address on a rejected sign-up.');
            if (user.accountStatus !== 'REJECTED')
              throw refused(409, 'ADDRESS_ONLY_FOR_REJECTED', 'An address can be corrected here only on a rejected sign-up.');
          }
          const at = clock();
          const before = {};
          const after = {};
          const userSet = {};
          const profileSet = {};
          if (mobile !== undefined && mobile !== user.mobile) {
            before.mobileMasked = onboardingRules.maskMobile(user.mobile);
            after.mobileMasked = onboardingRules.maskMobile(mobile);
            userSet.mobile = mobile;
            userSet.mobileKey = uniquenessKeys.mobileKey(mobile);
          }
          if (businessName !== undefined && businessName !== profile.businessName) {
            before.businessName = profile.businessName ?? null;
            after.businessName = businessName;
            profileSet.businessName = businessName;
          }
          const primary = address
            ? await addresses.findOne({ customerUserId: userId, isActive: true }, { session, sort: { isDefault: -1, createdAt: 1 } })
            : null;
          let addressSet = null;
          if (address) {
            if (!primary) throw refused(409, 'NO_ADDRESS', 'This sign-up has no address to correct.');
            const changed = Object.entries(address).filter(([k, v]) => String(primary[k] ?? '') !== String(v ?? ''));
            if (changed.length > 0) {
              addressSet = address;
              for (const [k] of changed) {
                if (PLACE_KEYS.includes(k) || k.endsWith('Name')) continue;
                before[`address.${k}`] = primary[k] ?? null;
                after[`address.${k}`] = address[k];
              }
              if (primary.pinCode !== address.pinCode) {
                before['address.pinCode'] = primary.pinCode;
                after['address.pinCode'] = address.pinCode;
              }
              after.addressCorrected = true;
            }
          }
          if (Object.keys(after).length === 0) return;

          const updated = await profiles.updateOne(
            { userId, version: profile.version },
            { $set: { ...profileSet, updatedAt: at }, $inc: { version: 1 } },
            { session },
          );
          if (updated.matchedCount !== 1)
            throw new ApiError(
              412,
              'VERSION_MISMATCH',
              'Version mismatch',
              'The record changed since you loaded it. Reload and try again.',
            );
          if (userSet.mobile) {
            await users.updateOne({ _id: userId }, { $set: { ...userSet, updatedAt: at }, $inc: { authVersion: 1 } }, { session });
            await db
              .collection('authSessions')
              .updateMany({ userId, revokedAt: null }, { $set: { revokedAt: at, revokedReason: 'MOBILE_CHANGED' } }, { session });
            // Addresses that carried the old number as their contact follow the new one.
            await addresses.updateMany(
              { customerUserId: userId, contactMobile: user.mobile },
              { $set: { contactMobile: mobile } },
              { session },
            );
          }
          if (profileSet.businessName && profile.businessName)
            await addresses.updateMany(
              { customerUserId: userId, businessName: profile.businessName },
              { $set: { businessName } },
              { session },
            );
          if (addressSet)
            await addresses.updateOne({ _id: primary._id }, { $set: { ...addressSet, updatedAt: at }, $inc: { version: 1 } }, { session });
          await appendAuditEvent(
            db,
            {
              actorUserId: String(actor.id),
              actorRole: actor.role,
              actorName: actor.fullName,
              action: 'customer.account_details.correct',
              module: 'customers',
              targetType: 'customer',
              targetId: id,
              reason: body.reason,
              before,
              after,
              ip: ip ?? null,
              requestId,
            },
            { session, clock },
          );
        });
      } catch (err) {
        if (err?.code === 11000)
          throw new ApiError(409, 'MOBILE_IN_USE', 'Number already used', 'Another account already uses this mobile number.');
        throw err;
      }
    },
  });
}
