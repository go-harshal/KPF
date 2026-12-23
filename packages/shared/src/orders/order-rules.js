// Cart and order rules (D-0116), pure. Nothing here knows a price, a tax rate or a customer: those come from the database.
import { CUSTOMER_TYPES } from '../catalogue/price-rule-rules.js';

export const MAX_CART_LINES = 50;
// A basket may carry this many coupon codes (a proposal, D-0122: the contract gives no number).
export const MAX_COUPON_CODES = 5;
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
// The farm manages the collection schedule (PRD 3.2, "Same-day orders"): staff may record the day an approved order is to be
// collected. It can be set while the order is approved and not yet collected.
export const COLLECTION_DATE_STATUSES = Object.freeze([
  'CONFIRMED',
  'PAYMENT_PENDING',
  'PROCESSING',
  'ON_HOLD',
  'STOCK_EXCEPTION',
  'READY_FOR_PICKUP',
]);
// Only a guard against a mistyped year; not a business rule.
export const MAX_COLLECTION_DAYS = 365;

/** A collection day as YYYY-MM-DD (India), or null to take it away. `today` is the India date; closed days are refused. */
export function checkCollectionDate(value, { today, closedDates = [] }) {
  if (value === null) return { ok: true, value: null };
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return bad('date', 'DATE_NOT_VALID');
  const at = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== value) return bad('date', 'DATE_NOT_VALID');
  if (value < today) return bad('date', 'DATE_IN_PAST');
  if (at.getTime() - new Date(`${today}T00:00:00Z`).getTime() > MAX_COLLECTION_DAYS * 86_400_000) return bad('date', 'DATE_TOO_FAR');
  if (closedDates.includes(value)) return bad('date', 'DATE_CLOSED');
  return { ok: true, value };
}
// A date the customer asks to collect on (PRD 3.2, 12.5; D-0326): only while the Super Admin allows it, within the window, not on a
// closed day, and not the same day once today's cut-off has passed. It is a wish: staff set the collection date.
export const MAX_ADVANCE_DAYS = 60;
export function checkRequestedDate(value, { today, time, advance, closedDates = [], sameDayCutoff = null }) {
  if (value === null) return { ok: true, value: null };
  if (!advance?.enabled) return bad('requestedDate', 'ADVANCE_ORDERS_OFF');
  const dated = checkCollectionDate(value, { today, closedDates });
  if (!dated.ok) return bad('requestedDate', dated.reason);
  const ahead = (Date.parse(`${value}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000;
  if (ahead > advance.maxDaysAhead) return bad('requestedDate', 'DATE_TOO_FAR');
  if (value === today && sameDayCutoff && time > sameDayCutoff) return bad('requestedDate', 'DATE_AFTER_CUTOFF');
  return { ok: true, value };
}
// A customer may cancel only before payment (PRD 12.1).
export const CUSTOMER_CANCELLABLE = Object.freeze(['PENDING_APPROVAL', 'CONFIRMED', 'PAYMENT_PENDING']);
export const CUSTOMER_TYPE_LIST = CUSTOMER_TYPES;
const HEX = /^[0-9a-f]{24}$/;
const bad = (field, reason) => ({ ok: false, field, reason });

/** The cart or quote body: an address, a type, and between 0 (cart only) and 50 distinct lines. Coupon codes are cleaned here (trimmed, upper case, no repeats); whether they apply is decided with the database. */
export function checkBasket(body, { allowEmpty }) {
  if (typeof body.addressId !== 'string' || !HEX.test(body.addressId)) return bad('addressId', 'ID_NOT_VALID');
  if (!CUSTOMER_TYPES.includes(body.selectedCustomerType)) return bad('selectedCustomerType', 'CUSTOMER_TYPE_NOT_VALID');
  if (!Array.isArray(body.lines)) return bad('lines', 'LINES_REQUIRED');
  if (body.lines.length === 0 && !allowEmpty) return bad('lines', 'LINES_REQUIRED');
  if (body.lines.length > MAX_CART_LINES) return bad('lines', 'TOO_MANY_LINES');
  const codes = checkCouponCodes(body.couponCodes, 'couponCodes');
  if (!codes.ok) return codes;
  const couponCodes = codes.value;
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
  return { ok: true, value: { addressId: body.addressId, selectedCustomerType: body.selectedCustomerType, lines, couponCodes } };
}

/** Coupon codes typed by a customer: at most MAX_COUPON_CODES, each trimmed and upper-cased, no repeats. Absent means none. */
export function checkCouponCodes(list, field) {
  if (list === undefined) return { ok: true, value: [] };
  if (!Array.isArray(list) || list.length > MAX_COUPON_CODES) return bad(field, 'TOO_MANY_CODES');
  const out = [];
  for (const [i, c] of list.entries()) {
    const code = typeof c === 'string' ? c.trim().toUpperCase() : '';
    if (!/^[A-Z0-9_-]{3,30}$/.test(code)) return bad(`${field}[${i}]`, 'CODE_FORMAT');
    if (out.includes(code)) return bad(`${field}[${i}]`, 'DUPLICATE_CODE');
    out.push(code);
  }
  return { ok: true, value: out };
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

/** Totals of priced lines. lineTotalPaise is before any discount; a line's discountPaise (if any) is taken off, and its GST is the GST of what is left. */
export function totalsOf(lines) {
  const subtotalPaise = lines.reduce((s, l) => s + l.lineTotalPaise, 0);
  const discountPaise = lines.reduce((s, l) => s + Number(l.discountPaise ?? 0), 0);
  const gstIncludedTotal = lines.reduce((s, l) => s + l.gstIncludedPaise, 0);
  return { subtotalPaise, discountPaise, gstIncludedPaise: gstIncludedTotal, totalPaise: subtotalPaise - discountPaise };
}

/** Do two priced line lists hold the same items at the same prices and quantities (order of lines ignored)? */
export function samePricedLines(a, b) {
  if (a.length !== b.length) return false;
  const key = (l) => `${l.productId}:${l.variantId ?? ''}:${l.quantityMicro}:${l.unitPricePaise}:${l.lineTotalPaise}`;
  const set = new Set(a.map(key));
  return b.every((l) => set.has(key(l)));
}
