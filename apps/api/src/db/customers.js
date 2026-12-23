// Customer records (Blueprint 5.3.3, 5.3.4, 5.3.12; D-0104): the profile, the registered addresses and the consent evidence.
//
// WHEN THEY ARE WRITTEN. A self-registration keeps its answers on the `users` row (`pendingRegistration`) only until the customer
// uses the email-verification link. In that same transaction the three documents below are created, the account moves to
// PENDING_APPROVAL and `pendingRegistration` is removed. From then on a reviewer, the queue and the customer's own profile read
// these collections. A registration that is never verified never gets these documents and is purged with the account.
//
// customerProfiles   one per customer (unique userId). `approval` holds the review state and a bounded decision history.
//                    `version` is the optimistic-concurrency number the review operations send back as expectedVersion.
// customerAddresses  the address given at registration. The PIN code and the place names are COPIED into the row, so a later
//                    geography change never rewrites history (Blueprint 5.3.4). More addresses come with the customer address
//                    operations, which are not built yet.
// consentRecords     append-only evidence of the notice and terms accepted. This module has no update or delete path.
//                    The Blueprint also lists a withdrawal timestamp on this record; that conflicts with append-only, so a
//                    withdrawal will have to be a new record when the privacy-request feature is built (D-0104).
const bson = (type, extra = {}) => ({ bsonType: type, ...extra });
const nullable = (type, extra = {}) => ({ bsonType: [type, 'null'], ...extra });

export const CUSTOMER_PROFILES = 'customerProfiles';
export const CUSTOMER_ADDRESSES = 'customerAddresses';
export const CONSENT_RECORDS = 'consentRecords';

const TYPES = ['TRADER', 'RESTAURANT', 'SHOP_OWNER', 'CUSTOMER'];
// DRAFT: a Marketing-assisted record the customer has not submitted yet (PRD 7.3). It is never in the review queue.
const APPROVAL_STATUSES = ['DRAFT', 'PENDING', 'APPROVED', 'REJECTED'];
const DECISIONS = ['APPROVED', 'REJECTED', 'OVERRIDE_APPROVED'];
export const PROFILE_SOURCES = Object.freeze(['SELF_REGISTRATION', 'MARKETING_HANDOFF']);

export const customerProfilesSpec = Object.freeze({
  name: CUSTOMER_PROFILES,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'userId',
        'fullName',
        'businessName',
        'requestedCustomerTypes',
        'customerTypes',
        'source',
        'approval',
        'version',
        'createdAt',
        'updatedAt',
      ],
      properties: {
        userId: bson('objectId'),
        fullName: bson('string', { minLength: 1, maxLength: 120 }),
        businessName: bson('string', { minLength: 1, maxLength: 150 }),
        requestedCustomerTypes: bson('array', { minItems: 1, maxItems: 4, uniqueItems: true, items: { enum: TYPES } }),
        // Empty until the account is approved; then the approved subset. The price matrix will read this list (PRD 7.5).
        customerTypes: bson('array', { minItems: 0, maxItems: 4, uniqueItems: true, items: { enum: TYPES } }),
        source: { enum: [...PROFILE_SOURCES] },
        createdByMarketingUserId: nullable('objectId'),
        // Whoever made the draft (Marketing, General Manager or Super Admin). They may never approve it (PRD 6.6, no self-approval).
        createdByUserId: nullable('objectId'),
        // The PIN code of the registered address, copied here so the queue can be filtered by PIN code without a join.
        primaryPinCodeId: nullable('objectId'),
        // The account's own pricing class, set when Super Admin or General Manager approves it (D-0114). It wins over the PIN default.
        pricingClassId: nullable('objectId'),
        alternateMobile: nullable('string', { pattern: '^\\+91[0-9]{10}$' }),
        gstin: nullable('string', { maxLength: 15 }),
        // Not checked against the file assets collection yet: a registration may name any asset id (D-0104, SEC-063).
        profilePhotoAssetId: nullable('string', { maxLength: 64 }),
        additionalInfo: nullable('string', { maxLength: 1000 }),
        approval: {
          bsonType: 'object',
          required: ['status', 'history'],
          properties: {
            status: { enum: APPROVAL_STATUSES },
            approvedBy: nullable('objectId'),
            approvedAt: nullable('date'),
            approverNameSnapshot: nullable('string', { maxLength: 120 }),
            rejectionReason: nullable('string', { maxLength: 1000 }),
            history: bson('array', {
              maxItems: 20,
              items: {
                bsonType: 'object',
                required: ['decision', 'actorId', 'actorName', 'actorRole', 'at'],
                properties: {
                  decision: { enum: DECISIONS },
                  actorId: bson('objectId'),
                  actorName: bson('string', { maxLength: 120 }),
                  actorRole: bson('string', { maxLength: 40 }),
                  at: bson('date'),
                  reason: nullable('string', { maxLength: 1000 }),
                  remarks: nullable('string', { maxLength: 500 }),
                },
              },
            }),
          },
        },
        version: bson('int', { minimum: 1 }),
        createdAt: bson('date'),
        updatedAt: bson('date'),
      },
    },
  },
  indexes: [
    { key: { userId: 1 }, options: { name: 'uniq_userId', unique: true } },
    // The review queue: by state, oldest first, with a stable tie-break on _id.
    { key: { 'approval.status': 1, createdAt: 1, _id: 1 }, options: { name: 'queue_status_created' } },
    { key: { primaryPinCodeId: 1, 'approval.status': 1, createdAt: 1 }, options: { name: 'queue_pin_status_created' } },
    { key: { createdByMarketingUserId: 1, 'approval.status': 1, createdAt: 1 }, options: { name: 'by_marketing_status_created' } },
  ],
});

