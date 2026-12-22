// Inventory collections (D-0115; Blueprint 5.3.8). One central location. Quantities are stored as whole micro-units (1 unit = 1,000,000)
// in int64, so no binary floating point ever touches stock and a conditional decrement is exact. Movements are append-only.
const bson = (type, extra = {}) => ({ bsonType: type, ...extra });
const nullable = (type, extra = {}) => ({ bsonType: [type, 'null'], ...extra });
const spec = (name, required, properties, indexes) =>
  Object.freeze({ name, validator: { $jsonSchema: { bsonType: 'object', required, properties } }, indexes });

export const INVENTORY_LOCATIONS = 'inventoryLocations';
export const INVENTORY_BALANCES = 'inventoryBalances';
export const INVENTORY_MOVEMENTS = 'inventoryMovements';
export const STOCK_ADJUSTMENTS = 'stockAdjustments';
export const STOCK_COUNTS = 'stockCounts';
export const LOCATION_CODE = 'CENTRAL';
export const MOVEMENT_TYPES = Object.freeze([
  'OPENING_BALANCE',
  'RECEIPT',
  'SALE_ISSUE',
  'ADJUSTMENT_IN',
  'ADJUSTMENT_OUT',
  'WASTAGE',
  'STOCK_ISSUE',
  'COUNT_VARIANCE',
]);
export const ADJUSTMENT_STATUSES = Object.freeze(['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'POSTED']);

const actor = () => ({
  bsonType: 'object',
  required: ['id', 'role', 'fullName'],
  properties: { id: bson('string'), role: bson('string'), fullName: bson('string') },
});

export const inventoryLocationsSpec = spec(
  INVENTORY_LOCATIONS,
  ['code', 'name', 'address', 'validatedAt', 'validatedBy', 'version', 'createdAt', 'updatedAt'],
  {
    code: { enum: [LOCATION_CODE] },
    name: bson('string', { minLength: 1, maxLength: 150 }),
    address: bson('string', { minLength: 5, maxLength: 500 }),
    validatedAt: nullable('date'),
    validatedBy: { oneOf: [{ bsonType: 'null' }, actor()] },
    version: bson('int', { minimum: 1 }),
    createdAt: bson('date'),
    updatedAt: bson('date'),
  },
  [{ key: { code: 1 }, options: { name: 'uniq_code', unique: true } }],
);

export const inventoryBalancesSpec = spec(
  INVENTORY_BALANCES,
  ['locationCode', 'productId', 'variantId', 'unitCode', 'onHandMicro', 'version', 'updatedAt'],
  {
    locationCode: { enum: [LOCATION_CODE] },
    productId: bson('objectId'),
    variantId: nullable('objectId'),
    unitCode: bson('string'),
    // Never below zero: the validator is the last line of defence behind the conditional update.
    onHandMicro: bson('long', { minimum: 0 }),
    version: bson('int', { minimum: 1 }),
    updatedAt: bson('date'),
    // set when the low-stock alert went out for this stock line, cleared once stock is back above the threshold (D-0205)
    lowStockAlertedAt: nullable('date'),
  },
  [{ key: { locationCode: 1, productId: 1, variantId: 1 }, options: { name: 'uniq_location_product_variant', unique: true } }],
);

export const inventoryMovementsSpec = spec(
  INVENTORY_MOVEMENTS,
  ['locationCode', 'productId', 'variantId', 'unitCode', 'movementType', 'deltaMicro', 'balanceAfterMicro', 'postedAt', 'requestId'],
  {
    locationCode: { enum: [LOCATION_CODE] },
    productId: bson('objectId'),
    variantId: nullable('objectId'),
    unitCode: bson('string'),
    movementType: { enum: [...MOVEMENT_TYPES] },
    deltaMicro: bson('long'),
    balanceAfterMicro: bson('long', { minimum: 0 }),
    referenceType: nullable('string'),
    referenceId: nullable('string'),
    reason: nullable('string'),
    createdBy: { oneOf: [{ bsonType: 'null' }, actor()] },
    approvedBy: { oneOf: [{ bsonType: 'null' }, actor()] },
    postedAt: bson('date'),
    requestId: bson('string'),
  },
  [
    { key: { productId: 1, postedAt: -1, _id: -1 }, options: { name: 'by_product_time' } },
    { key: { postedAt: -1, _id: -1 }, options: { name: 'by_time' } },
    // Exactly-once stock issue per order line: the same sale can never be deducted twice.
    {
      key: { referenceType: 1, referenceId: 1, productId: 1, variantId: 1 },
      options: { name: 'uniq_sale_issue', unique: true, partialFilterExpression: { movementType: 'SALE_ISSUE' } },
    },
    // Opening stock is posted once per product and variant: a second opening balance would double the stock.
    {
      key: { productId: 1, variantId: 1 },
      options: { name: 'uniq_opening_balance', unique: true, partialFilterExpression: { movementType: 'OPENING_BALANCE' } },
    },
  ],
);

export const stockAdjustmentsSpec = spec(
  STOCK_ADJUSTMENTS,
  [
    'locationCode',
    'productId',
    'variantId',
    'unitCode',
    'deltaMicro',
    'reason',
    'evidenceAssetIds',
    'status',
    'createdBy',
    'version',
    'createdAt',
    'updatedAt',
  ],
  {
    locationCode: { enum: [LOCATION_CODE] },
    productId: bson('objectId'),
    variantId: nullable('objectId'),
    unitCode: bson('string'),
    deltaMicro: bson('long'),
    reason: bson('string', { minLength: 3, maxLength: 500 }),
    // absent on rows made before D-0287: an adjustment
    category: { enum: ['ADJUSTMENT', 'WASTAGE', 'STOCK_ISSUE'] },
    evidenceAssetIds: bson('array', { maxItems: 5, items: bson('objectId') }),
    status: { enum: [...ADJUSTMENT_STATUSES] },
    createdBy: actor(),
    approvedBy: { oneOf: [{ bsonType: 'null' }, actor()] },
    approvalNote: nullable('string'),
    postedAt: nullable('date'),
    version: bson('int', { minimum: 1 }),
    createdAt: bson('date'),
    updatedAt: bson('date'),
  },
  [
    { key: { status: 1, createdAt: -1, _id: -1 }, options: { name: 'by_status_time' } },
    { key: { createdAt: -1, _id: -1 }, options: { name: 'by_time' } },
  ],
);

export const STOCK_COUNT_STATUSES = Object.freeze(['DRAFT', 'SUBMITTED', 'RECONCILED', 'CANCELLED']);

// A stock count (D-0124): the quantities found on the shelf at a stated time. Reconciling compares each with what the system expected at
// that time and posts only the difference as COUNT_VARIANCE movements.
export const stockCountsSpec = spec(
  STOCK_COUNTS,
  ['locationCode', 'status', 'countedAt', 'lines', 'createdBy', 'version', 'createdAt', 'updatedAt'],
  {
    locationCode: { enum: [LOCATION_CODE] },
    status: { enum: [...STOCK_COUNT_STATUSES] },
    countedAt: bson('date'),
    lines: bson('array', {
      minItems: 1,
      maxItems: 200,
      items: {
        bsonType: 'object',
        required: ['productId', 'variantId', 'unitCode', 'countedMicro'],
        properties: {
          productId: bson('objectId'),
          variantId: nullable('objectId'),
          unitCode: bson('string'),
          countedMicro: bson('long', { minimum: 0 }),
          expectedMicro: bson('long', { minimum: 0 }),
          varianceMicro: bson('long'),
        },
      },
    }),
    createdBy: actor(),
    submittedBy: { oneOf: [{ bsonType: 'null' }, actor()] },
    submittedAt: nullable('date'),
    submitNote: nullable('string'),
    approvedBy: { oneOf: [{ bsonType: 'null' }, actor()] },
    reconciledAt: nullable('date'),
    reconcileNote: nullable('string'),
    version: bson('int', { minimum: 1 }),
    createdAt: bson('date'),
    updatedAt: bson('date'),
  },
  [
    { key: { status: 1, createdAt: -1, _id: -1 }, options: { name: 'by_status_time' } },
    { key: { createdAt: -1, _id: -1 }, options: { name: 'by_time' } },
  ],
);

export const INVENTORY_SPECS = Object.freeze([
  inventoryLocationsSpec,
  inventoryBalancesSpec,
  inventoryMovementsSpec,
  stockAdjustmentsSpec,
  stockCountsSpec,
]);
