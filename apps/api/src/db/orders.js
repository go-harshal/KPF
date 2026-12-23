// Cart, quotes and orders (D-0116; Blueprint 5.3.9). Prices are whole paise, GST-inclusive. Quantities are exact decimal text with the
// same value in whole micro-units (int64). An order keeps a full snapshot of what was priced, so later catalogue changes never alter it.
import { orderRules } from '@kpf/shared';

const { ORDER_STATUSES } = orderRules;

const bson = (type, extra = {}) => ({ bsonType: type, ...extra });
const nullable = (type, extra = {}) => ({ bsonType: [type, 'null'], ...extra });
const spec = (name, required, properties, indexes) =>
  Object.freeze({ name, validator: { $jsonSchema: { bsonType: 'object', required, properties } }, indexes });
const paise = () => bson(['int', 'long', 'double'], { minimum: 0 });
const actor = () => ({
  bsonType: 'object',
  required: ['id', 'role', 'fullName'],
  properties: { id: bson('string'), role: bson('string'), fullName: bson('string') },
});
const TYPES = ['TRADER', 'RESTAURANT', 'SHOP_OWNER', 'CUSTOMER'];

export const CARTS = 'carts';
export const ORDER_QUOTES = 'orderQuotes';
export const ORDERS = 'orders';
export const COUNTERS = 'counters';
export const ORDER_NUMBER_PREFIX = 'KPF-ORD-';

const orderLine = () => ({
  bsonType: 'object',
  required: [
    'productId',
    'variantId',
    'quantity',
    'quantityMicro',
    'unitCode',
    'unitPricePaise',
    'lineTotalPaise',
    'gstRateBps',
    'gstIncludedPaise',
    'priceRuleId',
  ],
  properties: {
    productId: bson('objectId'),
    productName: bson('object'),
    variantId: nullable('objectId'),
    variantName: { oneOf: [{ bsonType: 'null' }, { bsonType: 'object' }] },
    quantity: bson('string'),
    quantityMicro: bson('long'),
    unitCode: bson('string'),
    unitPricePaise: paise(),
    lineTotalPaise: paise(),
    discountPaise: paise(),
    gstRateBps: nullable('int'),
    gstIncludedPaise: paise(),
    priceRuleId: bson('string'),
    priceRuleVersion: bson('int'),
  },
});

const appliedCoupons = () =>
  bson('array', {
    maxItems: 10,
    items: {
      bsonType: 'object',
      required: ['couponId', 'code', 'discountType', 'discountValue', 'productIds', 'stackingPolicy'],
      properties: {
        couponId: bson('objectId'),
        code: bson('string'),
        discountType: bson('string'),
        discountValue: bson(['int', 'long', 'double']),
        productIds: bson('array', { items: bson('string') }),
        categoryIds: bson('array', { items: bson('string') }),
        requiredProductIds: bson('array', { items: bson('string') }),
        freeQuantity: nullable('number'),
        maxDiscountPaise: nullable('number'),
        stackingPolicy: bson('string'),
        discountPaise: bson(['int', 'long', 'double'], { minimum: 0 }),
      },
    },
  });

export const cartsSpec = spec(
  CARTS,
  ['customerUserId', 'addressId', 'selectedCustomerType', 'lines', 'version', 'createdAt', 'updatedAt'],
  {
    customerUserId: bson('objectId'),
    addressId: bson('objectId'),
    selectedCustomerType: { enum: TYPES },
    lines: bson('array', {
      maxItems: 50,
      items: {
        bsonType: 'object',
        required: ['productId', 'variantId', 'quantity', 'unitCode'],
        properties: { productId: bson('objectId'), variantId: nullable('objectId'), quantity: bson('string'), unitCode: bson('string') },
      },
    }),
    couponCodes: bson('array', { maxItems: 5, items: bson('string') }),
    version: bson('int', { minimum: 1 }),
    createdAt: bson('date'),
    updatedAt: bson('date'),
  },
  [{ key: { customerUserId: 1 }, options: { name: 'uniq_customer', unique: true } }],
);

