// The catalogue masters (Blueprint 5.3.6, 5.3.7; D-0111): units of measure, pricing classes and categories. Products and
// variants are added to this file by the product slice. No prices and no tax codes are stored here: those are the owner's to enter.
const bson = (type, extra = {}) => ({ bsonType: type, ...extra });
const nullable = (type, extra = {}) => ({ bsonType: [type, 'null'], ...extra });
const bilingual = () => ({
  bsonType: 'object',
  required: ['en', 'hi'],
  properties: { en: bson('string', { minLength: 1, maxLength: 5000 }), hi: bson('string', { minLength: 1, maxLength: 5000 }) },
});
const spec = (name, required, properties, indexes) =>
  Object.freeze({ name, validator: { $jsonSchema: { bsonType: 'object', required, properties } }, indexes });

export const UNITS = 'unitsOfMeasure';
export const PRICING_CLASSES = 'pricingClasses';
export const CATEGORIES = 'categories';
export const CATEGORY_STATUSES = Object.freeze(['DRAFT', 'PUBLISHED', 'INACTIVE']);
// A change to a published product or category waits here until it is published, now or at `schedule.at` (PRD 9.4; D-0275).
const waiting = () => ({
  pending: nullable('object', {
    required: ['content', 'at', 'by'],
    properties: { content: bson('object'), at: bson('date'), by: bson('object'), restoredFrom: nullable('int') },
  }),
  schedule: nullable('object', { required: ['at', 'by'], properties: { at: bson('date'), by: bson('object') } }),
  scheduleProblems: nullable('object', { required: ['codes', 'at'], properties: { codes: bson('array'), at: bson('date') } }),
});
const bySchedule = { key: { 'schedule.at': 1 }, options: { name: 'by_schedule', sparse: true } };

export const unitsSpec = spec(
  UNITS,
  ['code', 'name', 'precision', 'isActive', 'version', 'createdAt', 'updatedAt'],
  {
    code: bson('string', { pattern: '^[A-Z0-9_]{1,20}$' }),
    name: bilingual(),
    // A unit is either a base unit (no base) or is defined once against a base unit that is itself a base unit.
    baseUnitCode: nullable('string', { pattern: '^[A-Z0-9_]{1,20}$' }),
    // Exact decimal text, kept as Decimal128 so no binary floating point ever touches a conversion.
    conversionFactor: nullable('decimal'),
    precision: bson('int', { minimum: 0, maximum: 6 }),
    isActive: bson('bool'),
    version: bson('int', { minimum: 1 }),
    createdAt: bson('date'),
    updatedAt: bson('date'),
  },
  [{ key: { code: 1 }, options: { name: 'uniq_code', unique: true } }],
);

export const pricingClassesSpec = spec(
  PRICING_CLASSES,
  ['code', 'name', 'status', 'version', 'createdAt', 'updatedAt'],
  {
    code: bson('string', { pattern: '^[A-Z0-9_-]{2,40}$' }),
    name: bilingual(),
    description: { oneOf: [{ bsonType: 'null' }, bilingual()] },
    status: { enum: ['ACTIVE', 'INACTIVE'] },
    version: bson('int', { minimum: 1 }),
    createdAt: bson('date'),
    updatedAt: bson('date'),
  },
  [{ key: { code: 1 }, options: { name: 'uniq_code', unique: true } }],
);

export const categoriesSpec = spec(
  CATEGORIES,
  ['code', 'name', 'status', 'sortOrder', 'version', 'createdAt', 'updatedAt'],
  {
    code: bson('string', { pattern: '^[A-Z0-9_-]{2,40}$' }),
    name: bilingual(),
    description: { oneOf: [{ bsonType: 'null' }, bilingual()] },
    parentId: nullable('objectId'),
    sortOrder: bson('int'),
    status: { enum: [...CATEGORY_STATUSES] },
    publishedAt: nullable('date'),
    ...waiting(),
    version: bson('int', { minimum: 1 }),
    createdAt: bson('date'),
    updatedAt: bson('date'),
  },
  [
    { key: { code: 1 }, options: { name: 'uniq_code', unique: true } },
    { key: { parentId: 1, status: 1, sortOrder: 1 }, options: { name: 'by_parent_status' } },
    bySchedule,
  ],
);

export const PRODUCTS = 'products';
export const PRODUCT_STATUSES = Object.freeze(['DRAFT', 'PUBLISHED', 'ARCHIVED']);
const optionalBilingual = () => ({ oneOf: [{ bsonType: 'null' }, bilingual()] });

