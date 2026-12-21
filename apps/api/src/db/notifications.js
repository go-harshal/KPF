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
      required: ['customerUserId', 'title', 'channel', 'readAt', 'createdAt'],
      properties: {
        customerUserId: bson('objectId'),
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
      options: { name: 'uniq_customer_dedupe', unique: true, partialFilterExpression: { dedupeKey: { $type: 'string' } } },
    },
  ],
});
export const NOTIFICATION_SPECS = Object.freeze([notificationsSpec]);
