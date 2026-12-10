// A customer's notification inbox (D-0138; contract NotificationResource). Rows are written by the notification sender, which is not built
// yet (its wording and providers wait for the owner). The inbox only reads them and marks them read; it never writes new ones.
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
        readAt: nullable('date'),
        createdAt: bson('date'),
      },
    },
  },
  indexes: [{ key: { customerUserId: 1, createdAt: -1, _id: -1 }, options: { name: 'by_customer_newest' } }],
});
export const NOTIFICATION_SPECS = Object.freeze([notificationsSpec]);
