// The further dimensions of the sales reports (PRD 16.2 and 16.4; D-0260, D-0309): product, variant, category, pricing class, customer,
// Taluka, District, the Marketing member who onboarded the customer and that member's reporting manager. Orders are the ones the report
// already counts (same filter). A product line carries its own amounts; category, Taluka and District are read from the product and the
// saved address as they are now; the pricing class is that of the price rule the line was priced with. One farm and no branches or
// warehouses, so those dimensions are not shown.
import { ObjectId } from 'mongodb';
import { CATEGORIES, PRICE_RULES, PRICING_CLASSES, PRODUCTS } from '../db/catalogue.js';
import { CUSTOMER_ADDRESSES, CUSTOMER_PROFILES } from '../db/customers.js';
import { USERS_COLLECTION } from '../db/users.js';

export const BREAKDOWN_MAX_ROWS = 500;

const num = (v) => (v === null || v === undefined ? 0 : Number(v));
const lineSums = {
  gross: { $sum: '$lines.lineTotalPaise' },
  discount: { $sum: { $ifNull: ['$lines.discountPaise', 0] } },
};
const orderSums = { orders: { $sum: 1 }, gross: { $sum: '$subtotalPaise' }, discount: { $sum: '$discountPaise' } };

// Largest first; past the limit the rest is added into one last row, so a sheet's rows still add up to the totals.
function rowsOf(dimension, groups) {
  const rows = [...groups.values()]
    .map((g) => ({
      dimension,
      key: g.key,
      ...(g.id ? { id: g.id } : {}),
      orders: g.orders,
      grossSalesPaise: g.gross,
      discountPaise: g.discount,
      netSalesPaise: g.gross - g.discount,
    }))
    .sort((a, b) => b.netSalesPaise - a.netSalesPaise || a.key.localeCompare(b.key));
  if (rows.length <= BREAKDOWN_MAX_ROWS) return rows;
  const rest = rows.slice(BREAKDOWN_MAX_ROWS - 1);
  const sum = (field) => rest.reduce((a, r) => a + r[field], 0);
  return [
    ...rows.slice(0, BREAKDOWN_MAX_ROWS - 1),
    {
      dimension,
      key: `Others (${rest.length})`,
      id: 'OTHERS',
      orders: sum('orders'),
      grossSalesPaise: sum('grossSalesPaise'),
      discountPaise: sum('discountPaise'),
      netSalesPaise: sum('netSalesPaise'),
    },
  ];
}

// Adds figures into the group for `id`; `key` is the name shown.
function add(groups, id, key, r) {
  const g = groups.get(id) ?? { id, key, orders: 0, gross: 0, discount: 0 };
  g.orders += r.orders;
  g.gross += num(r.gross);
  g.discount += num(r.discount);
  groups.set(id, g);
}

const byId = async (db, collection, ids, projection, field = '_id') =>
  new Map(
    (
      await db
        .collection(collection)
        .find({ [field]: { $in: ids.filter(Boolean) } }, { projection })
        .toArray()
    ).map((d) => [String(d[field]), d]),
  );

// Sales per category or pricing class: rows grouped by order and `_id.p` are regrouped by what `p` belongs to. The mapping is read
// once and handed to the database as two matching lists; asking the database to look it up for every order line made the yearly report
// several times slower (load test, D-0272). An order with two such lines is one order of the group.
async function byMapped(orders, perOrder, keys, values) {
  const valueOfLine = {
    $let: {
      vars: { i: { $indexOfArray: [{ $literal: keys }, '$_id.p'] } },
      in: { $cond: [{ $lt: ['$$i', 0] }, null, { $arrayElemAt: [{ $literal: values }, '$$i'] }] },
    },
  };
  return orders
    .aggregate([
      ...perOrder,
      { $group: { _id: { o: '$_id.o', c: valueOfLine }, gross: { $sum: '$gross' }, discount: { $sum: '$discount' } } },
      { $group: { _id: '$_id.c', orders: { $sum: 1 }, gross: { $sum: '$gross' }, discount: { $sum: '$discount' } } },
    ])
    .toArray();
}

async function byCategory(db, orders, perOrder, productRows) {
  const productIds = productRows.map((r) => r._id);
  const products = await byId(db, PRODUCTS, productIds, { categoryId: 1 });
  return byMapped(
    orders,
    perOrder,
    productIds,
    productIds.map((id) => products.get(String(id))?.categoryId ?? null),
  );
}

async function byPricingClass(db, orders, filter) {
  const perRule = [{ $match: filter }, { $unwind: '$lines' }, { $group: { _id: { o: '$_id', p: '$lines.priceRuleId' }, ...lineSums } }];
  const ruleIds = await orders.distinct('lines.priceRuleId', filter);
  const rules = await byId(
    db,
    PRICE_RULES,
    ruleIds.filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id)),
    { pricingClassId: 1 },
  );
  const classIds = ruleIds.map((id) => rules.get(String(id))?.pricingClassId ?? null);
  return byMapped(orders, perRule, ruleIds, classIds);
}

