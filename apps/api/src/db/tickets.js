// Support tickets and their conversation (D-0130; PRD 18). Customer tickets are visible to their customer; staff-made tickets are internal.
// States are fixed. Timers and automatic moves run only from the targets and policy the Super Admin saves (PRD 18.3; D-0267, D-0278).
const bson = (type, extra = {}) => ({ bsonType: type, ...extra });
const nullable = (type, extra = {}) => ({ bsonType: [type, 'null'], ...extra });

export const TICKETS = 'tickets';
export const TICKET_MESSAGES = 'ticketMessages';
export const TICKET_STATUSES = Object.freeze(['NEW', 'ASSIGNED', 'ESCALATED', 'RESOLVED', 'REOPENED']);
export const OPEN_TICKET_STATUSES = Object.freeze(['NEW', 'ASSIGNED', 'ESCALATED', 'REOPENED']);
export const TICKET_PRIORITIES = Object.freeze(['LOW', 'NORMAL', 'HIGH', 'URGENT']);
export const MAX_TICKET_MESSAGES = 500;

const attachments = () => bson('array', { maxItems: 5, items: bson('objectId') });

const actor = () => ({
  bsonType: 'object',
  required: ['id', 'role', 'fullName'],
  properties: { id: bson('string'), role: bson('string'), fullName: bson('string') },
});

export const ticketsSpec = Object.freeze({
  name: TICKETS,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'title',
        'description',
        'category',
        'priority',
        'status',
        'escalationLevel',
        'createdByType',
        'createdById',
        'messageCount',
        'version',
        'createdAt',
        'updatedAt',
      ],
      properties: {
        title: bson('string', { minLength: 5, maxLength: 160 }),
        description: bson('string', { minLength: 10, maxLength: 5000 }),
        category: bson('string', { minLength: 1, maxLength: 60 }),
        priority: { enum: TICKET_PRIORITIES },
        status: { enum: TICKET_STATUSES },
        escalationLevel: bson('int', { minimum: 1, maximum: 3 }),
        customerUserId: nullable('objectId'),
        orderId: nullable('objectId'),
        pinCodeId: nullable('objectId'),
        assignee: { oneOf: [{ bsonType: 'null' }, actor()] },
        createdByType: { enum: ['CUSTOMER', 'STAFF'] },
        createdById: bson('string'),
        messageCount: bson('int', { minimum: 0, maximum: MAX_TICKET_MESSAGES }),
        resolution: nullable('string', { maxLength: 1000 }),
        resolvedAt: nullable('date'),
        // when the ticket reached its present level, and when it was last reopened (D-0278)
        levelSince: bson('date'),
        reopenedAt: bson('date'),
        attachmentAssetIds: attachments(),
        // the working stage staff gave an open ticket (D-0328); a copy, so a later change to the list does not rewrite it
        stage: {
          oneOf: [
            { bsonType: 'null' },
            {
              bsonType: 'object',
              required: ['en', 'customerSees'],
              properties: { en: bson('string'), hi: bson('string'), customerSees: bson('bool') },
            },
          ],
        },
        version: bson('int', { minimum: 1 }),
        createdAt: bson('date'),
        updatedAt: bson('date'),
      },
    },
  },
  indexes: [
    { key: { createdAt: -1, _id: -1 }, options: { name: 'by_newest' } },
    { key: { customerUserId: 1, createdByType: 1, createdAt: -1, _id: -1 }, options: { name: 'by_customer_newest' } },
    { key: { createdById: 1, createdAt: -1, _id: -1 }, options: { name: 'by_creator_newest' } },
    { key: { 'assignee.id': 1, status: 1 }, options: { name: 'by_assignee_status' } },
    { key: { status: 1, createdAt: -1 }, options: { name: 'by_status_newest' } },
    { key: { attachmentAssetIds: 1 }, options: { name: 'by_attachment', sparse: true } },
  ],
});

export const ticketMessagesSpec = Object.freeze({
  name: TICKET_MESSAGES,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['ticketId', 'authorType', 'authorId', 'body', 'createdAt'],
      properties: {
        ticketId: bson('objectId'),
        authorType: { enum: ['CUSTOMER', 'STAFF'] },
        authorId: bson('string'),
        body: bson('string', { minLength: 1, maxLength: 5000 }),
        attachmentAssetIds: attachments(),
        createdAt: bson('date'),
      },
    },
  },
  indexes: [
    { key: { ticketId: 1, createdAt: 1, _id: 1 }, options: { name: 'by_ticket_time' } },
    { key: { attachmentAssetIds: 1 }, options: { name: 'by_attachment', sparse: true } },
  ],
});

export const TICKET_SPECS = Object.freeze([ticketsSpec, ticketMessagesSpec]);
