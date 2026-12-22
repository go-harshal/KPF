// How an offer (coupon) is written in a table cell: what it takes off, who it is for, the time it runs and its limits.
// Money stays in whole paise until the very last step (formatPaise); nothing here is floating point.
import { formatWhen } from './api-client.js';
import { bpsToPercent } from './catalogue-form.js';
import { fill, formatPaise } from './format.js';

/** "10% off", "₹50.00 off" or "10% off the listed products". A type the screen cannot describe is shown by its code. */
export function valueText(t, c, lang) {
  if (c.discountType === 'FREE_ITEM')
    return Number.isInteger(c.freeQuantity) ? fill(t.off_value_free, { n: c.freeQuantity }) : t.off_value_none;
  if (!Number.isInteger(c.discountValue)) return t.off_value_none;
  if (c.discountType === 'PERCENTAGE') return fill(t.off_value_percent, { percent: bpsToPercent(c.discountValue) });
  if (c.discountType === 'PRODUCT_SPECIFIC') return fill(t.off_value_products, { percent: bpsToPercent(c.discountValue) });
  if (c.discountType === 'BUNDLE') return fill(t.off_value_bundle, { percent: bpsToPercent(c.discountValue) });
  if (c.discountType === 'FIXED_AMOUNT') return fill(t.off_value_fixed, { amount: formatPaise(c.discountValue, lang) });
  return c.discountType;
}

/** "Traders, Restaurants; 2 PIN codes; 3 named customers; new customers only", or "No audience set". */
export function audienceText(t, c) {
  const g = c.targeting ?? {};
  const parts = [];
  if ((g.customerTypes ?? []).length > 0) parts.push(g.customerTypes.map((x) => t[`ctype_${x}`] ?? x).join(', '));
  if ((g.pinCodeIds ?? []).length > 0) parts.push(fill(t.off_aud_pins, { n: g.pinCodeIds.length }));
  if ((g.districtIds ?? []).length > 0) parts.push(fill(t.off_aud_districts, { n: g.districtIds.length }));
  if ((g.customerIds ?? []).length > 0) parts.push(fill(t.off_aud_customers, { n: g.customerIds.length }));
  if (g.newUsersOnly === true) parts.push(t.off_aud_new);
  return parts.length > 0 ? parts.join('; ') : t.off_aud_none;
}

/** "20 Dec 2026, 9:30 am to 20 Jan 2027, 9:30 am" (India time), or a sentence saying what is missing. */
export function validityText(t, c, lang) {
  if (c.validFrom && c.validUntil) return fill(t.off_window, { from: formatWhen(c.validFrom, lang), to: formatWhen(c.validUntil, lang) });
  if (c.validFrom) return fill(t.off_window_from, { from: formatWhen(c.validFrom, lang) });
  if (c.validUntil) return fill(t.off_window_until, { to: formatWhen(c.validUntil, lang) });
  return t.off_window_none;
}

/** "Used 3 of 100; 1 per customer; at most ₹200.00 off", leaving out what is not set. */
export function limitsText(t, c, lang) {
  const parts = [];
  parts.push(
    Number.isInteger(c.usageLimit)
      ? fill(t.off_used_of, { used: c.redeemedCount ?? 0, total: c.usageLimit })
      : fill(t.off_used, { used: c.redeemedCount ?? 0 }),
  );
  if (Number.isInteger(c.perCustomerLimit)) parts.push(fill(t.off_per_customer, { n: c.perCustomerLimit }));
  if (Number.isInteger(c.maxDiscountPaise)) parts.push(fill(t.off_max_discount, { amount: formatPaise(c.maxDiscountPaise, lang) }));
  if (c.stackingPolicy) parts.push(t[`off_stack_${c.stackingPolicy}`] ?? c.stackingPolicy);
  return parts.join('; ');
}

/** The word for the status of a coupon; a published one that has not started yet is called Scheduled. */
export function statusText(t, c, now = Date.now()) {
  if (c.status === 'PUBLISHED' && c.validFrom && Date.parse(c.validFrom) > now) return t.off_status_SCHEDULED;
  return t[`off_status_${c.status}`] ?? c.status;
}