const byVariant = (orders, filter) =>
  orders
    .aggregate([
      { $match: filter },
      { $unwind: '$lines' },
      {
        $group: {
          _id: { o: '$_id', v: { $ifNull: ['$lines.variantId', null] } },
          product: { $first: '$lines.productName' },
          variant: { $first: '$lines.variantName' },
          ...lineSums,
        },
      },
      {
        $group: {
          _id: '$_id.v',
          product: { $first: '$product' },
          variant: { $first: '$variant' },
          orders: { $sum: 1 },
          gross: { $sum: '$gross' },
          discount: { $sum: '$discount' },
        },
      },
    ])
    .toArray();

export async function salesBreakdown(db, orders, filter) {
  // One row per order and product, so an order with two lines of a product is one order of it.
  const perOrder = [
    { $match: filter },
    { $unwind: '$lines' },
    { $group: { _id: { o: '$_id', p: '$lines.productId' }, name: { $first: '$lines.productName' }, ...lineSums } },
  ];
  const [productRows, customerRows, addressRows, onboarderRows] = await Promise.all([
    orders
      .aggregate([
        ...perOrder,
        {
          $group: {
            _id: '$_id.p',
            name: { $first: '$name' },
            orders: { $sum: 1 },
            gross: { $sum: '$gross' },
            discount: { $sum: '$discount' },
          },
        },
      ])
      .toArray(),
    orders.aggregate([{ $match: filter }, { $group: { _id: '$customerUserId', ...orderSums } }]).toArray(),
    orders.aggregate([{ $match: filter }, { $group: { _id: '$addressId', ...orderSums } }]).toArray(),
    orders.aggregate([{ $match: filter }, { $group: { _id: '$onboardedBy', ...orderSums } }]).toArray(),
  ]);
  const [categoryRows, variantRows, classRows] = await Promise.all([
    byCategory(db, orders, perOrder, productRows),
    byVariant(orders, filter),
    byPricingClass(db, orders, filter),
  ]);
  const classes = await byId(
    db,
    PRICING_CLASSES,
    classRows.map((r) => r._id),
    { name: 1 },
  );

  const [categories, profiles, addresses, onboarders] = await Promise.all([
    byId(
      db,
      CATEGORIES,
      categoryRows.map((r) => r._id),
      { name: 1 },
    ),
    byId(
      db,
      CUSTOMER_PROFILES,
      customerRows.map((r) => r._id),
      { userId: 1, fullName: 1, businessName: 1 },
      'userId',
    ),
    byId(
      db,
      CUSTOMER_ADDRESSES,
      addressRows.map((r) => r._id),
      { talukaName: 1, districtName: 1 },
    ),
    byId(
      db,
      USERS_COLLECTION,
      onboarderRows.map((r) => r._id),
      { fullName: 1, reportsToUserId: 1 },
    ),
  ]);
  const managers = await byId(
    db,
    USERS_COLLECTION,
    [...onboarders.values()].map((u) => u.reportsToUserId),
    { fullName: 1 },
  );

  const dims = Object.fromEntries(
    ['PRODUCT', 'VARIANT', 'CATEGORY', 'PRICING_CLASS', 'CUSTOMER', 'DISTRICT', 'TALUKA', 'MARKETING_MEMBER', 'MANAGER'].map((d) => [
      d,
      new Map(),
    ]),
  );
  // An empty key means "none": the screen and the spreadsheet say so in words.
  for (const r of productRows) add(dims.PRODUCT, String(r._id), r.name?.en ?? '', r);
  for (const r of variantRows) {
    const key = r._id ? [r.product?.en, r.variant?.en].filter(Boolean).join(' - ') : '';
    add(dims.VARIANT, String(r._id ?? 'NONE'), key, r);
  }
  for (const r of classRows) add(dims.PRICING_CLASS, String(r._id ?? 'NONE'), classes.get(String(r._id))?.name?.en ?? '', r);
  for (const r of categoryRows) add(dims.CATEGORY, String(r._id ?? 'NONE'), categories.get(String(r._id))?.name?.en ?? '', r);
  for (const r of customerRows) {
    const p = profiles.get(String(r._id));
    const key = p ? [p.businessName, p.fullName].filter(Boolean).join(' - ') : '';
    add(dims.CUSTOMER, String(r._id), key, r);
  }
  for (const r of addressRows) {
    const a = addresses.get(String(r._id));
    const district = a?.districtName ?? '';
    // Two Talukas may share a name in different Districts.
    const taluka = a?.talukaName ? [a.talukaName, district].filter(Boolean).join(', ') : '';
    add(dims.DISTRICT, district || 'NONE', district, r);
    add(dims.TALUKA, taluka || 'NONE', taluka, r);
  }
  for (const r of onboarderRows) {
    const member = onboarders.get(String(r._id));
    add(dims.MARKETING_MEMBER, member ? String(member._id) : 'NONE', member?.fullName ?? '', r);
    const manager = managers.get(String(member?.reportsToUserId));
    add(dims.MANAGER, manager ? String(manager._id) : 'NONE', manager?.fullName ?? '', r);
  }
  return Object.entries(dims).flatMap(([dimension, groups]) => rowsOf(dimension, groups));
}
