// Using coupons on a basket (D-0122; PRD 15.2): who may use which code, what it takes off, and the count of uses against the caps.
//  - evaluate(): read-only. Decides per code whether it applies and what it takes off, with reasons. Used by cart, quote, place order,
//    code validation and the offer lists.
//  - reserve(): inside the order transaction. Counts the use against the total cap and the per-customer cap with conditional updates,
//    so two simultaneous orders cannot pass a cap.
//  - release(): inside the transaction that rejects or cancels an UNPAID order. Gives the use back. A paid order keeps its use (PRD 15.2).
//  - settle(): after a price change on an unpaid order, keeps the recorded amounts equal to the order.
import { ApiError, couponApply } from '@kpf/shared';
import { COUPON_ASSIGNMENTS, COUPON_REDEMPTIONS, COUPON_USAGE, COUPONS } from '../db/coupons.js';
import { CUSTOMER_ADDRESSES } from '../db/customers.js';
import { ORDERS } from '../db/orders.js';
import { eligibilityReasons } from './coupon-rules.js';

const { applyCoupons, stackingConflicts } = couponApply;

const conflict = (code, detail, meta) => new ApiError(409, code, 'Not allowed', detail, meta ? { meta } : undefined);
const validation = (errors) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', { meta: { errors } });

/** What an order keeps of a coupon: enough to price it again later without looking at the coupon. */
export const snapshotOf = (c) => ({
  couponId: c._id,
  code: c.code,
  discountType: c.discountType,
  discountValue: Number(c.discountValue),
  productIds: (c.productIds ?? []).map(String),
  categoryIds: (c.categoryIds ?? []).map(String),
  requiredProductIds: (c.requiredProductIds ?? []).map(String),
  freeQuantity: c.freeQuantity === undefined || c.freeQuantity === null ? null : Number(c.freeQuantity),
  maxDiscountPaise: c.maxDiscountPaise === undefined || c.maxDiscountPaise === null ? null : Number(c.maxDiscountPaise),
  stackingPolicy: c.stackingPolicy,
});
/** A stored snapshot back into the shape the pure rules want. */
export const pureSnapshot = (s) => ({
  couponId: String(s.couponId),
  code: s.code,
  discountType: s.discountType,
  discountValue: Number(s.discountValue),
  productIds: (s.productIds ?? []).map(String),
  categoryIds: (s.categoryIds ?? []).map(String),
  requiredProductIds: (s.requiredProductIds ?? []).map(String),
  freeQuantity: s.freeQuantity === null || s.freeQuantity === undefined ? null : Number(s.freeQuantity),
  maxDiscountPaise: s.maxDiscountPaise === null || s.maxDiscountPaise === undefined ? null : Number(s.maxDiscountPaise),
  stackingPolicy: s.stackingPolicy,
});

