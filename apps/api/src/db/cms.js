// CMS content (D-0133; PRD 17.2, 9.4). One document per content key holds the working draft; every publish or restore writes a new,
// never-changed version row, so history and restore are exact. Rows are never deleted.
const bson = (type, extra = {}) => ({ bsonType: type, ...extra });
const nullable = (type, extra = {}) => ({ bsonType: [type, 'null'], ...extra });

export const CMS_DOCUMENTS = 'cmsDocuments';
export const CMS_VERSIONS = 'cmsVersions';
export const CMS_KEY_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const MAX_CMS_KEYS = 200;
export const MAX_CMS_TEXT = 50000;

const actor = () => ({
  bsonType: 'object',
  required: ['id', 'role', 'fullName'],
  properties: { id: bson('string'), role: bson('string'), fullName: bson('string') },
});
const content = () => ({
  bsonType: 'object',
  required: ['en', 'hi'],
  properties: { en: bson('string', { maxLength: MAX_CMS_TEXT }), hi: bson('string', { maxLength: MAX_CMS_TEXT }) },
});

export const cmsDocumentsSpec = Object.freeze({
  name: CMS_DOCUMENTS,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['key', 'draft', 'publishedCount', 'version', 'createdAt', 'updatedAt'],
      properties: {
        key: bson('string', { maxLength: 64 }),
        draft: {
          oneOf: [
            { bsonType: 'null' },
            {
              bsonType: 'object',
              required: ['content', 'updatedAt', 'updatedBy'],
              properties: { content: content(), updatedAt: bson('date'), updatedBy: actor() },
            },
          ],
        },
        publishedCount: bson('int', { minimum: 0 }),
        version: bson('int', { minimum: 1 }),
        createdAt: bson('date'),
        updatedAt: bson('date'),
      },
    },
  },
  indexes: [{ key: { key: 1 }, options: { name: 'uniq_key', unique: true } }],
});

export const cmsVersionsSpec = Object.freeze({
  name: CMS_VERSIONS,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['key', 'number', 'content', 'effectiveAt', 'publishedAt', 'publishedBy', 'createdAt'],
      properties: {
        key: bson('string', { maxLength: 64 }),
        number: bson('int', { minimum: 1 }),
        content: content(),
        effectiveAt: bson('date'),
        publishedAt: bson('date'),
        publishedBy: actor(),
        restoredFromId: nullable('objectId'),
        createdAt: bson('date'),
      },
    },
  },
  indexes: [
    { key: { key: 1, number: 1 }, options: { name: 'uniq_key_number', unique: true } },
    { key: { key: 1, effectiveAt: -1, number: -1 }, options: { name: 'by_key_effective' } },
  ],
});
export const CMS_SPECS = Object.freeze([cmsDocumentsSpec, cmsVersionsSpec]);
