// `users` (Blueprint 5.3.2). Uniqueness is enforced by the database, not by a check-then-insert in code:
//   emailKey  unique where present      mobileKey  unique where present (10 digits, D-0086)      one SUPER_ADMIN
// A deleted or anonymised account has its keys removed, so the number and address can be registered again; that is how
// "for non-deleted accounts" is expressed (a partial index cannot use $ne).
// The alternate mobile number is NOT indexed or compared (D-0087).
// DIVERGENCE FROM THE BLUEPRINT (recorded as D-0089): Blueprint 5.3.2 lists accountStatus without SUSPENDED. PRD 7.4 and the
// contract AccountStatus enum include it, and the PRD wins, so it is in the list below.
// PENDING_ACTIVATION (D-0188) is a management user who was invited and has not yet set a password; it was in the contract's
// UserCreateRequest but in neither the contract's AccountStatus nor this list, so it is added to both.
export const USERS_COLLECTION = 'users';
export const ACCOUNT_STATUSES = Object.freeze([
  'DRAFT',
  'PENDING_EMAIL_VERIFICATION',
  'PENDING_APPROVAL',
  'PENDING_ACTIVATION',
  'ACTIVE',
  'REJECTED',
  'SUSPENDED',
  'DEACTIVATED',
  'DELETED',
]);
export const MANAGEMENT_ROLES = Object.freeze(['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING']);

const bson = (type, extra = {}) => ({ bsonType: type, ...extra });
const nullable = (type, extra = {}) => ({ bsonType: [type, 'null'], ...extra });

export const usersSpec = Object.freeze({
  name: USERS_COLLECTION,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['principalType', 'accountStatus', 'authVersion', 'failedLoginCount', 'createdAt', 'updatedAt'],
      properties: {
        principalType: { enum: ['CUSTOMER', 'MANAGEMENT'] },
        email: bson('string', { maxLength: 254 }),
        emailKey: bson('string', { maxLength: 254 }),
        emailVerifiedAt: nullable('date'),
        mobile: bson('string', { pattern: '^\\+91[0-9]{10}$' }),
        mobileKey: bson('string', { pattern: '^[0-9]{10}$' }),
        passwordHash: nullable('string'),
        managementRole: { enum: [...MANAGEMENT_ROLES, null] },
        accountStatus: { enum: [...ACCOUNT_STATUSES] },
        failedLoginCount: bson('int', { minimum: 0 }),
        lockedUntil: nullable('date'),
        lastLoginAt: nullable('date'),
        authVersion: bson('int', { minimum: 1 }),
        mfaRequired: bson('bool'),
        pendingRegistration: nullable('object'),
        createdAt: bson('date'),
        updatedAt: bson('date'),
        // Management users only (D-0110). `version` is absent on older rows and read as 1; the first admin edit writes 2.
        version: bson('int', { minimum: 1 }),
        reportsToUserId: nullable('objectId'),
        fullName: bson('string', { maxLength: 120 }),
        deactivatedAt: nullable('date'),
        deactivationReason: nullable('string'),
        // Customers only: the Taluka or PIN code whose deactivation switched this account off (D-0214). Cleared when the account is reactivated.
        deactivatedByAreaId: nullable('objectId'),
        // Staff invited by e-mail start as PENDING_ACTIVATION with no password; the activation link sets it (D-0188).
        activatedAt: nullable('date'),
        // A deleted staff account: identifying data erased, the row kept as an archival identity (D-0265).
        deletedAt: nullable('date'),
      },
    },
  },
  indexes: [
    { key: { emailKey: 1 }, options: { name: 'uniq_emailKey', unique: true, partialFilterExpression: { emailKey: { $type: 'string' } } } },
    {
      key: { mobileKey: 1 },
      options: { name: 'uniq_mobileKey', unique: true, partialFilterExpression: { mobileKey: { $type: 'string' } } },
    },
    {
      key: { managementRole: 1 },
      options: { name: 'uniq_single_super_admin', unique: true, partialFilterExpression: { managementRole: 'SUPER_ADMIN' } },
    },
    { key: { principalType: 1, accountStatus: 1, createdAt: 1 }, options: { name: 'queue_principal_status_created' } },
    {
      key: { deactivatedByAreaId: 1 },
      options: { name: 'by_deactivating_area', partialFilterExpression: { deactivatedByAreaId: { $type: 'objectId' } } },
    },
  ],
});
