// What the receipt form checks before it sends anything. The API checks everything again; this only saves a round trip and gives
// the same reason codes. The quantity pattern is the API's: up to 12 digits, optionally up to 6 decimals, above zero.
const QUANTITY = /^\d{1,12}(\.\d{1,6})?$/;

/** The problems with what was typed, as the same codes the API uses. `product` is the chosen product resource (or undefined). */
export function receiptProblems(fields, product) {
  const out = [];
  if (!product) out.push('PRODUCT_NOT_FOUND');
  else if ((product.variants ?? []).length > 0 && !fields.variantId) out.push('VARIANT_REQUIRED');
  const quantity = fields.quantity.trim();
  if (!QUANTITY.test(quantity) || /^0+(\.0*)?$/.test(quantity)) out.push('QUANTITY_NOT_VALID');
  const reference = fields.reference.trim();
  if (reference.length > 100) out.push('REFERENCE_LENGTH');
  if (fields.source === 'ADJUSTMENT_REVERSAL' && !reference) out.push('REFERENCE_REQUIRED');
  const reason = fields.reason.trim();
  if (reason.length < 3 || reason.length > 500) out.push('REASON_LENGTH');
  return out;
}
