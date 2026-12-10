// Stock records carry product and variant ids only. This turns the catalogue list into a lookup so the stock screens can show names.
// Nothing here guesses: an id that is not in the catalogue answer is shown as the id itself.

import { formatCount } from './format.js';

const pick = (bilingual, lang) => bilingual?.[lang] || bilingual?.en || bilingual?.hi || '';

/** Builds a lookup from a list of product resources. */
export function indexProducts(items = []) {
  const byId = new Map();
  for (const p of items) {
    if (!p?.id) continue;
    byId.set(String(p.id), p);
  }
  return byId;
}

/** "Name" or "Name - Variant" (plus the SKU when known) for a product id and optional variant id. */
export function productLabel(index, productId, variantId, lang = 'en') {
  const product = index?.get(String(productId));
  if (!product) return { name: String(productId), sku: '', known: false };
  const base = pick(product.name, lang) || String(productId);
  const variant = variantId ? (product.variants ?? []).find((v) => String(v.id) === String(variantId)) : undefined;
  if (variantId && !variant) return { name: `${base} - ${variantId}`, sku: product.sku ?? '', known: true };
  return {
    name: variant ? `${base} - ${pick(variant.name, lang) || variant.code || variantId}` : base,
    sku: product.sku ?? '',
    known: true,
  };
}

/** Quantities come as decimal text ("12.500", "-4"). Shown with the digits the server sent: no rounding, no float maths. */
export function quantityText(value, lang = 'en') {
  if (typeof value !== 'string' || !/^-?\d+(\.\d+)?$/.test(value)) return '-';
  const negative = value.startsWith('-');
  const [whole, fraction] = (negative ? value.slice(1) : value).split('.');
  const grouped = formatCount(whole, lang);
  if (grouped === '-') return '-';
  return `${negative ? '-' : ''}${grouped}${fraction ? `.${fraction}` : ''}`;
}
