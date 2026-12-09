// onboardingHandoffs (D-0107): the single-use link and the short session that let a customer finish a Marketing-prepared draft.
// One document per draft. Issuing again after the link expired or was revoked REPLACES the secrets in the same document; the audit
// log keeps the history. Tokens are stored as SHA-256 hashes only; the link itself is shown to the staff member once.
const bson = (type, extra = {}) => ({ bsonType: type, ...extra });
const hash = bson(['string', 'null'], { minLength: 64, maxLength: 64 });

export const ONBOARDING_HANDOFFS = 'onboardingHandoffs';

export const onboardingHandoffsSpec = Object.freeze({
  name: ONBOARDING_HANDOFFS,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['draftUserId', 'issuedBy', 'issuedAt', 'expiresAt', 'tokenHash', 'issueCount'],
      properties: {
        draftUserId: bson('objectId'),
        issuedBy: bson('objectId'),
        issuedAt: bson('date'),
        expiresAt: bson('date'),
        tokenHash: hash,
        redeemedAt: bson(['date', 'null']),
        sessionHash: hash,
        sessionExpiresAt: bson(['date', 'null']),
        revokedAt: bson(['date', 'null']),
        revokedBy: bson(['objectId', 'null']),
        revokeReason: bson(['string', 'null'], { maxLength: 500 }),
        submittedAt: bson(['date', 'null']),
        // The email link for the address now on the draft. Cleared when the address changes.
        emailVerify: bson(['object', 'null'], {
          required: ['tokenHash', 'expiresAt', 'emailKey'],
          properties: { tokenHash: hash, expiresAt: bson('date'), emailKey: bson('string') },
        }),
        issueCount: bson('int', { minimum: 1 }),
      },
    },
  },
  indexes: [
    { key: { draftUserId: 1 }, options: { name: 'draft_unique', unique: true } },
    {
      key: { tokenHash: 1 },
      options: { name: 'uniq_tokenHash', unique: true, partialFilterExpression: { tokenHash: { $type: 'string' } } },
    },
    {
      key: { sessionHash: 1 },
      options: { name: 'uniq_sessionHash', unique: true, partialFilterExpression: { sessionHash: { $type: 'string' } } },
    },
    {
      key: { 'emailVerify.tokenHash': 1 },
      options: { name: 'uniq_emailVerifyHash', unique: true, partialFilterExpression: { 'emailVerify.tokenHash': { $type: 'string' } } },
    },
  ],
});
