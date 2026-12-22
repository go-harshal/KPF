// The offer (coupon) form: what the person typed -> the request body, and back.
// This mirrors the API's own field checks (apps/api/src/services/coupon-rules.js); the server still decides and lists everything that is
// missing when a draft is published. A draft may be incomplete, so a blank optional box is left out, never filled in. No discount, cap or
// date is ever invented. A percentage is typed as a percent and sent as basis points; money is typed in rupees and sent as paise.
import { bpsToPercent, percentToBps, bilingual } from './catalogue-form.js';
import { scheduleIso } from './content-rules.js';
import { istLocal, paiseToRupees, rupeesToPaise, CUSTOMER_TYPES } from './price-form.js';

export { CUSTOMER_TYPES };

/** The discount types that can be published. A delivery discount is left out: there is no delivery charge (D-0295). */
export const COUPON_TYPES = Object.freeze(['PERCENTAGE', 'FIXED_AMOUNT', 'PRODUCT_SPECIFIC', 'BUNDLE', 'FREE_ITEM']);
export const STACKING_POLICIES = Object.freeze(['STACKABLE', 'EXCLUSIVE']);
const HEX_ID = /^[0-9a-f]{24}$/;
const CODE = /^[A-Z0-9_-]{3,30}$/;
const trim = (v) => String(v ?? '').trim();
const percentTyped = (type) => type === 'PERCENTAGE' || type === 'PRODUCT_SPECIFIC' || type === 'BUNDLE';
/** Bundle and free-item offers name products one by one, never a category. */
export const productsOnly = (type) => type === 'BUNDLE' || type === 'FREE_ITEM';

export const emptyCoupon = () => ({
  nameEn: '',
  nameHi: '',
  code: '',
  discountType: '',
  value: '', // a percent for PERCENTAGE and PRODUCT_SPECIFIC, rupees for FIXED_AMOUNT
  customerTypes: [],
  pinCodeIds: [],
  districtIds: [],
  customerIds: [],
  newUsersOnly: false,
  productIds: [],
  categoryIds: [],
  requiredProductIds: [],
  freeQuantity: '',
  from: '',
  until: '',
  usageLimit: '',
  perCustomerLimit: '',
  maxDiscount: '',
  stackingPolicy: '',
});

/** A coupon as the API returned it -> the boxes of the form (an edit starts from exactly what is stored). */
export const couponToForm = (c) => ({
  nameEn: c.name?.en ?? '',
  nameHi: c.name?.hi ?? '',
  code: c.code ?? '',
  discountType: c.discountType ?? '',
  value: !Number.isInteger(c.discountValue)
    ? ''
    : percentTyped(c.discountType)
      ? bpsToPercent(c.discountValue)
      : c.discountType === 'FIXED_AMOUNT'
        ? paiseToRupees(c.discountValue)
        : '',
  customerTypes: [...(c.targeting?.customerTypes ?? [])],
  pinCodeIds: [...(c.targeting?.pinCodeIds ?? [])],
  districtIds: [...(c.targeting?.districtIds ?? [])],
  customerIds: [...(c.targeting?.customerIds ?? [])],
  newUsersOnly: c.targeting?.newUsersOnly === true,
  productIds: [...(c.productIds ?? [])],
  categoryIds: [...(c.categoryIds ?? [])],
  requiredProductIds: [...(c.requiredProductIds ?? [])],
  freeQuantity: Number.isInteger(c.freeQuantity) ? String(c.freeQuantity) : '',
  from: c.validFrom ? istLocal(c.validFrom) : '',
  until: c.validUntil ? istLocal(c.validUntil) : '',
  usageLimit: Number.isInteger(c.usageLimit) ? String(c.usageLimit) : '',
  perCustomerLimit: Number.isInteger(c.perCustomerLimit) ? String(c.perCustomerLimit) : '',
  maxDiscount: Number.isInteger(c.maxDiscountPaise) ? paiseToRupees(c.maxDiscountPaise) : '',
  stackingPolicy: c.stackingPolicy ?? '',
});

/**
 * A stored coupon as the whole request the PATCH wants (the contract's PATCH carries the whole coupon), with only the end time replaced.
 * Used to change the end time of a published coupon: everything else goes back exactly as it was read.
 */
