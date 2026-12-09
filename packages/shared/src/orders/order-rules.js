// Cart and order rules (D-0116), pure. Nothing here knows a price, a tax rate or a customer: those come from the database.
import { CUSTOMER_TYPES } from '../catalogue/price-rule-rules.js';

export const MAX_CART_LINES = 50;
export const ORDER_STATUSES = Object.freeze([
  'PLACED',
  'PENDING_APPROVAL',
  'CONFIRMED',
  'PROCESSING',
  'ON_HOLD',
  'STOCK_EXCEPTION',
  'PAYMENT_PENDING',
  'READY_FOR_PICKUP',
  'COLLECTED',
  'COMPLETED',
  'REJECTED',
  'CANCELLED',
]);
// A customer may cancel only before payment (PRD 12.1).
export const CUSTOMER_CANCELLABLE = Object.freeze(['PENDING_APPROVAL', 'CONFIRMED', 'PAYMENT_PENDING']);
const HEX = /^[0-9a-f]{24}$/;
const bad = (field, reason) => ({ ok: false, field, reason });

/** The cart or quote body: an address, a type, and between 0 (cart only) and 50 distinct lines. Coupons are refused until they exist. */
export function checkBasket(body, { allowEmpty }) {
  if (typeof body.addressId !== 'string' || !HEX.test(body.addressId)) return bad('addressId', 'ID_NOT_VALID');
  if (!CUSTOMER_TYPES.includes(body.selectedCustomerType)) return bad('selectedCustomerType', 'CUSTOMER_TYPE_NOT_VALID');
  if (!Array.isArray(body.lines)) return bad('lines', 'LINES_REQUIRED');
  if (body.lines.length === 0 && !allowEmpty) return bad('lines', 'LINES_REQUIRED');
  if (body.lines.length > MAX_CART_LINES) return bad('lines', 'TOO_MANY_LINES');
  if (Array.isArray(body.couponCodes) && body.couponCodes.length > 0) return bad('couponCodes', 'COUPONS_NOT_AVAILABLE');
  if (body.billingAddress !== undefined) return bad('billingAddress', 'BILLING_ADDRESS_NOT_SUPPORTED');
  const seen = new Set();
  const lines = [];
  for (const [i, l] of body.lines.entries()) {
    if (typeof l.productId !== 'string' || !HEX.test(l.productId)) return bad(`lines[${i}].productId`, 'ID_NOT_VALID');
    if (l.variantId !== undefined && (typeof l.variantId !== 'string' || !HEX.test(l.variantId)))
      return bad(`lines[${i}].variantId`, 'ID_NOT_VALID');
    if (typeof l.quantity !== 'string') return bad(`lines[${i}].quantity`, 'QUANTITY_NOT_VALID');
    if (typeof l.unitCode !== 'string' || l.unitCode.length === 0) return bad(`lines[${i}].unitCode`, 'UNIT_REQUIRED');
    const key = `${l.productId}:${l.variantId ?? ''}`;
    if (seen.has(key)) return bad(`lines[${i}]`, 'DUPLICATE_LINE');
    seen.add(key);
    lines.push({ productId: l.productId, variantId: l.variantId ?? null, quantity: l.quantity, unitCode: l.unitCode });
  }
  return { ok: true, value: { addressId: body.addressId, selectedCustomerType: body.selectedCustomerType, lines } };
}

/**
 * The GST inside a GST-inclusive amount: total x rate / (10000 + rate), rounded half up, in whole paise. A rate of 0 gives 0.
 * (Rounding is a proposal, D-0116: per line, so the lines add up to the order.)
 */
export function gstIncludedPaise(totalPaise, rateBps) {
  if (!Number.isSafeInteger(totalPaise) || totalPaise < 0 || !Number.isInteger(rateBps) || rateBps < 0)
    throw new TypeError('bad gst input');
  const t = BigInt(totalPaise);
  const r = BigInt(rateBps);
  return Number((t * r + (10000n + r) / 2n) / (10000n + r));
}

/** Totals of priced lines; discounts do not exist until coupons do. */
export function totalsOf(lines) {
  const subtotalPaise = lines.reduce((s, l) => s + l.lineTotalPaise, 0);
  const gstIncludedTotal = lines.reduce((s, l) => s + l.gstIncludedPaise, 0);
  return { subtotalPaise, discountPaise: 0, gstIncludedPaise: gstIncludedTotal, totalPaise: subtotalPaise };
}

/** Do two priced line lists hold the same items at the same prices and quantities (order of lines ignored)? */
export function samePricedLines(a, b) {
  if (a.length !== b.length) return false;
  const key = (l) => `${l.productId}:${l.variantId ?? ''}:${l.quantityMicro}:${l.unitPricePaise}:${l.lineTotalPaise}`;
  const set = new Set(a.map(key));
  return b.every((l) => set.has(key(l)));
}