export function createCouponPricing({ db, clock = () => new Date() }) {
  const coupons = db.collection(COUPONS);
  const assignments = db.collection(COUPON_ASSIGNMENTS);
  const usage = db.collection(COUPON_USAGE);
  const redemptions = db.collection(COUPON_REDEMPTIONS);
  const orders = db.collection(ORDERS);
  const addresses = db.collection(CUSTOMER_ADDRESSES);

  async function isNewCustomer(customerId, session) {
    const prior = await orders.findOne(
      { customerUserId: customerId, status: { $nin: ['REJECTED', 'CANCELLED'] } },
      { session, projection: { _id: 1 } },
    );
    return prior === null;
  }

  /**
   * Decide each code. `items` are the priced lines of the basket (failed lines are ignored). Codes are applied in the order given.
   * Returns { results: [{ code, applicable, reasons, couponId? }], snapshots (applicable, in order), priced: { lines, applied, unused, discountPaise } }.
   * A code that is unknown, or belongs to a coupon that is not published, is COUPON_NOT_FOUND: drafts are not revealed.
   */
  async function evaluate({ user, customerType, pinCodeId, codes, items, session }) {
    const at = clock();
    const found = codes.length ? await coupons.find({ code: { $in: codes }, status: 'PUBLISHED' }, { session }).toArray() : [];
    const byCode = new Map(found.map((c) => [c.code, c]));
    const ids = found.map((c) => c._id);
    const assigned = new Set(
      ids.length
        ? (await assignments.find({ customerUserId: user._id, status: 'ACTIVE', couponId: { $in: ids } }, { session }).toArray()).map((a) =>
            String(a.couponId),
          )
        : [],
    );
    const used = new Map(
      ids.length
        ? (await usage.find({ customerUserId: user._id, couponId: { $in: ids } }, { session }).toArray()).map((u) => [
            String(u.couponId),
            Number(u.count),
          ])
        : [],
    );
    const needsNew = found.some((c) => c.targeting?.newUsersOnly === true && !assigned.has(String(c._id)));
    const newCustomer = needsNew ? await isNewCustomer(user._id, session) : false;
    // The district of the delivery PIN code, read only when an offer asks for one. The PIN code always comes from the customer's own address.
    const needsDistrict = found.some((c) => (c.targeting?.districtIds?.length ?? 0) > 0);
    const districtId = needsDistrict
      ? ((await addresses.findOne({ customerUserId: user._id, pinCodeId }, { session, projection: { districtId: 1 } }))?.districtId ?? null)
      : null;

    const results = codes.map((code) => {
      const c = byCode.get(code);
      if (!c) return { code, applicable: false, reasons: ['COUPON_NOT_FOUND'] };
      const reasons = eligibilityReasons(
        c,
        {
          customerId: user._id,
          customerType,
          pinCodeId,
          districtId,
          assigned: assigned.has(String(c._id)),
          isNewCustomer: newCustomer,
          usedByCustomer: used.get(String(c._id)) ?? 0,
        },
        at,
      );
      return { code, applicable: reasons.length === 0, reasons, couponId: c._id, coupon: c };
    });

    const eligible = results.filter((r) => r.applicable);
    const snaps = eligible.map((r) => snapshotOf(r.coupon));
    for (const code of stackingConflicts(snaps.map(pureSnapshot))) {
      const r = results.find((x) => x.code === code);
      r.applicable = false;
      r.reasons.push('STACKING_CONFLICT');
    }
    const snapshots = results.filter((r) => r.applicable).map((r) => snapshotOf(r.coupon));
    const okItems = items.filter((i) => i.ok);
    const priced = applyCoupons(okItems, snapshots.map(pureSnapshot));
    for (const u of priced.unused) {
      const r = results.find((x) => x.code === u.code);
      r.applicable = false;
      r.reasons.push(u.reason);
    }
    const kept = new Set(priced.applied.map((a) => a.code));
    const appliedSnapshots = snapshots
      .filter((s) => kept.has(s.code))
      .map((s) => ({ ...s, discountPaise: priced.applied.find((a) => a.code === s.code).discountPaise }));
    return { results, snapshots: appliedSnapshots, priced };
  }

  /** Strict form: a code that cannot be used is a 422 naming the code and the reasons. `lenient` keeps codes that merely cover no line. */
  async function evaluateStrict(args, { lenient = false } = {}) {
    const out = await evaluate(args);
    const errors = out.results.flatMap((r, n) => {
      if (r.applicable) return [];
      const reasons = lenient
        ? r.reasons.filter((x) => !['NO_ELIGIBLE_LINES', 'NOTHING_TO_DISCOUNT', 'ITEMS_MISSING'].includes(x))
        : r.reasons;
      return reasons.length ? [{ path: `couponCodes[${n}]`, message: reasons.join(',') }] : [];
    });
    if (errors.length) throw validation(errors);
    return out;
  }

  /** Count the uses for an order, inside its transaction. Throws 409 COUPON_CAP_REACHED (rolling the order back) if a cap is gone. */
  async function reserve(session, { orderId, customerId, applied, at }) {
    for (const s of applied) {
      const take = await coupons.updateOne(
        {
          _id: s.couponId,
          status: 'PUBLISHED',
          validFrom: { $lte: at },
          validUntil: { $gt: at },
          $expr: { $lt: ['$redeemedCount', '$usageLimit'] },
        },
        { $inc: { redeemedCount: 1 } },
        { session },
      );
      if (take.modifiedCount !== 1)
        throw conflict('COUPON_CAP_REACHED', `The coupon ${s.code} is no longer available. Ask for a new quote.`, { code: s.code });
      const coupon = await coupons.findOne({ _id: s.couponId }, { session, projection: { perCustomerLimit: 1 } });
      try {
        await usage.findOneAndUpdate(
          { couponId: s.couponId, customerUserId: customerId, count: { $lt: Number(coupon.perCustomerLimit) } },
          { $inc: { count: 1 } },
          { upsert: true, session },
        );
      } catch (err) {
        // The row exists and is at the limit, so the conditional upsert tried to insert a second one.
        if (err?.code === 11000)
          throw conflict('COUPON_CAP_REACHED', `You have already used the coupon ${s.code} as many times as allowed.`, { code: s.code });
        throw err;
      }
      // One row per coupon and order (unique index). An order edited before payment may take a coupon again after it was released, so a
      // RELEASED row is turned back into a HELD one; a HELD row can not be here, because reserve() runs only on a fresh or released order.
      await redemptions.updateOne(
        { couponId: s.couponId, orderId },
        {
          $set: { customerUserId: customerId, code: s.code, discountPaise: s.discountPaise, status: 'HELD', updatedAt: at },
          $setOnInsert: { createdAt: at },
        },
        { upsert: true, session },
      );
    }
  }

  /** Give back the uses an unpaid order was holding (it was rejected or cancelled before payment). */
  async function release(session, { orderId, at }) {
    const held = await redemptions.find({ orderId, status: 'HELD' }, { session }).toArray();
    for (const r of held) {
      await redemptions.updateOne({ _id: r._id, status: 'HELD' }, { $set: { status: 'RELEASED', updatedAt: at } }, { session });
      await coupons.updateOne({ _id: r.couponId, redeemedCount: { $gt: 0 } }, { $inc: { redeemedCount: -1 } }, { session });
      await usage.updateOne(
        { couponId: r.couponId, customerUserId: r.customerUserId, count: { $gt: 0 } },
        { $inc: { count: -1 } },
        { session },
      );
    }
    return held.length;
  }

  /** The order was paid: its uses are now final. */
  const consume = (session, { orderId, at }) =>
    redemptions.updateMany({ orderId, status: 'HELD' }, { $set: { status: 'CONSUMED', updatedAt: at } }, { session });

  /** Re-price an unpaid order's coupons from the snapshots it holds, on freshly priced lines. */
  function reapply(items, appliedSnapshots) {
    const priced = applyCoupons(items, (appliedSnapshots ?? []).map(pureSnapshot));
    const amounts = new Map(priced.applied.map((a) => [a.code, a.discountPaise]));
    const applied = (appliedSnapshots ?? []).map((s) => ({
      couponId: s.couponId,
      code: s.code,
      discountType: s.discountType,
      discountValue: s.discountValue,
      productIds: s.productIds ?? [],
      categoryIds: s.categoryIds ?? [],
      requiredProductIds: s.requiredProductIds ?? [],
      freeQuantity: s.freeQuantity ?? null,
      maxDiscountPaise: s.maxDiscountPaise ?? null,
      stackingPolicy: s.stackingPolicy,
      discountPaise: amounts.get(s.code) ?? 0,
    }));
    return { lines: priced.lines, applied, discountPaise: priced.discountPaise };
  }

  /** Keep the recorded amount of each held use equal to what the order now takes off. */
  async function settle(session, { orderId, applied, at }) {
    for (const s of applied)
      await redemptions.updateOne(
        { couponId: s.couponId, orderId, status: { $in: ['HELD', 'CONSUMED'] } },
        { $set: { discountPaise: s.discountPaise, updatedAt: at } },
        { session },
      );
  }

  return Object.freeze({ evaluate, evaluateStrict, reserve, release, consume, reapply, settle });
}
