// A customer's push-notification devices (D-0126; contract: DeviceResource). The push token is write-only: it is stored for the sender and
// never returned, logged or audited. tokenHash (SHA-256) is what makes a token unique across all customers.
const bson = (type, extra = {}) => ({ bsonType: type, ...extra });
const nullable = (type, extra = {}) => ({ bsonType: [type, 'null'], ...extra });

export const DEVICES = 'devices';
export const DEVICE_PLATFORMS = Object.freeze(['ANDROID', 'IOS']);

export const devicesSpec = Object.freeze({
  name: DEVICES,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['customerUserId', 'sessionId', 'platform', 'pushToken', 'tokenHash', 'registeredAt'],
      properties: {
        customerUserId: bson('objectId'),
        sessionId: bson('objectId'),
        platform: { enum: DEVICE_PLATFORMS },
        pushToken: bson('string', { minLength: 10, maxLength: 4096 }),
        tokenHash: bson('string', { minLength: 64, maxLength: 64 }),
        appVersion: nullable('string', { maxLength: 40 }),
        locale: nullable('string', { enum: ['en', 'hi', null] }),
        registeredAt: bson('date'),
        lastRotatedAt: nullable('date'),
      },
    },
  },
  indexes: [
    { key: { tokenHash: 1 }, options: { name: 'uniq_token', unique: true } },
    { key: { customerUserId: 1, registeredAt: -1 }, options: { name: 'by_customer' } },
    { key: { sessionId: 1 }, options: { name: 'by_session' } },
  ],
});
