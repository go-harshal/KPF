// Pure checks for a coupon (D-0121; PRD 15.2). No default is invented: every value arrives in the request, and publishing is blocked with
// every missing or wrong item listed. A percentage is in basis points (1000 = 10%), a fixed amount is in paise.
import { ObjectId } from 'mongodb';
import { couponApply } from '@kpf/shared';

const { STACKING_POLICIES } = couponApply;

// A free item has no value of its own: it is the price of what is given.
export const TYPES_WITH_VALUE = Object.freeze({ PERCENTAGE: 10000, FIXED_AMOUNT: Infinity, PRODUCT_SPECIFIC: 10000, BUNDLE: 10000 });
export const PUBLISHABLE_TYPES = Object.freeze([...Object.keys(TYPES_WITH_VALUE), 'FREE_ITEM']);
export const MAX_FREE_QUANTITY = 1000;
const CUSTOMER_TYPES = ['TRADER', 'RESTAURANT', 'SHOP_OWNER', 'CUSTOMER'];
const ALL_TYPES = ['PERCENTAGE', 'FIXED_AMOUNT', 'PRODUCT_SPECIFIC', 'BUNDLE', 'FREE_ITEM', 'DELIVERY_DISCOUNT'];
const oid = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);
const isInt = (v, min = 1) => Number.isInteger(v) && v >= min && v <= Number.MAX_SAFE_INTEGER;
const date = (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(v)) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
const bad = (field, reason) => ({ ok: false, field, reason });

function ids(list, field, max) {
  if (!Array.isArray(list) || list.length > max) return bad(field, 'LIST_NOT_VALID');
  const out = [];
  for (const [n, v] of list.entries()) {
    const o = oid(v);
    if (!o) return bad(`${field}[${n}]`, 'ID_NOT_VALID');
    if (out.some((x) => x.equals(o))) return bad(`${field}[${n}]`, 'DUPLICATE');
    out.push(o);
  }
  return { ok: true, value: out };
}