// A product keeps its variants inside the same document (at most 30), each with its own stable id for the price rules to name.
// The tax code and the GST rate are optional while a product is a draft; publishing is blocked until both are entered.
export const productsSpec = spec(
  PRODUCTS,
  [
    'sku',
    'name',
    'categoryId',
    'unitId',
    'unitCode',
    'variants',
    'visibility',
    'status',
    'serviceability',
    'imageAssetIds',
    'version',
    'createdAt',
    'updatedAt',
  ],
  {
    sku: bson('string', { pattern: '^[A-Z0-9][A-Z0-9_-]{1,63}$' }),
    name: bilingual(),
    description: optionalBilingual(),
    storageInstructions: optionalBilingual(),
    qualityInformation: optionalBilingual(),
    categoryId: bson('objectId'),
    unitId: bson('objectId'),
    unitCode: bson('string', { pattern: '^[A-Z0-9_]{1,20}$' }),
    variants: bson('array', {
      maxItems: 30,
      items: {
        bsonType: 'object',
        required: ['_id', 'code', 'name', 'isActive'],
        properties: {
          _id: bson('objectId'),
          code: bson('string', { pattern: '^[A-Z0-9_-]{1,30}$' }),
          name: bilingual(),
          attributes: bson('object'),
          attributesHi: bson('object'),
          isActive: bson('bool'),
        },
      },
    }),
    visibility: { enum: ['VISIBLE', 'HIDDEN'] },
    // absent means yes; null can come back from an older version that had no such setting
    orderable: { bsonType: ['bool', 'null'] },
    status: { enum: [...PRODUCT_STATUSES] },
    serviceability: {
      bsonType: 'object',
      required: ['pinCodeIds', 'customerTypes'],
      properties: {
        pinCodeIds: bson('array', { maxItems: 500, items: bson('objectId') }),
        customerTypes: bson('array', { maxItems: 4, items: { enum: ['TRADER', 'RESTAURANT', 'SHOP_OWNER', 'CUSTOMER'] } }),
      },
    },
    imageAssetIds: bson('array', { maxItems: 8, items: bson('objectId') }),
    taxCode: nullable('string', { pattern: '^[0-9]{4,8}$' }),
    gstRateBps: nullable('int', { minimum: 0, maximum: 10000 }),
    publishedAt: nullable('date'),
    ...waiting(),
    version: bson('int', { minimum: 1 }),
    createdAt: bson('date'),
    updatedAt: bson('date'),
  },
  [
    { key: { sku: 1 }, options: { name: 'uniq_sku', unique: true } },
    bySchedule,
    { key: { status: 1, visibility: 1, categoryId: 1 }, options: { name: 'by_status_visibility_category' } },
    { key: { unitId: 1 }, options: { name: 'by_unit' } },
    // MongoDB cannot index two array fields in one compound index (error 171), so the Blueprint's one eligibility index is two.
    { key: { 'serviceability.pinCodeIds': 1 }, options: { name: 'by_eligible_pin' } },
    { key: { 'serviceability.customerTypes': 1 }, options: { name: 'by_eligible_type' } },
  ],
);

// What each product or category looked like every time it was published, for restoring an earlier version (PRD 9.4). Insert only.
export const CATALOGUE_VERSIONS = 'catalogueVersions';
export const catalogueVersionsSpec = spec(
  CATALOGUE_VERSIONS,
  ['targetType', 'targetId', 'number', 'content', 'via', 'createdAt'],
  {
    targetType: { enum: ['product', 'category'] },
    targetId: bson('objectId'),
    number: bson('int', { minimum: 1 }),
    content: bson('object'),
    publishedAt: nullable('date'),
    publishedBy: nullable('object'),
    // NOW and SCHEDULE are how it was published; EARLIER is what was live before versions were kept.
    via: { enum: ['NOW', 'SCHEDULE', 'EARLIER'] },
    restoredFrom: nullable('int'),
    createdAt: bson('date'),
  },
  [{ key: { targetType: 1, targetId: 1, number: -1 }, options: { name: 'uniq_target_number', unique: true } }],
);

export const PRICE_RULES = 'priceRules';
export const PRICE_HISTORY = 'priceHistory';
const paise = () => bson(['int', 'long'], { minimum: 1, maximum: 100000000 });