export const orderQuotesSpec = spec(
  ORDER_QUOTES,
  ['customerUserId', 'hash', 'addressId', 'selectedCustomerType', 'lines', 'totalPaise', 'expiresAt', 'usedAt', 'createdAt', 'purgeAt'],
  {
    customerUserId: bson('objectId'),
    hash: bson('string', { minLength: 64, maxLength: 64 }),
    addressId: bson('objectId'),
    selectedCustomerType: { enum: TYPES },
    lines: bson('array', { minItems: 1, maxItems: 50, items: orderLine() }),
    totalPaise: paise(),
    appliedCoupons: appliedCoupons(),
    expiresAt: bson('date'),
    usedAt: nullable('date'),
    orderId: nullable('objectId'),
    createdAt: bson('date'),
    purgeAt: bson('date'),
  },
  // A quote is only good for minutes; the row is kept a day so a late "place order" can say "expired" rather than "not found".
  [{ key: { purgeAt: 1 }, options: { name: 'ttl_purge', expireAfterSeconds: 0 } }],
);

export const ordersSpec = spec(
  ORDERS,
  [
    'orderNumber',
    'customerUserId',
    'addressId',
    'pinCodeId',
    'pinCode',
    'selectedCustomerType',
    'lines',
    'subtotalPaise',
    'discountPaise',
    'gstIncludedPaise',
    'totalPaise',
    'status',
    'acceptedTermsVersion',
    'quoteId',
    'statusHistory',
    'version',
    'createdAt',
    'updatedAt',
  ],
  {
    orderNumber: bson('string', { pattern: `^${ORDER_NUMBER_PREFIX}[0-9]{8,}$` }),
    customerUserId: bson('objectId'),
    onboardedBy: nullable('objectId'),
    addressId: bson('objectId'),
    pinCodeId: bson('objectId'),
    pinCode: bson('string', { pattern: '^[0-9]{6}$' }),
    selectedCustomerType: { enum: TYPES },
    lines: bson('array', { minItems: 1, maxItems: 50, items: orderLine() }),
    subtotalPaise: paise(),
    discountPaise: paise(),
    gstIncludedPaise: paise(),
    totalPaise: paise(),
    appliedCoupons: appliedCoupons(),
    status: { enum: [...ORDER_STATUSES] },
    paymentStatus: nullable('string'),
    acceptedTermsVersion: bson('string', { minLength: 1, maxLength: 50 }),
    quoteId: bson('objectId'),
    approvedBy: { oneOf: [{ bsonType: 'null' }, actor()] },
    approvedAt: nullable('date'),
    approvalNotes: nullable('string'),
    statusReason: nullable('string'),
    collectionDate: nullable('string'),
    requestedDate: nullable('string'),
    priceHash: nullable('string'),
    heldFrom: nullable('string'),
    pendingPrice: { oneOf: [{ bsonType: 'null' }, { bsonType: 'object' }] },
    statusHistory: bson('array', {
      maxItems: 60,
      items: {
        bsonType: 'object',
        required: ['status', 'at'],
        properties: {
          status: { enum: [...ORDER_STATUSES] },
          at: bson('date'),
          by: { oneOf: [{ bsonType: 'null' }, actor()] },
          note: nullable('string'),
        },
      },
    }),
    version: bson('int', { minimum: 1 }),
    createdAt: bson('date'),
    updatedAt: bson('date'),
  },
  [
    { key: { orderNumber: 1 }, options: { name: 'uniq_order_number', unique: true } },
    { key: { customerUserId: 1, createdAt: -1, _id: -1 }, options: { name: 'by_customer_time' } },
    { key: { status: 1, createdAt: -1, _id: -1 }, options: { name: 'by_status_time' } },
    { key: { pinCodeId: 1, createdAt: -1, _id: -1 }, options: { name: 'by_pin_time' } },
    { key: { onboardedBy: 1, createdAt: -1 }, options: { name: 'by_onboarder_time' } },
    // An order is placed from one quote, once.
    { key: { quoteId: 1 }, options: { name: 'uniq_quote', unique: true } },
  ],
);

export const countersSpec = spec(COUNTERS, ['seq'], { seq: bson(['int', 'long'], { minimum: 0 }) }, []);

export const ORDER_SPECS = Object.freeze([cartsSpec, orderQuotesSpec, ordersSpec, countersSpec]);
