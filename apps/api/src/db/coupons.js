// Coupons, their personal assignments (D-0121) and their use on orders (D-0122; PRD 15; Blueprint 5.3.13).
const bson = (type, extra = {}) => ({ bsonType: type, ...extra });
const nullable = (type, extra = {}) => ({ bsonType: [type, 'null'], ...extra });
const spec = (name, required, properties, indexes) =>
  Object.freeze({ name, validator: { $jsonSchema: { bsonType: 'object', required, properties } }, indexes });

export const COUPONS = 'coupons';
export const COUPON_ASSIGNMENTS = 'couponAssignments';
export const DISCOUNT_TYPES = Object.freeze(['PERCENTAGE', 'FIXED_AMOUNT', 'PRODUCT_SPECIFIC', 'BUNDLE', 'FREE_ITEM', 'DELIVERY_DISCOUNT']);
export const COUPON_REDEMPTIONS = 'couponRedemptions';
export const COUPON_USAGE = 'couponUsage';
export const COUPON_STATUSES = Object.freeze(['DRAFT', 'PUBLISHED', 'PAUSED', 'EXPIRED', 'ARCHIVED']);

const actor = () => ({
  bsonType: 'object',
  required: ['id', 'role', 'fullName'],
  properties: { id: bson('string'), role: bson('string'), fullName: bson('string') },
});
const bilingual = () => ({
  bsonType: 'object',
  required: ['en', 'hi'],
  properties: { en: bson('string', { minLength: 1, maxLength: 200 }), hi: bson('string', { minLength: 1, maxLength: 200 }) },
});
const int = (min = 0) => nullable('number', { minimum: min });

export const couponsSpec = spec(
  COUPONS,
  [
    'name',
    'discountType',
    'targeting',
    'productIds',
    'status',
    'redeemedCount',
    'createdBy',
    'createdByRole',
    'version',
    'createdAt',
    'updatedAt',
  ],
  {
    name: bilingual(),
    code: nullable('string', { minLength: 3, maxLength: 30 }),
    discountType: { enum: [...DISCOUNT_TYPES] },
    discountValue: int(1),
    targeting: {
      bsonType: 'object',
      properties: {
        customerTypes: bson('array', { maxItems: 4, items: bson('string') }),
        customerIds: bson('array', { maxItems: 200, items: bson('objectId') }),
        pinCodeIds: bson('array', { maxItems: 200, items: bson('objectId') }),
        districtIds: bson('array', { maxItems: 200, items: bson('objectId') }),
        newUsersOnly: bson('bool'),
      },
    },
    productIds: bson('array', { maxItems: 100, items: bson('objectId') }),
    categoryIds: bson('array', { maxItems: 50, items: bson('objectId') }),
    requiredProductIds: bson('array', { maxItems: 20, items: bson('objectId') }),
    freeQuantity: int(1),
    validFrom: nullable('date'),
    validUntil: nullable('date'),
    usageLimit: int(1),
    perCustomerLimit: int(1),
    maxDiscountPaise: int(1),
    stackingPolicy: nullable('string', { maxLength: 100 }),
    status: { enum: ['DRAFT', 'PUBLISHED', 'PAUSED', 'ARCHIVED'] },
    redeemedCount: bson('number', { minimum: 0 }),
    createdBy: actor(),
    createdByRole: bson('string'),
    publishedAt: nullable('date'),
    version: bson('int', { minimum: 1 }),
    createdAt: bson('date'),
    updatedAt: bson('date'),
  },
  [
    { key: { code: 1 }, options: { name: 'uniq_code', unique: true, partialFilterExpression: { code: { $type: 'string' } } } },
    { key: { status: 1, createdAt: -1 }, options: { name: 'by_status_time' } },
    { key: { createdByRole: 1, createdAt: -1 }, options: { name: 'by_creator_role' } },
  ],
);

export const couponAssignmentsSpec = spec(
  COUPON_ASSIGNMENTS,
  ['couponId', 'customerUserId', 'status', 'assignedBy', 'assignedAt', 'version', 'updatedAt'],
  {
    couponId: bson('objectId'),
    customerUserId: bson('objectId'),
    status: { enum: ['ACTIVE', 'REVOKED', 'REDEEMED', 'EXPIRED'] },
    assignedBy: actor(),
    assignedAt: bson('date'),
    revokedAt: nullable('date'),
    revokedBy: { oneOf: [{ bsonType: 'null' }, actor()] },
    revokeReason: nullable('string', { maxLength: 500 }),
    version: bson('int', { minimum: 1 }),
    updatedAt: bson('date'),
  },
  [
    // One live assignment per coupon and customer: assigning twice cannot give two uses.
    {
      key: { couponId: 1, customerUserId: 1 },
      options: { name: 'uniq_active_assignment', unique: true, partialFilterExpression: { status: 'ACTIVE' } },
    },
    { key: { couponId: 1, assignedAt: -1 }, options: { name: 'by_coupon_time' } },
    { key: { customerUserId: 1, status: 1 }, options: { name: 'by_customer' } },
  ],
);

// One row per coupon on an order. HELD = counted against the caps while the order is unpaid; CONSUMED = the order was paid; RELEASED = the
// order was rejected or cancelled before payment, so the use is given back. (A paid order that is later cancelled or refunded keeps its use:
// PRD 15.2.)
export const couponRedemptionsSpec = spec(
  COUPON_REDEMPTIONS,
  ['couponId', 'customerUserId', 'orderId', 'code', 'discountPaise', 'status', 'createdAt', 'updatedAt'],
  {
    couponId: bson('objectId'),
    customerUserId: bson('objectId'),
    orderId: bson('objectId'),
    code: bson('string'),
    discountPaise: bson(['int', 'long', 'double'], { minimum: 0 }),
    status: { enum: ['HELD', 'CONSUMED', 'RELEASED'] },
    createdAt: bson('date'),
    updatedAt: bson('date'),
  },
  [
    { key: { couponId: 1, orderId: 1 }, options: { name: 'uniq_coupon_order', unique: true } },
    { key: { orderId: 1 }, options: { name: 'by_order' } },
    { key: { customerUserId: 1, createdAt: -1 }, options: { name: 'by_customer_time' } },
  ],
);

// How many uses a customer has of a coupon (HELD + CONSUMED). One row per coupon and customer; the unique key and a conditional update are
// what stop two simultaneous orders from passing the per-customer cap.
export const couponUsageSpec = spec(
  COUPON_USAGE,
  ['couponId', 'customerUserId', 'count'],
  { couponId: bson('objectId'), customerUserId: bson('objectId'), count: bson(['int', 'long'], { minimum: 0 }) },
  [{ key: { couponId: 1, customerUserId: 1 }, options: { name: 'uniq_coupon_customer', unique: true } }],
);

export const COUPON_SPECS = Object.freeze([couponsSpec, couponAssignmentsSpec, couponRedemptionsSpec, couponUsageSpec]);
