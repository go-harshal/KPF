// Turns a submitted registration into the three customer documents (db/customers.js) and writes them inside the caller's
// transaction. One place builds them so a self-registration (email verified) and a Marketing hand-off (customer submits) produce
// exactly the same shape. Pure building (`buildCustomerRecords`) is separate from writing so it can be tested without a database.
import { ObjectId } from 'mongodb';
import { uniquenessKeys } from '@kpf/shared';
import { CONSENT_RECORDS, CUSTOMER_ADDRESSES, CUSTOMER_PROFILES } from '../db/customers.js';

const oid = (v) => (v === null || v === undefined ? null : new ObjectId(String(v)));
const orNull = (v) => (v === undefined || v === '' ? null : v);

/**
 * input: {
 *   createdByUserId / approvalStatus: set for a Marketing-assisted DRAFT (approvalStatus 'DRAFT', consent omitted)
 *   user:      { _id, fullName, mobile }                       the account that was just verified or submitted
 *   source:    'SELF_REGISTRATION' | 'MARKETING_HANDOFF'
 *   marketingUserId: ObjectId | string | null                    the Marketing user who made the draft (hand-off only)
 *   profile:   { businessName, customerTypesRequested, alternateMobile?, gstin?, profileImageAssetId?, additionalInformation? }
 *   address:   AddressInput + { pinCode, stateName, districtName, talukaName, villageCityName } (the copies from the geography check)
 *   consent:   { termsVersion, privacyNoticeVersion, language, marketingConsent?, acceptedAt }
 *   at:        Date
 * }
 */
// The consent record: what was accepted, in which language, and where it was given. `consent.acceptedAt` is when the person agreed.
export function buildConsentRecord({ userId, consent, source, at }) {
  const marketing = consent.marketingConsent === true;
  return {
    userId,
    noticeVersion: consent.privacyNoticeVersion,
    termsVersion: consent.termsVersion,
    language: consent.language,
    scopes: marketing ? ['ESSENTIAL', 'MARKETING'] : ['ESSENTIAL'],
    marketingConsent: marketing,
    acceptedAt: consent.acceptedAt,
    source,
    createdAt: at,
  };
}

export function buildCustomerRecords({
  user,
  source,
  marketingUserId = null,
  createdByUserId = null,
  approvalStatus = 'PENDING',
  profile,
  address,
  consent = null,
  at,
}) {
  const alt = orNull(profile.alternateMobile);
  const profileDoc = {
    userId: user._id,
    fullName: user.fullName,
    businessName: profile.businessName,
    requestedCustomerTypes: [...profile.customerTypesRequested],
    customerTypes: [],
    source,
    createdByMarketingUserId: oid(marketingUserId),
    createdByUserId: oid(createdByUserId),
    primaryPinCodeId: oid(address.pinCodeId),
    alternateMobile: alt === null ? null : uniquenessKeys.mobileStorage(alt),
    gstin: orNull(profile.gstin),
    profilePhotoAssetId: orNull(profile.profileImageAssetId),
    additionalInfo: orNull(profile.additionalInformation),
    approval: {
      status: approvalStatus,
      approvedBy: null,
      approvedAt: null,
      approverNameSnapshot: null,
      rejectionReason: null,
      history: [],
    },
    version: 1,
    createdAt: at,
    updatedAt: at,
  };
  const contact = orNull(address.contactMobile);
  const addressDoc = {
    customerUserId: user._id,
    label: 'Registered address',
    contactName: orNull(address.contactPerson) ?? user.fullName,
    contactMobile: contact === null ? (user.mobile ?? null) : uniquenessKeys.mobileStorage(contact),
    businessName: orNull(address.businessName) ?? profile.businessName,
    addressLine1: address.addressLine1,
    addressLine2: orNull(address.addressLine2),
    landmark: orNull(address.landmark),
    stateId: oid(address.stateId),
    districtId: oid(address.districtId),
    talukaId: oid(address.talukaId),
    villageCityId: oid(address.villageCityId),
    pinCodeId: oid(address.pinCodeId),
    pinCode: address.pinCode,
    stateName: orNull(address.stateName),
    districtName: orNull(address.districtName),
    talukaName: orNull(address.talukaName),
    villageCityName: orNull(address.villageCityName),
    isDefault: true,
    isActive: true,
    version: 1,
    createdAt: at,
    updatedAt: at,
  };
  // A draft has no consent yet: the customer gives it themselves when they submit (PRD 7.3 step 3).
  const consentDoc = consent && buildConsentRecord({ userId: user._id, consent, source, at });
  return { profile: profileDoc, address: addressDoc, consent: consentDoc };
}

// Writes the three documents inside `session`. The profile is the one with a unique key: a second attempt for the same account
// raises E11000 and the caller's transaction rolls back, so a customer never ends up with two profiles.
export async function insertCustomerRecords(db, session, docs) {
  await db.collection(CUSTOMER_PROFILES).insertOne(docs.profile, { session });
  await db.collection(CUSTOMER_ADDRESSES).insertOne(docs.address, { session });
  if (docs.consent) await db.collection(CONSENT_RECORDS).insertOne(docs.consent, { session });
}
