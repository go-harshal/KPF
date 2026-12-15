// Notification configuration (D-0184): message templates, which channels each event uses, and non-secret provider settings.
// Provider credentials are never stored here (they belong in the secret manager).
const bson = (type, extra = {}) => ({ bsonType: type, ...extra });

export const NOTIFICATION_TEMPLATES = 'notificationTemplates';
export const NOTIFICATION_CONFIG = 'notificationConfig';

export const notificationTemplatesSpec = Object.freeze({
  name: NOTIFICATION_TEMPLATES,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['key', 'channel', 'language', 'body', 'status', 'version', 'createdAt', 'updatedAt'],
      properties: {
        key: bson('string', { maxLength: 64 }),
        channel: bson('string', { enum: ['IN_APP', 'PUSH', 'EMAIL'] }),
        language: bson('string', { enum: ['en', 'hi'] }),
        subject: bson('string', { maxLength: 200 }),
        body: bson('string', { maxLength: 4000 }),
        status: bson('string', { enum: ['DRAFT', 'PUBLISHED'] }),
        // what is sent while a newer draft is being written; null until the first publish
        publishedSnapshot: { bsonType: ['object', 'null'] },
        updatedBy: { bsonType: ['object', 'null'] },
        version: bson('int', { minimum: 1 }),
        createdAt: bson('date'),
        updatedAt: bson('date'),
      },
    },
  },
  indexes: [{ key: { key: 1, channel: 1, language: 1 }, options: { name: 'uniq_event_channel_language', unique: true } }],
});

// One row for the routing table (_id 'ROUTING') and one per provider channel (_id 'PROVIDER:PUSH', 'PROVIDER:EMAIL').
export const notificationConfigSpec = Object.freeze({
  name: NOTIFICATION_CONFIG,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['_id', 'version', 'createdAt', 'updatedAt'],
      properties: {
        _id: bson('string', { maxLength: 32 }),
        routes: bson('array'),
        channel: bson('string', { enum: ['PUSH', 'EMAIL'] }),
        enabled: bson('bool'),
        senderIdRef: bson('string', { maxLength: 100 }),
        updatedBy: { bsonType: ['object', 'null'] },
        version: bson('int', { minimum: 1 }),
        createdAt: bson('date'),
        updatedAt: bson('date'),
      },
    },
  },
  indexes: [],
});
export const NOTIFICATION_CONFIG_SPECS = Object.freeze([notificationTemplatesSpec, notificationConfigSpec]);