// A rule is stored DRAFT, PUBLISHED or CANCELLED; SCHEDULED, ACTIVE and EXPIRED are worked out from the clock (D-0113).
// Prices are whole paise, GST included. Quantities are exact decimal text. No price is ever defaulted.
export const priceRulesSpec = spec(
  PRICE_RULES,
  [
    'productId',
    'variantId',
    'customerType',
    'pinCodeId',
    'unitCode',
    'unitPricePaise',
    'quantitySlabs',
    'taxInclusive',
    'state',
    'effectiveFrom',
    'effectiveTo',
    'version',
    'createdBy',
    'createdAt',
    'updatedAt',
  ],
  {
    productId: bson('objectId'),
    variantId: nullable('objectId'),
    customerType: { enum: ['TRADER', 'RESTAURANT', 'SHOP_OWNER', 'CUSTOMER'] },
    pinCodeId: bson('objectId'),
    pricingClassId: nullable('objectId'),
    unitCode: bson('string', { pattern: '^[A-Z0-9_]{1,20}$' }),
    unitPricePaise: { bsonType: ['int', 'long', 'null'], minimum: 1, maximum: 100000000 },
    quantitySlabs: bson('array', {
      maxItems: 10,
      items: {
        bsonType: 'object',
        required: ['minimumQuantity', 'maximumQuantity', 'unitPricePaise'],
        properties: { minimumQuantity: bson('string'), maximumQuantity: nullable('string'), unitPricePaise: paise() },
      },
    }),
    taxInclusive: { enum: [true] },
    gstRateBps: nullable('int', { minimum: 0, maximum: 10000 }),
    state: { enum: ['DRAFT', 'PUBLISHED', 'CANCELLED'] },
    effectiveFrom: bson('date'),
    effectiveTo: nullable('date'),
    publishedAt: nullable('date'),
    publishedBy: nullable('objectId'),
    version: bson('int', { minimum: 1 }),
    createdBy: bson('objectId'),
    createdAt: bson('date'),
    updatedAt: bson('date'),
  },
  [
    {
      key: { productId: 1, customerType: 1, pinCodeId: 1, pricingClassId: 1, state: 1, effectiveFrom: 1 },
      options: { name: 'by_match_key' },
    },
    { key: { productId: 1, createdAt: 1, _id: 1 }, options: { name: 'by_product' } },
    { key: { pricingClassId: 1 }, options: { name: 'by_pricing_class' } },
  ],
);

// Append-only: this file and the price service only ever insert into it. `before` and `after` are full copies of the rule.
export const priceHistorySpec = spec(
  PRICE_HISTORY,
  ['ruleId', 'productId', 'action', 'after', 'changedBy', 'changedAt', 'requestId'],
  {
    ruleId: bson('objectId'),
    productId: bson('objectId'),
    action: { enum: ['CREATE', 'UPDATE', 'END_DATE_CHANGE', 'PUBLISH', 'CANCEL'] },
    before: { oneOf: [{ bsonType: 'null' }, bson('object')] },
    after: bson('object'),
    changedBy: bson('objectId'),
    changedAt: bson('date'),
    effectiveAt: nullable('date'),
    reason: nullable('string', { maxLength: 500 }),
    requestId: bson('string'),
  },
  [
    { key: { productId: 1, changedAt: -1, _id: -1 }, options: { name: 'by_product_time' } },
    { key: { ruleId: 1, changedAt: 1 }, options: { name: 'by_rule' } },
  ],
);

export const PRICE_CLASS_DEFAULTS = 'priceClassDefaults';
// The default pricing class of a customer type in a PIN code (D-0114). A customer account's own class wins over this.
export const priceClassDefaultsSpec = spec(
  PRICE_CLASS_DEFAULTS,
  ['pinCodeId', 'customerType', 'pricingClassId', 'createdAt', 'updatedAt'],
  {
    pinCodeId: bson('objectId'),
    customerType: { enum: ['TRADER', 'RESTAURANT', 'SHOP_OWNER', 'CUSTOMER'] },
    pricingClassId: bson('objectId'),
    createdAt: bson('date'),
    updatedAt: bson('date'),
  },
  [{ key: { pinCodeId: 1, customerType: 1 }, options: { name: 'uniq_pin_type', unique: true } }],
);

export const CATALOGUE_SPECS = Object.freeze([
  unitsSpec,
  pricingClassesSpec,
  categoriesSpec,
  productsSpec,
  catalogueVersionsSpec,
  priceRulesSpec,
  priceHistorySpec,
  priceClassDefaultsSpec,
]);