/** Checks the fields that are present (a draft may be incomplete). Returns { ok, value } with a clean partial document, or { ok:false, field, reason }. */
export function checkCouponFields(body) {
  const out = {};
  if (body.minimumQuantity !== undefined) return bad('minimumQuantity', 'MINIMUMS_NOT_USED');
  if (body.minimumOrderPaise !== undefined) return bad('minimumOrderPaise', 'MINIMUMS_NOT_USED');
  if (body.name !== undefined) {
    const n = body.name;
    const okText = (t) => typeof t === 'string' && t.trim().length >= 1 && t.trim().length <= 200;
    if (!n || typeof n !== 'object' || !okText(n.en) || !okText(n.hi)) return bad('name', 'NAME_BOTH_LANGUAGES');
    out.name = { en: n.en.trim(), hi: n.hi.trim() };
  }
  if (body.code !== undefined) {
    const c = typeof body.code === 'string' ? body.code.trim().toUpperCase() : null;
    if (!c || !/^[A-Z0-9_-]{3,30}$/.test(c)) return bad('code', 'CODE_FORMAT');
    out.code = c;
  }
  if (body.discountType !== undefined) {
    if (!ALL_TYPES.includes(body.discountType)) return bad('discountType', 'TYPE_NOT_VALID');
    out.discountType = body.discountType;
  }
  if (body.discountValue !== undefined) {
    if (!isInt(body.discountValue)) return bad('discountValue', 'VALUE_NOT_VALID');
    out.discountValue = body.discountValue;
  }
  if (body.targeting !== undefined) {
    const t = body.targeting;
    if (!t || typeof t !== 'object' || Array.isArray(t)) return bad('targeting', 'TARGETING_NOT_VALID');
    const tg = { customerTypes: [], customerIds: [], pinCodeIds: [], districtIds: [], newUsersOnly: false };
    if (t.customerTypes !== undefined) {
      if (
        !Array.isArray(t.customerTypes) ||
        t.customerTypes.some((x) => !CUSTOMER_TYPES.includes(x)) ||
        new Set(t.customerTypes).size !== t.customerTypes.length
      )
        return bad('targeting.customerTypes', 'TYPE_NOT_VALID');
      tg.customerTypes = [...t.customerTypes];
    }
    for (const f of ['customerIds', 'pinCodeIds', 'districtIds']) {
      if (t[f] === undefined) continue;
      const r = ids(t[f], `targeting.${f}`, 200);
      if (!r.ok) return r;
      tg[f] = r.value;
    }
    if (t.newUsersOnly !== undefined) {
      if (typeof t.newUsersOnly !== 'boolean') return bad('targeting.newUsersOnly', 'MUST_BE_BOOLEAN');
      tg.newUsersOnly = t.newUsersOnly;
    }
    out.targeting = tg;
  }
  if (body.productIds !== undefined) {
    const r = ids(body.productIds, 'productIds', 100);
    if (!r.ok) return r;
    out.productIds = r.value;
  }
  if (body.categoryIds !== undefined) {
    const r = ids(body.categoryIds, 'categoryIds', 50);
    if (!r.ok) return r;
    out.categoryIds = r.value;
  }
  if (body.requiredProductIds !== undefined) {
    const x = ids(body.requiredProductIds, 'requiredProductIds', 20);
    if (!x.ok) return x;
    out.requiredProductIds = x.value;
  }
  if (body.freeQuantity !== undefined) {
    if (!isInt(body.freeQuantity) || body.freeQuantity > MAX_FREE_QUANTITY) return bad('freeQuantity', 'VALUE_NOT_VALID');
    out.freeQuantity = body.freeQuantity;
  }
  for (const f of ['validFrom', 'validUntil']) {
    if (body[f] === undefined) continue;
    const d = date(body[f]);
    if (!d) return bad(f, 'DATE_NOT_VALID');
    out[f] = d;
  }
  for (const f of ['usageLimit', 'perCustomerLimit', 'maxDiscountPaise']) {
    if (body[f] === undefined) continue;
    if (!isInt(body[f])) return bad(f, 'VALUE_NOT_VALID');
    out[f] = body[f];
  }
  if (body.stackingPolicy !== undefined) {
    if (!STACKING_POLICIES.includes(body.stackingPolicy)) return bad('stackingPolicy', 'STACKING_POLICY_NOT_VALID');
    out.stackingPolicy = body.stackingPolicy;
  }
  return { ok: true, value: out };
}

/** Whole-coupon checks that must pass before a draft may be published. Returns a list of { path, message }; empty means ready. */
export function publishBlockers(c, now) {
  const e = [];
  const need = (cond, path, message) => {
    if (!cond) e.push({ path, message });
  };
  need(c.name && c.name.en && c.name.hi, 'name', 'NAME_BOTH_LANGUAGES');
  need(PUBLISHABLE_TYPES.includes(c.discountType), 'discountType', 'TYPE_NOT_SUPPORTED_YET');
  if (Object.hasOwn(TYPES_WITH_VALUE, c.discountType)) {
    need(isInt(c.discountValue ?? 0), 'discountValue', 'VALUE_REQUIRED');
    if (isInt(c.discountValue ?? 0)) need(c.discountValue <= TYPES_WITH_VALUE[c.discountType], 'discountValue', 'VALUE_TOO_LARGE');
  }
  if (c.discountType === 'PRODUCT_SPECIFIC')
    need(c.productIds.length > 0 || (c.categoryIds?.length ?? 0) > 0, 'productIds', 'PRODUCTS_REQUIRED');
  const products = (c.productIds ?? []).map(String);
  const required = (c.requiredProductIds ?? []).map(String);
  if (c.discountType === 'BUNDLE') need(products.length >= 2, 'productIds', 'BUNDLE_NEEDS_TWO_PRODUCTS');
  if (c.discountType === 'FREE_ITEM') {
    need(products.length === 1, 'productIds', 'ONE_FREE_PRODUCT');
    need(required.length > 0, 'requiredProductIds', 'REQUIRED_PRODUCTS_NEEDED');
    need(!required.some((id) => products.includes(id)), 'requiredProductIds', 'SAME_AS_FREE_PRODUCT');
    need(isInt(c.freeQuantity ?? 0), 'freeQuantity', 'FREE_QUANTITY_REQUIRED');
  }
  if (c.discountType === 'BUNDLE' || c.discountType === 'FREE_ITEM')
    need((c.categoryIds?.length ?? 0) === 0, 'categoryIds', 'PRODUCTS_ONLY');
  need(c.validFrom instanceof Date, 'validFrom', 'START_REQUIRED');
  need(c.validUntil instanceof Date, 'validUntil', 'END_REQUIRED');
  if (c.validFrom && c.validUntil) need(c.validUntil > c.validFrom, 'validUntil', 'END_BEFORE_START');
  if (c.validUntil) need(c.validUntil > now, 'validUntil', 'ALREADY_ENDED');
  need(isInt(c.usageLimit ?? 0), 'usageLimit', 'TOTAL_CAP_REQUIRED');
  need(isInt(c.perCustomerLimit ?? 0), 'perCustomerLimit', 'PER_CUSTOMER_CAP_REQUIRED');
  need(isInt(c.maxDiscountPaise ?? 0), 'maxDiscountPaise', 'MAX_DISCOUNT_REQUIRED');
  need(typeof c.code === 'string' && c.code.length > 0, 'code', 'CODE_REQUIRED');
  need(STACKING_POLICIES.includes(c.stackingPolicy), 'stackingPolicy', 'STACKING_POLICY_REQUIRED');
  const t = c.targeting ?? {};
  need(
    (t.customerTypes?.length ?? 0) + (t.customerIds?.length ?? 0) + (t.pinCodeIds?.length ?? 0) + (t.districtIds?.length ?? 0) > 0 ||
      t.newUsersOnly === true,
    'targeting',
    'TARGETING_REQUIRED',
  );
  return e;
}

