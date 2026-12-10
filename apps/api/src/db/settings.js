// Business settings (D-0149). One row per setting key; only keys listed in services/settings-service.js exist. Changes are audited.
const bson = (type, extra = {}) => ({ bsonType: type, ...extra });

export const SETTINGS = 'settings';

export const settingsSpec = Object.freeze({
  name: SETTINGS,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['key', 'value', 'version', 'createdAt', 'updatedAt'],
      properties: {
        key: bson('string', { maxLength: 64 }),
        value: bson('object'),
        updatedBy: { bsonType: ['object', 'null'] },
        version: bson('int', { minimum: 1 }),
        createdAt: bson('date'),
        updatedAt: bson('date'),
      },
    },
  },
  indexes: [{ key: { key: 1 }, options: { name: 'uniq_key', unique: true } }],
});
export const SETTINGS_SPECS = Object.freeze([settingsSpec]);