export function couponWithNewEnd(c, untilLocal) {
  const until = scheduleIso(trim(untilLocal));
  const body = {
    name: { en: c.name?.en ?? '', hi: c.name?.hi ?? '' },
    discountType: c.discountType,
    targeting: {
      customerTypes: [...(c.targeting?.customerTypes ?? [])],
      customerIds: [...(c.targeting?.customerIds ?? [])],
      pinCodeIds: [...(c.targeting?.pinCodeIds ?? [])],
      districtIds: [...(c.targeting?.districtIds ?? [])],
      newUsersOnly: c.targeting?.newUsersOnly === true,
    },
    productIds: [...(c.productIds ?? [])],
    categoryIds: [...(c.categoryIds ?? [])],
    validUntil: until ?? trim(untilLocal),
  };
  if (c.requiredProductIds) body.requiredProductIds = [...c.requiredProductIds];
  if (c.freeQuantity !== undefined && c.freeQuantity !== null) body.freeQuantity = c.freeQuantity;
  for (const f of ['code', 'discountValue', 'validFrom', 'usageLimit', 'perCustomerLimit', 'maxDiscountPaise', 'stackingPolicy'])
    if (c[f] !== undefined && c[f] !== null) body[f] = c[f];
  return body;
}

const FIELDS = {
  name: 'nameEn',
  code: 'code',
  discountType: 'discountType',
  discountValue: 'value',
  targeting: 'targeting',
  'targeting.customerTypes': 'customerTypes',
  'targeting.customerIds': 'customerIds',
  'targeting.pinCodeIds': 'pinCodeIds',
  'targeting.districtIds': 'districtIds',
  'targeting.newUsersOnly': 'targeting',
  productIds: 'productIds',
  categoryIds: 'categoryIds',
  requiredProductIds: 'requiredProductIds',
  freeQuantity: 'freeQuantity',
  validFrom: 'from',
  validUntil: 'until',
  usageLimit: 'usageLimit',
  perCustomerLimit: 'perCustomerLimit',
  maxDiscountPaise: 'maxDiscount',
  stackingPolicy: 'stackingPolicy',
  minimumQuantity: 'form',
  minimumOrderPaise: 'form',
};

/** A path from the API ("targeting.customerIds[2]", "productIds[0]") -> the name of the box it belongs to. */
export const couponField = (path) => FIELDS[String(path ?? '').replace(/\[\d+\]$/, '')] ?? 'form';

/** The API's refusals ([{ path, message }]) as form problems. */
export const couponServerProblems = (errors) => (errors ?? []).map((e) => ({ field: couponField(e.path), reason: e.message }));

/** A whole number of 1 or more, typed as digits only (at most 9 of them). Blank is { ok:true, value:undefined }. */
function wholeNumber(text) {
  const s = trim(text);
  if (s === '') return { ok: true, value: undefined };
  if (!/^[1-9]\d{0,8}$/.test(s)) return { ok: false, reason: 'LIMIT_FORMAT' };
  return { ok: true, value: Number(s) };
}

/**
 * The typed form -> a request body, or the problems found ({ field, reason }).
 * `stored` is the coupon being edited (or null for a new one): a box that held a value cannot be emptied, because the API keeps the old
 * value when a box is left out of an edit, so a blank would silently change nothing. The person is told instead.
 */
