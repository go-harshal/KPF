// A customer's notification inbox (D-0138; contract NotificationResource). Rows are written by the in-app notifier (D-0204) from the
// wording and routing the Super Admin publishes; the inbox read service only reads them and marks them read.
const bson = (type, extra = {}) => ({ bsonType: type, ...extra });
const nullable = (type, extra = {}) => ({ bsonType: [type, 'null'], ...extra });
const text = () => ({
  bsonType: 'object',
  required: ['en', 'hi'],
  properties: { en: bson('string', { maxLength: 500 }), hi: bson('string', { maxLength: 500 }) },
});

export const NOTIFICATIONS = 'notifications';
export const NOTIFICATION_CHANNELS = Object.freeze(['IN_APP', 'PUSH', 'EMAIL']);

export const notificationsSpec = Object.freeze({
  name: NOTIFICATIONS,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['title', 'channel', 'readAt', 'createdAt'],
      // exactly one recipient: a customer or a staff member (D-0205)
      oneOf: [
        { required: ['customerUserId'], not: { required: ['staffUserId'] } },
        { required: ['staffUserId'], not: { required: ['customerUserId'] } },
      ],
      properties: {
        customerUserId: bson('objectId'),
        staffUserId: bson('objectId'),
        title: text(),
        body: { oneOf: [{ bsonType: 'null' }, text()] },
        channel: { enum: NOTIFICATION_CHANNELS },
        actionUrl: nullable('string', { maxLength: 300 }),
        event: bson('string', { maxLength: 64 }),
        // event:subject:version, so a repeated or replayed change never writes the same notice twice
        dedupeKey: bson('string', { maxLength: 200 }),
        readAt: nullable('date'),
        createdAt: bson('date'),
      },
    },
  },
  indexes: [
    { key: { customerUserId: 1, createdAt: -1, _id: -1 }, options: { name: 'by_customer_newest' } },
    {
      key: { customerUserId: 1, dedupeKey: 1 },
      options: {
        name: 'uniq_customer_dedupe',
        unique: true,
        partialFilterExpression: { dedupeKey: { $type: 'string' }, customerUserId: { $type: 'objectId' } },
      },
    },
    {
      key: { staffUserId: 1, createdAt: -1, _id: -1 },
      options: { name: 'by_staff_newest', partialFilterExpression: { staffUserId: { $type: 'objectId' } } },
    },
    {
      key: { staffUserId: 1, dedupeKey: 1 },
      options: {
        name: 'uniq_staff_dedupe',
        unique: true,
        partialFilterExpression: { dedupeKey: { $type: 'string' }, staffUserId: { $type: 'objectId' } },
      },
    },
  ],
});
export const NOTIFICATION_SPECS = Object.freeze([notificationsSpec]);
