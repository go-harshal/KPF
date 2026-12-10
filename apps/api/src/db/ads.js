// Advertisements (D-0132; PRD 17.1, 9.4). A banner shown below the header of the customer app. Stored states are DRAFT, PUBLISHED,
// PAUSED and ARCHIVED; SCHEDULED, ACTIVE and EXPIRED are worked out from the dates when the record is read. Rows are never deleted:
// "delete" is the Super Admin archive (PRD 9.4).
const bson = (type, extra = {}) => ({ bsonType: type, ...extra });
const nullable = (type, extra = {}) => ({ bsonType: [type, 'null'], ...extra });

export const ADS = 'advertisements';
export const AD_STATUSES = Object.freeze(['DRAFT', 'PUBLISHED', 'PAUSED', 'ARCHIVED']);
export const AD_DESTINATIONS = Object.freeze(['OFFER', 'PRODUCT', 'INTERNAL_PAGE']);

const bilingual = (max) => ({
  bsonType: 'object',
  required: ['en', 'hi'],
  properties: { en: bson('string', { minLength: 1, maxLength: max }), hi: bson('string', { minLength: 1, maxLength: max }) },
});
const actor = () => ({
  bsonType: 'object',
  required: ['id', 'role', 'fullName'],
  properties: { id: bson('string'), role: bson('string'), fullName: bson('string') },
});

export const adsSpec = Object.freeze({
  name: ADS,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['title', 'imageAssetId', 'targeting', 'cta', 'status', 'createdBy', 'version', 'createdAt', 'updatedAt'],
      properties: {
        title: bilingual(200),
        description: { oneOf: [{ bsonType: 'null' }, bilingual(5000)] },
        imageAssetId: bson('objectId'),
        targeting: {
          bsonType: 'object',
          properties: {
            customerTypes: bson('array', { maxItems: 4, items: bson('string') }),
            customerIds: bson('array', { maxItems: 200, items: bson('objectId') }),
            pinCodeIds: bson('array', { maxItems: 200, items: bson('objectId') }),
          },
        },
        startsAt: nullable('date'),
        endsAt: nullable('date'),
        cta: {
          bsonType: 'object',
          required: ['label', 'destinationType'],
          properties: {
            label: bilingual(100),
            destinationType: { enum: [...AD_DESTINATIONS] },
            destinationId: nullable('string', { maxLength: 100 }),
          },
        },
        status: { enum: [...AD_STATUSES] },
        createdBy: actor(),
        publishedAt: nullable('date'),
        version: bson('int', { minimum: 1 }),
        createdAt: bson('date'),
        updatedAt: bson('date'),
      },
    },
  },
  indexes: [
    { key: { status: 1, startsAt: 1, endsAt: 1 }, options: { name: 'by_status_window' } },
    { key: { createdAt: -1, _id: -1 }, options: { name: 'by_time' } },
  ],
});
export const AD_SPECS = Object.freeze([adsSpec]);
