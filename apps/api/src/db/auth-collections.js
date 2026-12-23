// Collections behind login, sessions, MFA, public-account tokens, the shared rate limiter, the email queue and the
// bank-number reservations. Names follow Blueprint 5.2 where it names one (authSessions, emailVerificationTokens); the rest
// are new and recorded in DECISIONS (D-0088).
const bson = (type, extra = {}) => ({ bsonType: type, ...extra });
const nullable = (type, extra = {}) => ({ bsonType: [type, 'null'], ...extra });
const spec = (name, required, properties, indexes) =>
  Object.freeze({ name, validator: { $jsonSchema: { bsonType: 'object', required, properties } }, indexes });

// One row per signed-in device. Access and refresh tokens are stored as SHA-256 hashes only. Revoked rows stay (immutable) until purgeAt.
export const authSessionsSpec = spec(
  'authSessions',
  ['userId', 'principalType', 'channel', 'accessHash', 'accessExpiresAt', 'createdAt', 'idleExpiresAt', 'absoluteExpiresAt', 'purgeAt'],
  {
    userId: bson('objectId'),
    principalType: { enum: ['CUSTOMER', 'MANAGEMENT'] },
    channel: { enum: ['ADMIN_WEB', 'MOBILE'] },
    accessHash: bson('string', { minLength: 64, maxLength: 64 }),
    accessExpiresAt: bson('date'),
    refreshHash: nullable('string'),
    previousRefreshHash: nullable('string'),
    familyId: bson('string'),
    authVersion: bson('int'),
    deviceName: nullable('string', { maxLength: 100 }),
    createdAt: bson('date'),
    lastSeenAt: nullable('date'),
    idleExpiresAt: bson('date'),
    absoluteExpiresAt: bson('date'),
    mfaVerifiedAt: nullable('date'),
    recentAuthAt: bson('date'),
    activationOnly: bson('bool'),
    revokedAt: nullable('date'),
    revokedReason: nullable('string'),
    purgeAt: bson('date'),
  },
  [
    { key: { accessHash: 1 }, options: { name: 'uniq_accessHash', unique: true } },
    {
      key: { refreshHash: 1 },
      options: { name: 'uniq_refreshHash', unique: true, partialFilterExpression: { refreshHash: { $type: 'string' } } },
    },
    {
      key: { previousRefreshHash: 1 },
      options: { name: 'previousRefreshHash', partialFilterExpression: { previousRefreshHash: { $type: 'string' } } },
    },
    { key: { userId: 1, revokedAt: 1 }, options: { name: 'user_revoked' } },
    { key: { purgeAt: 1 }, options: { name: 'ttl_purgeAt', expireAfterSeconds: 0 } },
  ],
);

const tokenSpec = (name) =>
  spec(
    name,
    ['userId', 'tokenHash', 'expiresAt', 'createdAt', 'purgeAt'],
    {
      userId: bson('objectId'),
      tokenHash: bson('string', { minLength: 64, maxLength: 64 }),
      expiresAt: bson('date'),
      usedAt: nullable('date'),
      createdAt: bson('date'),
      purgeAt: bson('date'),
    },
    [
      { key: { tokenHash: 1 }, options: { name: 'uniq_tokenHash', unique: true } },
      { key: { userId: 1 }, options: { name: 'userId' } },
      { key: { purgeAt: 1 }, options: { name: 'ttl_purgeAt', expireAfterSeconds: 0 } },
    ],
  );
export const emailVerificationTokensSpec = tokenSpec('emailVerificationTokens');
export const passwordResetTokensSpec = tokenSpec('passwordResetTokens');

// Management MFA. The TOTP seed is stored sealed (AES-256-GCM); recovery codes are stored as Argon2id hashes.
export const mfaFactorsSpec = spec(
  'mfaFactors',
  ['userId', 'type', 'status', 'secretSealed', 'lastAcceptedStep', 'createdAt'],
  {
    userId: bson('objectId'),
    type: { enum: ['TOTP'] },
    status: { enum: ['PENDING', 'ACTIVE'] },
    secretSealed: bson('string'),
    lastAcceptedStep: { bsonType: ['int', 'long'] },
    createdAt: bson('date'),
    confirmedAt: nullable('date'),
  },
  [{ key: { userId: 1 }, options: { name: 'uniq_userId', unique: true } }],
);
export const mfaRecoveryCodesSpec = spec(
  'mfaRecoveryCodes',
  ['userId', 'codeHash', 'createdAt'],
  { userId: bson('objectId'), codeHash: bson('string'), usedAt: nullable('date'), createdAt: bson('date') },
  [{ key: { userId: 1 }, options: { name: 'userId' } }],
);
export const mfaChallengesSpec = spec(
  'mfaChallenges',
  ['userId', 'expiresAt', 'attempts', 'createdAt'],
  {
    userId: bson('objectId'),
    deviceName: nullable('string'),
    expiresAt: bson('date'),
    attempts: bson('int'),
    usedAt: nullable('date'),
    createdAt: bson('date'),
  },
  [{ key: { expiresAt: 1 }, options: { name: 'ttl_expiresAt', expireAfterSeconds: 3600 } }],
);