export function checkCouponForm(form, stored = null) {
  const problems = [];
  const add = (field, reason) => problems.push({ field, reason });
  const body = {};

  const name = bilingual(form.nameEn, form.nameHi);
  if (name.en === '') add('nameEn', 'NAME_BOTH_LANGUAGES');
  if (name.hi === '') add('nameHi', 'NAME_BOTH_LANGUAGES');
  if (name.en.length > 200) add('nameEn', 'NAME_TOO_LONG');
  if (name.hi.length > 200) add('nameHi', 'NAME_TOO_LONG');
  body.name = name;

  const code = trim(form.code).toUpperCase();
  if (code !== '') {
    if (!CODE.test(code)) add('code', 'CODE_FORMAT');
    else body.code = code;
  }

  const type = trim(form.discountType);
  if (!COUPON_TYPES.includes(type)) add('discountType', 'TYPE_REQUIRED');
  else body.discountType = type;

  const value = trim(form.value);
  if (value !== '' && type !== 'FREE_ITEM' && COUPON_TYPES.includes(type)) {
    if (percentTyped(type)) {
      const r = percentToBps(value);
      if (!r.ok) add('value', r.reason);
      else if (r.value < 1) add('value', 'VALUE_NOT_VALID');
      else body.discountValue = r.value;
    } else {
      const r = rupeesToPaise(value);
      if (!r.ok) add('value', r.reason);
      else if (r.value < 1) add('value', 'VALUE_NOT_VALID');
      else body.discountValue = r.value;
    }
  }

  for (const [list, field] of [
    [form.pinCodeIds, 'pinCodeIds'],
    [form.districtIds, 'districtIds'],
    [form.customerIds, 'customerIds'],
    [form.productIds, 'productIds'],
    [form.categoryIds, 'categoryIds'],
  ])
    if (list.some((id) => !HEX_ID.test(id))) add(field, 'ID_NOT_VALID');
  if (form.customerIds.length > 200) add('customerIds', 'LIST_TOO_LONG');
  if (form.pinCodeIds.length > 200) add('pinCodeIds', 'LIST_TOO_LONG');
  if (form.districtIds.length > 200) add('districtIds', 'LIST_TOO_LONG');
  if (form.productIds.length > 100) add('productIds', 'LIST_TOO_LONG');
  if (form.categoryIds.length > 50) add('categoryIds', 'LIST_TOO_LONG');
  body.targeting = {
    customerTypes: CUSTOMER_TYPES.filter((c) => form.customerTypes.includes(c)),
    customerIds: [...form.customerIds],
    pinCodeIds: [...form.pinCodeIds],
    districtIds: [...form.districtIds],
    newUsersOnly: form.newUsersOnly === true,
  };
  body.productIds = [...form.productIds];
  body.categoryIds = productsOnly(type) ? [] : [...form.categoryIds];
  if (type === 'FREE_ITEM') {
    const required = form.requiredProductIds ?? [];
    if (required.some((id) => !HEX_ID.test(id))) add('requiredProductIds', 'ID_NOT_VALID');
    if (required.length > 20) add('requiredProductIds', 'LIST_TOO_LONG');
    body.requiredProductIds = [...required];
    const free = wholeNumber(form.freeQuantity);
    if (!free.ok || free.value > 1000) add('freeQuantity', 'LIMIT_FORMAT');
    else if (free.value !== undefined) body.freeQuantity = free.value;
  }

  const dates = {};
  for (const [box, field] of [
    ['from', 'validFrom'],
    ['until', 'validUntil'],
  ]) {
    const raw = trim(form[box]);
    if (raw === '') continue;
    const iso = scheduleIso(raw);
    if (!iso) add(box, 'DATE_NOT_VALID');
    else {
      dates[box] = iso;
      body[field] = iso;
    }
  }
  if (dates.from && dates.until && new Date(dates.until) <= new Date(dates.from)) add('until', 'END_BEFORE_START');

  for (const [box, field] of [
    ['usageLimit', 'usageLimit'],
    ['perCustomerLimit', 'perCustomerLimit'],
  ]) {
    const r = wholeNumber(form[box]);
    if (!r.ok) add(box, r.reason);
    else if (r.value !== undefined) body[field] = r.value;
  }
  const cap = rupeesToPaise(form.maxDiscount);
  if (!cap.ok) add('maxDiscount', cap.reason);
  else if (cap.value !== undefined) {
    if (cap.value < 1) add('maxDiscount', 'VALUE_NOT_VALID');
    else body.maxDiscountPaise = cap.value;
  }

  const stacking = trim(form.stackingPolicy);
  if (stacking !== '') {
    if (!STACKING_POLICIES.includes(stacking)) add('stackingPolicy', 'STACKING_POLICY_NOT_VALID');
    else body.stackingPolicy = stacking;
  }

  if (stored) {
    // A value that is already saved cannot be removed by leaving the box blank (the API would keep it).
    for (const [box, key, field] of [
      ['code', 'code', 'code'],
      ['value', 'discountValue', 'discountValue'],
      ['from', 'validFrom', 'validFrom'],
      ['until', 'validUntil', 'validUntil'],
      ['usageLimit', 'usageLimit', 'usageLimit'],
      ['perCustomerLimit', 'perCustomerLimit', 'perCustomerLimit'],
      ['maxDiscount', 'maxDiscountPaise', 'maxDiscountPaise'],
      ['stackingPolicy', 'stackingPolicy', 'stackingPolicy'],
      ['freeQuantity', 'freeQuantity', 'freeQuantity'],
    ])
      if (
        // A free item has no discount value, and only a free item has a free quantity.
        !(box === 'value' && type === 'FREE_ITEM') &&
        !(box === 'freeQuantity' && type !== 'FREE_ITEM') &&
        stored[key] !== undefined &&
        stored[key] !== null &&
        body[field] === undefined &&
        !problems.some((p) => p.field === box)
      )
        add(box, 'CANNOT_CLEAR');
  }

  return problems.length > 0 ? { ok: false, problems } : { ok: true, body };
}

/** True for a coupon whose end time is the only thing that may change (published, or ended). */
export const endOnly = (c) => c.status === 'PUBLISHED';
