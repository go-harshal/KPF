// Statutory grievances (D-0127; PRD 19 / Blueprint M24). A customer's complaint with its acknowledgement and redress clock. The text a
// customer wrote and the resolution are kept as written; nothing here is edited after the fact except through the three staff actions.
const bson = (type, extra = {}) => ({ bsonType: type, ...extra });
const nullable = (type, extra = {}) => ({ bsonType: [type, 'null'], ...extra });

export const GRIEVANCES = 'grievances';
export const GRIEVANCE_STATUSES = Object.freeze(['OPEN', 'ACKNOWLEDGED', 'RESOLVED']);
export const GRIEVANCE_NUMBER_PREFIX = 'KPF-GRV-';
export const MAX_ESCALATION_LEVEL = 3;
// The far-future date a closed grievance sorts on, so the "due first" list keeps open ones at the top.
export const NEVER_DUE = new Date(8.64e15);

const actor = () => ({
  bsonType: 'object',
  required: ['id', 'role', 'fullName'],
  properties: { id: bson('string'), role: bson('string'), fullName: bson('string') },
});

export const grievancesSpec = Object.freeze({
  name: GRIEVANCES,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'referenceNumber',
        'customerUserId',
        'title',
        'description',
        'category',
        'priority',
        'status',
        'escalationLevel',
        'ackDueAt',
        'resolveDueAt',
        'dueAt',
        'sortDueAt',
        'version',
        'createdAt',
        'updatedAt',
      ],
      properties: {
        referenceNumber: bson('string'),
        customerUserId: bson('objectId'),
        title: bson('string', { minLength: 5, maxLength: 160 }),
        description: bson('string', { minLength: 10, maxLength: 5000 }),
        category: bson('string', { minLength: 1, maxLength: 60 }),
        priority: { enum: ['LOW', 'NORMAL', 'HIGH', 'URGENT'] },
        orderId: nullable('objectId'),
        status: { enum: GRIEVANCE_STATUSES },
        escalationLevel: bson('int', { minimum: 1, maximum: MAX_ESCALATION_LEVEL }),
        escalations: bson('array', {
          maxItems: MAX_ESCALATION_LEVEL,
          items: {
            bsonType: 'object',
            required: ['level', 'reason', 'at', 'by'],
            properties: { level: bson('int'), reason: bson('string', { maxLength: 500 }), at: bson('date'), by: actor() },
          },
        }),
        ackDueAt: bson('date'),
        resolveDueAt: bson('date'),
        dueAt: nullable('date'),
        sortDueAt: bson('date'),
        acknowledgedAt: nullable('date'),
        acknowledgedBy: { oneOf: [{ bsonType: 'null' }, actor()] },
        acknowledgementNote: nullable('string', { maxLength: 500 }),
        complaintCopyIssuedAt: nullable('date'),
        resolution: nullable('string', { maxLength: 2000 }),
        resolvedAt: nullable('date'),
        resolvedBy: { oneOf: [{ bsonType: 'null' }, actor()] },
        version: bson('int', { minimum: 1 }),
        createdAt: bson('date'),
        updatedAt: bson('date'),
      },
    },
  },
  indexes: [
    { key: { referenceNumber: 1 }, options: { name: 'uniq_reference', unique: true } },
    { key: { customerUserId: 1, createdAt: -1, _id: -1 }, options: { name: 'by_customer_newest' } },
    { key: { customerUserId: 1, status: 1 }, options: { name: 'by_customer_status' } },
    { key: { sortDueAt: 1, _id: 1 }, options: { name: 'by_due' } },
  ],
});