// One-time claim of the only Super Admin account: created by an operator with database access, handed over out of band.
export const activationClaimsSpec = spec(
  'activationClaims',
  ['tokenHash', 'emailKey', 'expiresAt', 'createdAt'],
  {
    tokenHash: bson('string', { minLength: 64, maxLength: 64 }),
    emailKey: bson('string'),
    expiresAt: bson('date'),
    usedAt: nullable('date'),
    createdAt: bson('date'),
    // Staff invitations (D-0188) and staff password-reset links (D-0189). The one-time Super Admin claim has none of these: no purpose means BOOTSTRAP.
    purpose: { enum: ['BOOTSTRAP', 'STAFF_INVITE', 'STAFF_RESET'] },
    userId: bson('objectId'),
    issuedBy: nullable('objectId'),
    revokedReason: nullable('string'),
  },
  [
    { key: { tokenHash: 1 }, options: { name: 'uniq_tokenHash', unique: true } },
    { key: { expiresAt: 1 }, options: { name: 'ttl_expiresAt', expireAfterSeconds: 86400 } },
    // Finds the live link of one person; rows without a userId (the bootstrap claim) are not in it.
    {
      key: { userId: 1, usedAt: 1 },
      options: { name: 'by_userId_usedAt', partialFilterExpression: { userId: { $type: 'objectId' } } },
    },
  ],
);

// Shared fixed-window counters and cooldowns for the public routes (D-0090). Window aligned to the clock, so a lingering
// expired row is harmless; TTL only keeps the collection small (it runs about once a minute).
export const rateLimitCountersSpec = spec(
  'rateLimitCounters',
  ['count', 'expireAt'],
  { count: bson('int'), until: nullable('date'), expireAt: bson('date') },
  [{ key: { expireAt: 1 }, options: { name: 'ttl_expireAt', expireAfterSeconds: 0 } }],
);

// Outgoing email queue. `payload` holds the one-time link while the message waits and is removed when it is sent.
export const emailOutboxSpec = spec(
  'emailOutbox',
  ['to', 'template', 'locale', 'status', 'attempts', 'nextAttemptAt', 'createdAt', 'purgeAt'],
  {
    to: bson('string', { maxLength: 254 }),
    template: bson('string'),
    locale: { enum: ['en', 'hi'] },
    payload: nullable('object'),
    dedupeKey: bson('string', { maxLength: 200 }),
    status: { enum: ['PENDING', 'SENDING', 'SENT', 'FAILED'] },
    attempts: bson('int'),
    nextAttemptAt: bson('date'),
    lockedUntil: nullable('date'),
    createdAt: bson('date'),
    sentAt: nullable('date'),
    lastError: nullable('string', { maxLength: 300 }),
    purgeAt: bson('date'),
  },
  [
    { key: { status: 1, nextAttemptAt: 1 }, options: { name: 'queue_status_next' } },
    {
      key: { dedupeKey: 1 },
      options: { name: 'uniq_dedupeKey', unique: true, partialFilterExpression: { dedupeKey: { $type: 'string' } } },
    },
    { key: { purgeAt: 1 }, options: { name: 'ttl_purgeAt', expireAfterSeconds: 0 } },
  ],
);

// Bank transaction numbers already used on counter cash (D-0083). `_id` is the number's key, so the primary key is the unique
// index; a number stays reserved after it is replaced on its entry. No TTL: these are financial evidence.
export const bankNumberReservationsSpec = spec(
  'bankNumberReservations',
  ['_id', 'cashCollectionId', 'reservedAt', 'reservedBy'],
  {
    _id: bson('string'),
    cashCollectionId: bson('objectId'),
    reservedAt: bson('date'),
    reservedBy: bson('objectId'),
    replacedAt: nullable('date'),
  },
  [{ key: { cashCollectionId: 1 }, options: { name: 'cashCollectionId' } }],
);

// Cash collection requests (Blueprint 5.3.10): counter cash entered by the Super Admin and cash collected by the Marketing team
// (services/cash-service.js; D-0281, D-0336). Unknown fields are allowed.
export const cashCollectionRequestsSpec = spec(
  'cashCollectionRequests',
  ['status', 'amountPaise', 'approvalMode', 'reconciliationStatus', 'version', 'createdAt'],
  {
    status: bson('string'),
    amountPaise: { bsonType: ['int', 'long'], minimum: 1 },
    approvalMode: { enum: ['APPROVER_REQUIRED', 'WAIVED_SUPER_ADMIN_COUNTER'] },
    reconciliationStatus: { enum: ['NOT_APPLICABLE', 'AWAITING_BANK_NUMBER', 'BANK_NUMBER_RECORDED'] },
    bankTransactionNumber: nullable('string', { maxLength: 64 }),
    bankNumberRecordedAt: nullable('date'),
    bankNumberRecordedBy: nullable('objectId'),
    version: bson('int', { minimum: 1 }),
    createdAt: bson('date'),
    orderId: bson('objectId'),
    orderNumber: bson('string'),
    customerId: bson('objectId'),
    customerName: bson('string'),
    onboardedBy: nullable('objectId'),
    pinCodeId: nullable('objectId'),
    receiptReference: bson('string', { maxLength: 60 }),
    note: nullable('string', { maxLength: 500 }),
    collectedAt: bson('date'),
    collectedBy: bson('object'),
    customerConfirmedAt: nullable('date'),
    customerComment: nullable('string', { maxLength: 300 }),
    rejectionReason: nullable('string', { maxLength: 500 }),
    updatedAt: bson('date'),
  },
  [
    { key: { status: 1, createdAt: 1 }, options: { name: 'status_created' } },
    { key: { createdAt: -1, _id: -1 }, options: { name: 'by_newest' } },
    { key: { orderId: 1 }, options: { name: 'by_order' } },
    { key: { reconciliationStatus: 1, createdAt: 1 }, options: { name: 'reconciliation_created' } },
  ],
);

export const AUTH_SPECS = Object.freeze([
  authSessionsSpec,
  emailVerificationTokensSpec,
  passwordResetTokensSpec,
  mfaFactorsSpec,
  mfaRecoveryCodesSpec,
  mfaChallengesSpec,
  activationClaimsSpec,
  rateLimitCountersSpec,
  emailOutboxSpec,
  bankNumberReservationsSpec,
  cashCollectionRequestsSpec,
]);
