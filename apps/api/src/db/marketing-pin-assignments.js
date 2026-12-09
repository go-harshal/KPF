// marketingPinAssignments (Blueprint 5.3.5): which PIN-code places a Marketing user may work in, and for which period.
// One document per Marketing user (unique key), so there is never a question of which of two overlapping lists applies.
const bson = (type, extra = {}) => ({ bsonType: type, ...extra });

export const MARKETING_PIN_ASSIGNMENTS = 'marketingPinAssignments';

export const marketingPinAssignmentsSpec = Object.freeze({
  name: MARKETING_PIN_ASSIGNMENTS,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'marketingUserId',
        'pinCodeIds',
        'effectiveFrom',
        'effectiveTo',
        'assignedBy',
        'active',
        'version',
        'createdAt',
        'updatedAt',
      ],
      properties: {
        marketingUserId: bson('objectId'),
        pinCodeIds: bson('array', { minItems: 1, maxItems: 500, uniqueItems: true, items: bson('objectId') }),
        effectiveFrom: bson('date'),
        effectiveTo: bson(['date', 'null']),
        assignedBy: bson('objectId'),
        active: bson('bool'),
        version: bson('int', { minimum: 1 }),
        createdAt: bson('date'),
        updatedAt: bson('date'),
      },
    },
  },
  indexes: [
    { key: { marketingUserId: 1 }, options: { name: 'marketing_user_unique', unique: true } },
    // "who holds this PIN" (used when a place is deactivated, and for reports)
    { key: { pinCodeIds: 1 }, options: { name: 'by_pin' } },
  ],
});
