// Stock entry forms (screen A14): the opening balance and adjustments (receipts have their own form, receipt-rules.js). These checks repeat what the API checks so the person
// hears the problem in words before anything is sent; the API decides. Quantities stay decimal TEXT, never floating point.
const QUANTITY = /^\d+(\.\d+)?$/;
const SIGNED = /^-?\d+(\.\d+)?$/;

/** Products stock can be posted for (not archived). */
export const stockProducts = (products) => products.filter((p) => p.status !== 'ARCHIVED');

/** The variants stock is kept for. A product with variants keeps stock per variant; one without keeps it for the product. */
export const activeVariants = (product) => (product?.variants ?? []).filter((v) => v.isActive !== false);
export const hasVariants = (product) => (product?.variants ?? []).length > 0;

const trimmed = (v) => String(v ?? '').trim();

/** null when `text` is a positive amount (or, for `signed`, a non-zero one) within the unit's decimal places; otherwise a problem code. */
export function quantityProblem(text, precision, { signed = false } = {}) {
  const t = trimmed(text);
  if (!(signed ? SIGNED : QUANTITY).test(t)) return 'QUANTITY_NOT_VALID';
  const body = t.startsWith('-') ? t.slice(1) : t;
  const [whole, frac = ''] = body.split('.');
  if (!/[1-9]/.test(whole + frac)) return 'QUANTITY_NOT_VALID';
  if (frac.replace(/0+$/, '').length > precision) return 'QUANTITY_PRECISION';
  if (whole.replace(/^0+/, '').length > 9) return 'QUANTITY_TOO_LARGE';
  return null;
}

function common(form, product, precision, problems, signedKey) {
  if (!product) problems.push('PRODUCT_REQUIRED');
  else if (hasVariants(product) && !form.variantId) problems.push('VARIANT_REQUIRED');
  const q = quantityProblem(form[signedKey], precision, { signed: signedKey === 'quantityDelta' });
  if (q) problems.push(q);
  const reason = trimmed(form.reason);
  if (reason.length < 3 || reason.length > 500) problems.push('REASON_LENGTH');
}

/**
 * The opening balance: the first stock of a product or variant, posted once the farm location is confirmed.
 * Returns { body, problems }; body is only complete when there are no problems.
 */
export function checkOpeningForm(form, product, precision) {
  const problems = [];
  common(form, product, precision, problems, 'quantity');
  const reference = trimmed(form.reference);
  if (reference.length > 100) problems.push('REFERENCE_LENGTH');
  if (problems.length) return { body: null, problems: [...new Set(problems)] };
  const body = {
    productId: product.id,
    quantity: trimmed(form.quantity),
    unitCode: product.unitCode,
    source: 'OPENING_BALANCE',
    reason: trimmed(form.reason),
  };
  if (hasVariants(product)) body.variantId = form.variantId;
  if (reference) body.reference = reference;
  return { body, problems: [] };
}

/** An adjustment request: a signed amount (negative removes stock), a reason. Waits for a second person to approve. */
export function checkAdjustmentForm(form, product, precision) {
  const problems = [];
  common(form, product, precision, problems, 'quantityDelta');
  const category = form.category || 'ADJUSTMENT';
  if (category !== 'ADJUSTMENT' && !trimmed(form.quantityDelta).startsWith('-')) problems.push('MUST_REMOVE_STOCK');
  if (problems.length) return { body: null, problems: [...new Set(problems)] };
  const body = {
    productId: product.id,
    ...(category === 'ADJUSTMENT' ? {} : { category }),
    quantityDelta: trimmed(form.quantityDelta),
    unitCode: product.unitCode,
    reason: trimmed(form.reason),
  };
  if (hasVariants(product)) body.variantId = form.variantId;
  return { body, problems: [] };
}

/** Location form check. The API wants a name of 1 to 150 and an address of 5 to 500 characters. */
export function checkLocationForm(form) {
  const problems = [];
  const name = trimmed(form.name);
  const address = trimmed(form.address);
  if (name.length < 1 || name.length > 150) problems.push('NAME_LENGTH');
  if (address.length < 5 || address.length > 500) problems.push('ADDRESS_LENGTH');
  return problems.length ? { body: null, problems } : { body: { name, address, validated: Boolean(form.validated) }, problems: [] };
}

/**
 * The body of the location save. A location that has never been saved has version 0, and the API wants no expectedVersion then (the
 * contract's smallest version is 1).
 */
export const locationRequest = (body, version) => (version > 0 ? { ...body, expectedVersion: version } : body);

/** Like quantityProblem, but zero is allowed: a shelf can really be empty. Never negative. */
export function countedProblem(text, precision) {
  const t = trimmed(text);
  if (!QUANTITY.test(t)) return 'QUANTITY_NOT_VALID';
  const [whole, frac = ''] = t.split('.');
  if (frac.replace(/0+$/, '').length > precision) return 'QUANTITY_PRECISION';
  if (whole.replace(/^0+/, '').length > 9) return 'QUANTITY_TOO_LARGE';
  return null;
}

export const MAX_COUNT_LINES = 200;

/**
 * A stock count: when it was counted (Indian time typed in a date-time box, not in the future) and 1 to 200 lines, one per product and
 * variant, each with the quantity found on the shelf (zero allowed). `products` maps a product id to its product; `precisionOf` gives a
 * unit's decimal places. Returns { body, problems } where each problem is { code, line } (line is 1-based, or 0 for the whole form).
 */
export function checkCountForm(form, products, precisionOf, toIso, now) {
  const problems = [];
  const at = toIso(form.countedAt);
  if (!at) problems.push({ code: 'DATE_TIME_NOT_VALID', line: 0 });
  else if (new Date(at) > now) problems.push({ code: 'COUNT_TIME_IN_FUTURE', line: 0 });
  if (form.lines.length < 1) problems.push({ code: 'LINES_REQUIRED', line: 0 });
  if (form.lines.length > MAX_COUNT_LINES) problems.push({ code: 'TOO_MANY_LINES', line: 0 });
  const seen = new Set();
  const lines = [];
  form.lines.forEach((l, i) => {
    const n = i + 1;
    const product = products.get(l.productId);
    if (!product) return problems.push({ code: 'PRODUCT_REQUIRED', line: n });
    if (hasVariants(product) && !l.variantId) return problems.push({ code: 'VARIANT_REQUIRED', line: n });
    const key = `${l.productId}:${hasVariants(product) ? l.variantId : ''}`;
    if (seen.has(key)) problems.push({ code: 'DUPLICATE_LINE', line: n });
    seen.add(key);
    const q = countedProblem(l.countedQuantity, precisionOf(product.unitCode));
    if (q) return problems.push({ code: q, line: n });
    lines.push({
      productId: product.id,
      ...(hasVariants(product) ? { variantId: l.variantId } : {}),
      countedQuantity: trimmed(l.countedQuantity),
      unitCode: product.unitCode,
    });
  });
  return problems.length ? { body: null, problems } : { body: { countedAt: at, lines }, problems: [] };
}