export const customerAddressesSpec = Object.freeze({
  name: CUSTOMER_ADDRESSES,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'customerUserId',
        'label',
        'contactName',
        'addressLine1',
        'stateId',
        'districtId',
        'talukaId',
        'villageCityId',
        'pinCodeId',
        'pinCode',
        'isDefault',
        'isActive',
        'version',
        'createdAt',
        'updatedAt',
      ],
      properties: {
        customerUserId: bson('objectId'),
        label: bson('string', { minLength: 1, maxLength: 80 }),
        contactName: bson('string', { minLength: 1, maxLength: 120 }),
        contactMobile: nullable('string', { pattern: '^\\+91[0-9]{10}$' }),
        businessName: nullable('string', { maxLength: 150 }),
        addressLine1: bson('string', { minLength: 3, maxLength: 200 }),
        addressLine2: nullable('string', { maxLength: 200 }),
        landmark: nullable('string', { maxLength: 150 }),
        stateId: bson('objectId'),
        districtId: bson('objectId'),
        talukaId: bson('objectId'),
        villageCityId: bson('objectId'),
        pinCodeId: bson('objectId'),
        // Copies, taken when the address is saved: the PIN code as a string and the English place names.
        pinCode: bson('string', { pattern: '^[1-9][0-9]{5}$' }),
        stateName: nullable('string', { maxLength: 150 }),
        districtName: nullable('string', { maxLength: 150 }),
        talukaName: nullable('string', { maxLength: 150 }),
        villageCityName: nullable('string', { maxLength: 150 }),
        isDefault: bson('bool'),
        isActive: bson('bool'),
        version: bson('int', { minimum: 1 }),
        createdAt: bson('date'),
        updatedAt: bson('date'),
      },
    },
  },
  indexes: [
    { key: { customerUserId: 1, isActive: 1 }, options: { name: 'by_customer_active' } },
    { key: { pinCodeId: 1, isActive: 1 }, options: { name: 'by_pin_active' } },
  ],
});

export const consentRecordsSpec = Object.freeze({
  name: CONSENT_RECORDS,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['userId', 'noticeVersion', 'termsVersion', 'language', 'scopes', 'marketingConsent', 'acceptedAt', 'source', 'createdAt'],
      properties: {
        userId: bson('objectId'),
        noticeVersion: bson('string', { minLength: 1, maxLength: 40 }),
        termsVersion: bson('string', { minLength: 1, maxLength: 40 }),
        language: { enum: ['en', 'hi'] },
        // ESSENTIAL covers the account and the Terms; MARKETING is recorded only when the person said yes, separately (PRD 7.3 step 5).
        scopes: bson('array', { minItems: 1, maxItems: 4, items: { enum: ['ESSENTIAL', 'MARKETING'] } }),
        marketingConsent: bson('bool'),
        acceptedAt: bson('date'),
        source: { enum: [...PROFILE_SOURCES] },
        createdAt: bson('date'),
      },
    },
  },
  indexes: [{ key: { userId: 1, createdAt: -1 }, options: { name: 'by_user_created' } }],
});

export const CUSTOMER_SPECS = Object.freeze([customerProfilesSpec, customerAddressesSpec, consentRecordsSpec]);

// Everything an unfinished draft left behind, apart from the account itself (the caller removes that first). Used by the worker's
// purge of abandoned drafts and by undoing a customer import (D-0325).
export async function deleteDraftRecords(db, userId, { session } = {}) {
  await db.collection('onboardingHandoffs').deleteMany({ draftUserId: userId }, { session });
  await db.collection(CUSTOMER_ADDRESSES).deleteMany({ customerUserId: userId }, { session });
  await db.collection('authSessions').deleteMany({ userId }, { session });
  return db.collection(CUSTOMER_PROFILES).deleteOne({ userId, 'approval.status': 'DRAFT' }, { session });
}