export const statusOf = (c, now) => (c.status === 'PUBLISHED' && c.validUntil && c.validUntil <= now ? 'EXPIRED' : c.status);

/**
 * Why a published coupon cannot be used by this customer right now (empty list = it can). Targeting dimensions are AND-ed (a coupon aimed at
 * a type and a PIN needs both); inside one dimension any match will do. A personal assignment makes the customer eligible whatever the
 * targeting says. Dates, status, the total cap and the per-customer cap always apply. (D-0122.)
 * ctx: { customerId, customerType, pinCodeId, districtId, assigned, isNewCustomer, usedByCustomer }
 */
export function eligibilityReasons(c, ctx, now) {
  const r = [];
  if (c.status !== 'PUBLISHED') return ['COUPON_NOT_AVAILABLE'];
  if (c.validFrom && c.validFrom > now) r.push('NOT_STARTED');
  if (c.validUntil && c.validUntil <= now) r.push('EXPIRED');
  if (!PUBLISHABLE_TYPES.includes(c.discountType)) r.push('TYPE_NOT_SUPPORTED_YET');
  if (Number(c.redeemedCount ?? 0) >= Number(c.usageLimit ?? 0)) r.push('TOTAL_CAP_REACHED');
  if (Number(ctx.usedByCustomer ?? 0) >= Number(c.perCustomerLimit ?? 0)) r.push('PER_CUSTOMER_CAP_REACHED');
  if (!ctx.assigned) {
    const t = c.targeting ?? {};
    const has = (list, id) => (list ?? []).some((x) => String(x) === String(id));
    if ((t.customerTypes ?? []).length > 0 && !(t.customerTypes ?? []).includes(ctx.customerType)) r.push('CUSTOMER_TYPE_NOT_TARGETED');
    if ((t.customerIds ?? []).length > 0 && !has(t.customerIds, ctx.customerId)) r.push('CUSTOMER_NOT_TARGETED');
    // PIN codes and districts are one "area" choice: being in any listed PIN code or district is enough (D-0284).
    const byPin = t.pinCodeIds ?? [];
    const byDistrict = t.districtIds ?? [];
    if (byPin.length + byDistrict.length > 0 && !has(byPin, ctx.pinCodeId) && !has(byDistrict, ctx.districtId)) r.push('PIN_NOT_TARGETED');
    if (t.newUsersOnly === true && !ctx.isNewCustomer) r.push('NEW_CUSTOMERS_ONLY');
  }
  return r;
}
