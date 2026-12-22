// geoNodes: the location master (PRD 8.1): State, District, Taluka, Village/City and PIN code, one document per place, each
// pointing at its parent. Every level has its own Active/Inactive flag. Its level, code and parent never change after it is
// created, and a place that anything has ever used is never deleted (it can only be deactivated), so an address that was valid once
// always still names the same place. A switched-off place nothing has used can be removed, to correct a wrong entry (D-0305).
//
// THIS COLLECTION STARTS EMPTY. The owner has supplied no list of PIN codes the farm serves, so nothing is seeded (PRD 20.5:
// no placeholder PIN coverage). Places are added by a Super Admin through the API or by the import tool (apps/api/scripts).
//
// The unique key is (type, code): a PIN code appears once in the whole master. A PIN code that covers several villages must
// therefore be placed under ONE Village/City node of the business's choosing (see D-0103).
const bson = (type, extra = {}) => ({ bsonType: type, ...extra });

export const GEO_NODES = 'geoNodes';
export const GEO_TYPES = Object.freeze(['STATE', 'DISTRICT', 'TALUKA', 'VILLAGE_CITY', 'PIN_CODE']);

// The application checks every value before it gets here (packages/shared geo-rules.js); this validator is the second line.
const CODE_PATTERN = '^[A-Z0-9][A-Z0-9_-]{0,19}$';
const PIN_PATTERN = '^[1-9][0-9]{5}$';

export const geoNodesSpec = Object.freeze({
  name: GEO_NODES,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['type', 'code', 'parentId', 'nameEn', 'nameHi', 'active', 'sortOrder', 'version', 'createdAt', 'updatedAt'],
      properties: {
        type: { enum: GEO_TYPES },
        code: bson('string', { minLength: 1, maxLength: 20 }),
        parentId: { bsonType: ['objectId', 'null'] },
        nameEn: bson('string', { minLength: 1, maxLength: 150 }),
        nameHi: bson('string', { minLength: 1, maxLength: 150 }),
        active: bson('bool'),
        sortOrder: bson('int', { minimum: 0, maximum: 99999 }),
        version: bson('int', { minimum: 1 }),
        createdAt: bson('date'),
        updatedAt: bson('date'),
      },
      // A state has no parent; every other level has one; a PIN code is six digits that do not start with 0.
      anyOf: [
        { properties: { type: { enum: ['STATE'] }, parentId: bson('null'), code: bson('string', { pattern: CODE_PATTERN }) } },
        {
          properties: {
            type: { enum: ['DISTRICT', 'TALUKA', 'VILLAGE_CITY'] },
            parentId: bson('objectId'),
            code: bson('string', { pattern: CODE_PATTERN }),
          },
        },
        { properties: { type: { enum: ['PIN_CODE'] }, parentId: bson('objectId'), code: bson('string', { pattern: PIN_PATTERN }) } },
      ],
    },
  },
  indexes: [
    { key: { type: 1, code: 1 }, options: { name: 'type_code_unique', unique: true } },
    // The pickers the customer and the admin screens use: the children of one place, active ones first by the configured order.
    { key: { type: 1, parentId: 1, active: 1, sortOrder: 1, code: 1 }, options: { name: 'children_by_type' } },
    { key: { parentId: 1, sortOrder: 1, code: 1 }, options: { name: 'children' } },
    // The unfiltered admin list is paged in this order.
    { key: { sortOrder: 1, code: 1, type: 1 }, options: { name: 'list_order' } },
  ],
});
