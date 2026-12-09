// Price resolution (D-0114), pure. Given the published rules that already match a product, customer type and PIN code, pick the
// one price that applies. There is NO fallback price: when nothing matches, the answer is null and the customer sees "Contact Us".
// Order of preference (Blueprint 5.3.7): a rule for the exact variant before one for the whole product, and inside that a rule for
// the customer's pricing class before a rule with no class. Then a quantity slab. Overlapping rules cannot exist (publish refuses).

const QUANTITY = /^\d{1,12}(\.\d{1,6})?$/;

/** Quantity text -> millionths (BigInt), or a reason it is refused. `precision` is the unit's allowed decimal places. */
export function quantityMicro(text, precision) {
  if (typeof text !== 'string' || !QUANTITY.test(text)) return { ok: false, reason: 'QUANTITY_NOT_VALID' };
  const [whole, frac = ''] = text.split('.');
  if (frac.replace(/0+$/, '').length > precision) return { ok: false, reason: 'QUANTITY_PRECISION' };
  const micro = BigInt(whole) * 1_000_000n + BigInt(frac.padEnd(6, '0'));
  return micro > 0n ? { ok: true, micro } : { ok: false, reason: 'QUANTITY_NOT_VALID' };
}

const micro = (t) => quantityMicro(t, 6).micro;

/** The unit price in paise for a quantity under one rule, or null when the rule has no price for that quantity. */
export function priceUnderRule(rule, qty) {
  if (rule.quantitySlabs.length === 0) return rule.unitPricePaise;
  const slab = rule.quantitySlabs.find(
    (s) => micro(s.minimumQuantity) <= qty && (s.maximumQuantity === null || qty < micro(s.maximumQuantity)),
  );
  return slab ? slab.unitPricePaise : null;
}

const inWindow = (r, now) => r.effectiveFrom <= now && (r.effectiveTo === null || now < r.effectiveTo);
const same = (a, b) => String(a ?? '') === String(b ?? '');

/**
 * rules: stored PUBLISHED rules of the product (any variant, class, window). Returns { rule, unitPricePaise } or null.
 * classId: the customer's effective pricing class (or null). A group with a rule but no price for the quantity ends the search.
 */
export function resolvePrice({ rules, variantId = null, classId = null, qty, now }) {
  const live = rules.filter((r) => inWindow(r, now));
  const variants = variantId ? [variantId, null] : [null];
  const classes = classId ? [classId, null] : [null];
  for (const v of variants)
    for (const c of classes) {
      const rule = live.find((r) => same(r.variantId, v) && same(r.pricingClassId, c));
      if (rule) {
        const unitPricePaise = priceUnderRule(rule, qty);
        return unitPricePaise === null ? null : { rule, unitPricePaise };
      }
    }
  return null;
}

/** unit price (paise per unit) x quantity, in whole paise, rounded half up (proposal, D-0114); null when it would not fit a safe whole number. */
export function lineTotalPaise(unitPricePaise, qty) {
  const total = (BigInt(unitPricePaise) * qty + 500_000n) / 1_000_000n;
  return total > BigInt(Number.MAX_SAFE_INTEGER) ? null : Number(total);
}
