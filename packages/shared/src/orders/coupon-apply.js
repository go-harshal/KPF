// How coupons change an order total (D-0122; PRD 15.2), pure. Money is whole paise; prices are GST-inclusive, so a discount lowers the
// GST-inclusive amount and the GST inside each line is recomputed on what is left.
//
// A snapshot is the part of a coupon that decides the amount, copied onto the order when it is placed so that later edits of the coupon
// (or its expiry) cannot change an order that already holds it:
//   { couponId, code, discountType, discountValue, productIds: string[], categoryIds: string[], maxDiscountPaise, stackingPolicy,
//     requiredProductIds: string[], freeQuantity }
// BUNDLE takes a percentage off the listed products, only when every one of them is on the basket. FREE_ITEM takes off the price of up to
// `freeQuantity` of the listed product (which the customer puts on the basket like any other), only when every required product is there
// too (PRD 15.1; D-0295). No least quantity of anything is asked for (PRD 15.2).
import { gstIncludedPaise } from './order-rules.js';

export const STACKING_POLICIES = Object.freeze(['STACKABLE', 'EXCLUSIVE']);
// Types whose amount this module can compute. The others cannot be published (they have no defining fields yet).
export const APPLICABLE_TYPES = Object.freeze(['PERCENTAGE', 'FIXED_AMOUNT', 'PRODUCT_SPECIFIC', 'BUNDLE', 'FREE_ITEM']);

/** The products that must all be on the basket before the coupon takes anything off. */
const neededFor = (s) => (s.discountType === 'BUNDLE' ? s.productIds : s.discountType === 'FREE_ITEM' ? (s.requiredProductIds ?? []) : []);
const ONE_UNIT = 1_000_000n; // quantities are held in millionths of the sale unit

/**
 * The price of the free units: the cheapest lines of the free product are given first, each in proportion to the part of its quantity
 * that is free, half up. Returns [line index, paise] pairs.
 */
function freeShares(snapshot, lines, covered, left) {
  let free = BigInt(snapshot.freeQuantity ?? 0) * ONE_UNIT;
  const quantity = (n) => BigInt(String(lines[n].quantityMicro));
  const unit = (n) => Number(lines[n].lineTotalPaise) / Number(quantity(n));
  const out = [];
  for (const n of [...covered].sort((a, b) => unit(a) - unit(b) || a - b)) {
    if (free <= 0n) break;
    const given = quantity(n) < free ? quantity(n) : free;
    free -= given;
    const paise = Number((BigInt(left(n)) * given + quantity(n) / 2n) / quantity(n));
    if (paise > 0) out.push({ n, whole: paise });
  }
  return out;
}

/** Percentage of a base, half up. */
const percentOf = (base, bps) => Number((BigInt(base) * BigInt(bps) + 5000n) / 10000n);

/**
 * Coupons that cannot be used together. A coupon marked EXCLUSIVE must be the only coupon on a basket: if there is more than one coupon,
 * every EXCLUSIVE one is reported. Returns the codes in conflict (empty when the set is allowed).
 */
export function stackingConflicts(snapshots) {
  if (snapshots.length < 2) return [];
  return snapshots.filter((s) => s.stackingPolicy === 'EXCLUSIVE').map((s) => s.code);
}

/**
 * Which lines a coupon covers: every line when it lists no product and no category; otherwise a line whose product is listed, or whose
 * product belongs to a listed category (PRD 15.1).
 */
export const inScope = (snapshot, line) => {
  const categories = snapshot.categoryIds ?? [];
  if (snapshot.productIds.length === 0 && categories.length === 0) return true;
  return snapshot.productIds.includes(String(line.productId)) || (Boolean(line.categoryId) && categories.includes(String(line.categoryId)));
};

/**
 * Apply coupons, in the order given (each later coupon works on what the earlier ones left), to priced lines.
 * Per coupon: base = what is left on the lines it covers; amount = percentage of the base (half up) or the fixed amount, never more than
 * the base, never more than the coupon's maximum discount; the amount is shared over the covered lines in proportion to what each has left
 * (largest remainder, earlier line first on a tie) so the lines add up exactly.
 * A coupon that covers no line, or leaves nothing to take off, is reported in `unused` and changes nothing.
 * Returns { lines (each with discountPaise and the GST inside what is left), applied: [{ couponId, code, discountPaise }], unused: [{ code, reason }], discountPaise }.
 */
export function applyCoupons(lines, snapshots) {
  const taken = lines.map(() => 0);
  const applied = [];
  const unused = [];
  for (const s of snapshots) {
    const covered = lines.map((l, n) => (inScope(s, l) && l.lineTotalPaise - taken[n] > 0 ? n : -1)).filter((n) => n >= 0);
    if (covered.length === 0) {
      unused.push({ code: s.code, reason: 'NO_ELIGIBLE_LINES' });
      continue;
    }
    if (neededFor(s).some((id) => !lines.some((l) => String(l.productId) === id))) {
      unused.push({ code: s.code, reason: 'ITEMS_MISSING' });
      continue;
    }
    const left = (n) => lines[n].lineTotalPaise - taken[n];
    const base = covered.reduce((sum, n) => sum + left(n), 0);
    let amount;
    let free = null;
    if (s.discountType === 'FIXED_AMOUNT') amount = Math.min(s.discountValue, base);
    else if (['PERCENTAGE', 'PRODUCT_SPECIFIC', 'BUNDLE'].includes(s.discountType)) amount = percentOf(base, s.discountValue);
    else if (s.discountType === 'FREE_ITEM') {
      free = freeShares(s, lines, covered, left);
      amount = free.reduce((sum, x) => sum + x.whole, 0);
    } else throw new TypeError(`coupon type ${s.discountType} cannot be applied`);
    if (Number.isInteger(s.maxDiscountPaise)) amount = Math.min(amount, s.maxDiscountPaise);
    amount = Math.min(amount, base);
    if (amount <= 0) {
      unused.push({ code: s.code, reason: 'NOTHING_TO_DISCOUNT' });
      continue;
    }
    // A free item stays on its own line, unless the coupon's maximum cut the amount; then it is shared like any other discount.
    if (free && free.reduce((sum, x) => sum + x.whole, 0) === amount) {
      for (const x of free) taken[x.n] += x.whole;
      applied.push({ couponId: s.couponId, code: s.code, discountPaise: amount });
      continue;
    }
    // Largest-remainder share.
    const shares = covered.map((n) => {
      const exact = BigInt(amount) * BigInt(left(n));
      return { n, whole: Number(exact / BigInt(base)), rem: exact % BigInt(base) };
    });
    let rest = amount - shares.reduce((sum, x) => sum + x.whole, 0);
    const order = [...shares].sort((a, b) => (a.rem === b.rem ? a.n - b.n : a.rem > b.rem ? -1 : 1));
    for (const x of order) {
      if (rest === 0) break;
      x.whole += 1;
      rest -= 1;
    }
    for (const x of shares) taken[x.n] += x.whole;
    applied.push({ couponId: s.couponId, code: s.code, discountPaise: amount });
  }
  const out = lines.map((l, n) => {
    const net = l.lineTotalPaise - taken[n];
    return {
      ...l,
      discountPaise: taken[n],
      gstIncludedPaise: taken[n] === 0 ? l.gstIncludedPaise : l.gstRateBps ? gstIncludedPaise(net, l.gstRateBps) : 0,
    };
  });
  return { lines: out, applied, unused, discountPaise: taken.reduce((a, b) => a + b, 0) };
}
