// Restrictions placed on one staff member (D-0268). One row per user, keyed by the user's id; a row with no restrictions is kept so
// its version keeps counting.
export const USER_RESTRICTIONS = 'userPermissionOverrides';

export const userRestrictionsSpec = Object.freeze({
  name: USER_RESTRICTIONS,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['restrictions', 'version', 'updatedAt'],
      properties: {
        restrictions: {
          bsonType: 'array',
          maxItems: 60,
          items: {
            bsonType: 'object',
            required: ['area', 'access', 'setByRole'],
            properties: {
              area: { bsonType: 'string' },
              access: { enum: ['VIEW_ONLY', 'NONE'] },
              setById: { bsonType: 'string' },
              setByRole: { enum: ['SUPER_ADMIN', 'GENERAL_MANAGER'] },
              setAt: { bsonType: 'date' },
            },
          },
        },
        version: { bsonType: 'int', minimum: 1 },
        updatedAt: { bsonType: 'date' },
        updatedById: { bsonType: 'string' },
      },
    },
  },
  indexes: [],
});
