// Price rule rules (D-0113), pure and without a database. A rule names a product (and maybe one variant), a customer type, a PIN
// code and a pricing class, and carries ONE flat price or a list of quantity slabs, in whole paise, GST included. No price is ever
// assumed: every number here comes from the Super Admin or the General Manager.
import { positiveDecimal } from './catalogue-rules.js';

export const CUSTOMER_TYPES = Object.freeze(['TRADER', 'RESTAURANT', 'SHOP_OWNER', 'CUSTOMER']);
export const MAX_SLABS = 10;
const HEX_ID = /^[0-9a-f]{24}$/;
const UNIT_CODE = /^[A-Z0-9_]{1,20}$/;
const MAX_PAISE = 100_000_000; // one million rupees per unit: a typing slip, not a price
const bad = (field, reason) => ({ ok: false, field, reason });

// Decimal text with up to 6 places, as a whole number of millionths, so slabs compare without binary floating point.
const micro = (text) => {
  const [whole, frac = ''] = text.split('.');
  return BigInt(whole) * 1_000_000n + BigInt(frac.padEnd(6, '0'));
};
const dateOf = (v) => {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(v)) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** A price rule as sent (create or edit). Answers { ok:true, value } or { ok:false, field, reason }. */
export function checkPriceRule(body) {
  for (const f of ['productId', 'pinCodeId', 'pricingClassId'])
    if (typeof body[f] !== 'string' || !HEX_ID.test(body[f])) return bad(f, 'ID_NOT_VALID');
  if (body.variantId !== undefined && (typeof body.variantId !== 'string' || !HEX_ID.test(body.variantId)))
    return bad('variantId', 'ID_NOT_VALID');
  if (!CUSTOMER_TYPES.includes(body.customerType)) return bad('customerType', 'CUSTOMER_TYPE_NOT_VALID');
  if (typeof body.unitCode !== 'string' || !UNIT_CODE.test(body.unitCode)) return bad('unitCode', 'UNIT_CODE_NOT_VALID');
  if (body.taxInclusive !== true) return bad('taxInclusive', 'PRICES_INCLUDE_GST');
  // Per-gram pricing needs the weighed-goods workflow (Blueprint R-06), which is not decided; it is refused, not guessed.
  if (body.perGramPricePaise !== undefined) return bad('perGramPricePaise', 'PER_GRAM_PRICING_NOT_BUILT');
  const flat = body.unitPricePaise;
  const hasSlabs = body.quantitySlabs !== undefined;
  if (flat !== undefined && hasSlabs) return bad('quantitySlabs', 'FLAT_PRICE_OR_SLABS');
  if (flat === undefined && !hasSlabs) return bad('unitPricePaise', 'PRICE_REQUIRED');
  const paiseOk = (n) => Number.isInteger(n) && n >= 1 && n <= MAX_PAISE;
  const slabs = [];
  if (flat !== undefined && !paiseOk(flat)) return bad('unitPricePaise', 'PRICE_RANGE');
  if (hasSlabs) {
    const list = body.quantitySlabs;
    if (!Array.isArray(list) || list.length < 1 || list.length > MAX_SLABS) return bad('quantitySlabs', 'SLAB_COUNT');
    let previousMax = null;
    for (const [i, s] of list.entries()) {
      const at = `quantitySlabs.${i}`;
      const min = positiveDecimal(s.minimumQuantity);
      if (!min) return bad(`${at}.minimumQuantity`, 'QUANTITY_NOT_VALID');
      const max = s.maximumQuantity === undefined ? null : positiveDecimal(s.maximumQuantity);
      if (s.maximumQuantity !== undefined && !max) return bad(`${at}.maximumQuantity`, 'QUANTITY_NOT_VALID');
      if (max !== null && micro(max) <= micro(min)) return bad(`${at}.maximumQuantity`, 'MAX_NOT_ABOVE_MIN');
      if (!paiseOk(s.unitPricePaise)) return bad(`${at}.unitPricePaise`, 'PRICE_RANGE');
      if (i > 0) {
        if (previousMax === null) return bad(`${at}.minimumQuantity`, 'ONLY_LAST_SLAB_OPEN');
        if (micro(min) !== micro(previousMax)) return bad(`${at}.minimumQuantity`, 'SLABS_MUST_TOUCH');
      }
      previousMax = max;
      slabs.push({ minimumQuantity: min, maximumQuantity: max, unitPricePaise: s.unitPricePaise });
    }
  }
  const effectiveFrom = dateOf(body.effectiveFrom);
  if (!effectiveFrom) return bad('effectiveFrom', 'DATE_NOT_VALID');
  let effectiveTo = null;
  if (body.effectiveTo !== undefined) {
    effectiveTo = dateOf(body.effectiveTo);
    if (!effectiveTo) return bad('effectiveTo', 'DATE_NOT_VALID');
    if (effectiveTo <= effectiveFrom) return bad('effectiveTo', 'END_NOT_AFTER_START');
  }
  if (body.gstRateBps !== undefined && (!Number.isInteger(body.gstRateBps) || body.gstRateBps < 0 || body.gstRateBps > 10000))
    return bad('gstRateBps', 'GST_RATE_RANGE');
  return {
    ok: true,
    value: {
      productId: body.productId,
      variantId: body.variantId ?? null,
      customerType: body.customerType,
      pinCodeId: body.pinCodeId,
      pricingClassId: body.pricingClassId,
      unitCode: body.unitCode,
      unitPricePaise: flat ?? null,
      quantitySlabs: slabs,
      gstRateBps: body.gstRateBps ?? null,
      effectiveFrom,
      effectiveTo,
    },
  };
}

/** Two time windows [from, to) overlap; a missing end means no end. */
export function windowsOverlap(aFrom, aTo, bFrom, bTo) {
  return (aTo === null || aTo > bFrom) && (bTo === null || bTo > aFrom);
}

/** What a rule is right now. A stored rule is DRAFT, PUBLISHED or CANCELLED; the rest is worked out from the clock. */
export function statusOf(rule, now) {
  if (rule.state !== 'PUBLISHED') return rule.state;
  if (rule.effectiveTo && now >= rule.effectiveTo) return 'EXPIRED';
  return now < rule.effectiveFrom ? 'SCHEDULED' : 'ACTIVE';
}

/** A published rule may only have its end date changed: everything that sets the price stays as it was. */
export function onlyEndChanged(stored, next) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  return (
    String(stored.productId) === next.productId &&
    String(stored.variantId ?? '') === String(next.variantId ?? '') &&
    stored.customerType === next.customerType &&
    String(stored.pinCodeId) === next.pinCodeId &&
    String(stored.pricingClassId) === next.pricingClassId &&
    stored.unitCode === next.unitCode &&
    stored.unitPricePaise === next.unitPricePaise &&
    same(stored.quantitySlabs, next.quantitySlabs) &&
    stored.effectiveFrom.getTime() === next.effectiveFrom.getTime()
  );
}
