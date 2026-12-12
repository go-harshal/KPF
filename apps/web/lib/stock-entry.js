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
  if (problems.length) return { body: null, problems: [...new Set(problems)] };
  const body = {
    productId: product.id,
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
