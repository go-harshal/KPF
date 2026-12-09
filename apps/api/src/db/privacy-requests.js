// Data-protection requests of a customer (D-0128; PRD 19; DPDP Act 2023 data-principal rights). The platform records the request, the
// identity check, the clock and the outcome. It does NOT carry out the export, correction or erasure itself: that is staff work done
// under the retention rules counsel approves, and the outcome is recorded here.
const bson = (type, extra = {}) => ({ bsonType: type, ...extra });
const nullable = (type, extra = {}) => ({ bsonType: [type, 'null'], ...extra });

export const PRIVACY_REQUESTS = 'privacyRequests';
export const PRIVACY_REQUEST_TYPES = Object.freeze([
  'ACCESS',
  'CORRECTION',
  'COMPLETION_UPDATE',
  'ERASURE',
  'CONSENT_WITHDRAWAL',
  'NOMINATION',
]);
export const PRIVACY_REQUEST_STATUSES = Object.freeze([
  'RECEIVED',
  'IDENTITY_VERIFICATION',
  'IN_PROGRESS',
  'FULFILLED',
  'PARTIALLY_FULFILLED',
  'REJECTED',
  'WITHDRAWN',
]);
export const OPEN_PRIVACY_STATUSES = Object.freeze(['RECEIVED', 'IDENTITY_VERIFICATION', 'IN_PROGRESS']);
export const OPEN_PRIVACY_SORT_YEARS = 100;
export const CLOSED_SORT = new Date(8.64e15);

const actor = () => ({
  bsonType: 'object',
  required: ['id', 'role', 'fullName'],
  properties: { id: bson('string'), role: bson('string'), fullName: bson('string') },
});

export const privacyRequestsSpec = Object.freeze({
  name: PRIVACY_REQUESTS,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'customerUserId',
        'requestType',
        'status',
        'receivedAt',
        'legalHoldApplied',
        'sortDueAt',
        'version',
        'createdAt',
        'updatedAt',
      ],
      properties: {
        customerUserId: bson('objectId'),
        requestType: { enum: PRIVACY_REQUEST_TYPES },
        details: nullable('string', { maxLength: 2000 }),
        consentPurposeCodes: bson('array', { maxItems: 10, items: bson('string', { maxLength: 40 }) }),
        status: { enum: PRIVACY_REQUEST_STATUSES },
        receivedAt: bson('date'),
        dueAt: nullable('date'),
        sortDueAt: bson('date'),
        identityVerifiedAt: nullable('date'),
        identityVerifiedBy: { oneOf: [{ bsonType: 'null' }, actor()] },
        startedAt: nullable('date'),
        completedAt: nullable('date'),
        completedBy: { oneOf: [{ bsonType: 'null' }, actor()] },
        outcomeSummary: nullable('string', { maxLength: 1000 }),
        reason: nullable('string', { maxLength: 500 }),
        legalHoldApplied: bson('bool'),
        legalHoldReason: nullable('string', { maxLength: 500 }),
        version: bson('int', { minimum: 1 }),
        createdAt: bson('date'),
        updatedAt: bson('date'),
      },
    },
  },
  indexes: [
    { key: { customerUserId: 1, receivedAt: -1, _id: -1 }, options: { name: 'by_customer_newest' } },
    { key: { customerUserId: 1, requestType: 1, status: 1 }, options: { name: 'by_customer_type_status' } },
    { key: { sortDueAt: 1, _id: 1 }, options: { name: 'by_due' } },
    { key: { status: 1, sortDueAt: 1, _id: 1 }, options: { name: 'by_status_due' } },
  ],
});
