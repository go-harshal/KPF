// The customer's offer lists (D-0122; PRD 15.1): get_offers (offers I may be eligible for) and get_customers_me_offers (offers personally
// assigned to me). Display only: the quote is the authority. Eligibility is judged for the customer's default address and each approved
// type; an offer aimed at someone else (another type, PIN, named customer or new customers only) is not shown at all, so a personal
// offer is never revealed to another customer.
import { CUSTOMER_ADDRESSES, CUSTOMER_PROFILES } from '../db/customers.js';
import { PRODUCTS } from '../db/catalogue.js';
import { COUPON_ASSIGNMENTS, COUPON_USAGE, COUPONS } from '../db/coupons.js';
import { ORDERS } from '../db/orders.js';
import { eligibilityReasons } from './coupon-rules.js';
import { decodeCursor, encodeCursor } from './onboarding-service.js';
import { parseLimit } from './session-service.js';

const MAX_LIVE_OFFERS = 500;
const TARGETING_REASONS = ['CUSTOMER_TYPE_NOT_TARGETED', 'CUSTOMER_NOT_TARGETED', 'PIN_NOT_TARGETED', 'NEW_CUSTOMERS_ONLY'];
const iso = (d) => (d ? new Date(d).toISOString() : undefined);
const money = (n) => String(Number((n / 100).toFixed(2)));

/** "10% off" / "₹50 off" / what to buy together, in English or Hindi. `nameOf` gives a product's name in that language. */
export function discountSummary(c, lang, nameOf = () => undefined) {
  const listed = (ids) => {
    const names = (ids ?? []).map((id) => nameOf(String(id)));
    return names.length && names.every(Boolean) ? names.join(' + ') : null;
  };
  if (c.discountType === 'FREE_ITEM') {
    const buy = listed(c.requiredProductIds);
    const free = listed(c.productIds);
    if (!buy || !free || !c.freeQuantity) return undefined;
    return lang === 'hi' ? `${buy} के साथ ${c.freeQuantity} ${free} मुफ़्त` : `Buy ${buy}, get ${c.freeQuantity} ${free} free`;
  }
  const v = Number(c.discountValue);
  if (!Number.isFinite(v) || v <= 0) return undefined;
  const pct = c.discountType === 'PERCENTAGE' || c.discountType === 'PRODUCT_SPECIFIC';
  const amount = pct ? `${money(v)}%` : `₹${money(v)}`;
  if (c.discountType === 'BUNDLE') {
    const all = listed(c.productIds);
    if (!all) return undefined;
    return lang === 'hi' ? `${all} साथ खरीदने पर ${money(v)}% की छूट` : `${money(v)}% off when you buy ${all} together`;
  }
  return lang === 'hi' ? `${amount} की छूट` : `${amount} off`;
}

export const languageOf = (acceptLanguage) => (/^\s*hi\b/i.test(acceptLanguage ?? '') ? 'hi' : 'en');

export function createOfferService({ db, clock = () => new Date() }) {
  const coupons = db.collection(COUPONS);
  const assignments = db.collection(COUPON_ASSIGNMENTS);
  const usage = db.collection(COUPON_USAGE);
  const profiles = db.collection(CUSTOMER_PROFILES);
  const addresses = db.collection(CUSTOMER_ADDRESSES);
  const orders = db.collection(ORDERS);
  const products = db.collection(PRODUCTS);

  // The names a bundle or free-item offer is described with.
  async function namesFor(shown, lang) {
    const ids = shown
      .filter((c) => c.discountType === 'BUNDLE' || c.discountType === 'FREE_ITEM')
      .flatMap((c) => [...(c.productIds ?? []), ...(c.requiredProductIds ?? [])]);
    const rows = ids.length ? await products.find({ _id: { $in: ids } }, { projection: { name: 1 } }).toArray() : [];
    const byId = new Map(rows.map((p) => [String(p._id), p.name?.[lang] ?? p.name?.en]));
    return (id) => byId.get(id);
  }

  return Object.freeze({
    async list({ user, query, personalOnly, lang }) {
      const limit = parseLimit(query.limit);
      const cursor = query.cursor !== undefined ? decodeCursor(query.cursor) : null;
      const at = clock();
      const profile = await profiles.findOne({ userId: user._id });
      const types = profile?.customerTypes ?? [];
      const address = await addresses.findOne(
        { customerUserId: user._id, isActive: true },
        { sort: { isDefault: -1, createdAt: 1, _id: 1 } },
      );
      const mine = await assignments.find({ customerUserId: user._id, status: 'ACTIVE' }).toArray();
      const assigned = new Set(mine.map((a) => String(a.couponId)));
      const filter = { status: 'PUBLISHED', validUntil: { $gt: at } };
      if (personalOnly) filter._id = { $in: mine.map((a) => a.couponId) };
      const live =
        personalOnly && mine.length === 0
          ? []
          : await coupons.find(filter).sort({ createdAt: -1, _id: -1 }).limit(MAX_LIVE_OFFERS).toArray();
      const used = new Map((await usage.find({ customerUserId: user._id }).toArray()).map((u) => [String(u.couponId), Number(u.count)]));
      const isNewCustomer =
        live.some((c) => c.targeting?.newUsersOnly === true) &&
        (await orders.findOne({ customerUserId: user._id, status: { $nin: ['REJECTED', 'CANCELLED'] } }, { projection: { _id: 1 } })) ===
          null;

      const offers = [];
      for (const c of live) {
        const isAssigned = assigned.has(String(c._id));
        // The reasons for each approved type; the offer shows the type that fits best.
        const tries = (types.length ? types : [null]).map((customerType) =>
          eligibilityReasons(
            c,
            {
              customerId: user._id,
              customerType,
              pinCodeId: address?.pinCodeId ?? null,
              districtId: address?.districtId ?? null,
              assigned: isAssigned,
              isNewCustomer,
              usedByCustomer: used.get(String(c._id)) ?? 0,
            },
            at,
          ),
        );
        const best = tries.reduce((a, b) => (b.length < a.length ? b : a));
        if (!personalOnly && !isAssigned && best.some((r) => TARGETING_REASONS.includes(r))) continue;
        offers.push({ c, best, isAssigned });
      }
      let rest = offers;
      if (cursor)
        rest = offers.filter(
          ({ c }) => c.createdAt < cursor.t || (c.createdAt.getTime() === cursor.t.getTime() && String(c._id) < String(cursor.i)),
        );
      const rows = rest.slice(0, limit + 1);
      const page = rows.slice(0, limit);
      const last = page[page.length - 1];
      const nameOf = await namesFor(
        page.map(({ c }) => c),
        lang,
      );
      return {
        items: page.map(({ c, best, isAssigned }) => ({
          couponId: String(c._id),
          ...(c.code ? { code: c.code } : {}),
          title: c.name[lang] ?? c.name.en,
          ...(discountSummary(c, lang, nameOf) ? { discountSummary: discountSummary(c, lang, nameOf) } : {}),
          assignedToMe: isAssigned,
          ...(c.validFrom ? { validFrom: iso(c.validFrom) } : {}),
          ...(c.validUntil ? { validTo: iso(c.validUntil) } : {}),
          eligibility: { eligible: best.length === 0, ...(best.length ? { reasons: best } : {}) },
        })),
        nextCursor: rows.length > limit ? encodeCursor(last.c) : null,
      };
    },
  });
}
