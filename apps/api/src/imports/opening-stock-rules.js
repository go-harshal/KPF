// Opening stock import rules (D-0186), pure: the columns, the mapping check and the row checks. No database, no file.
import { inventoryRules, priceResolver } from '@kpf/shared';

export const OPENING_STOCK_MAX_ROWS = 500;
export const FIELDS = Object.freeze(['sku', 'variantCode', 'quantity']);
const REQUIRED_FIELDS = Object.freeze(['sku', 'quantity']);
// The template the web portal offers; the order is only a convenience, the mapping decides what each column means.
export const TEMPLATE_COLUMNS = Object.freeze(['sku', 'variant_code', 'quantity']);

/** The mapping is { field: "file column heading" }. Returns { ok, columns: { field: columnIndex } } or { ok:false, errors:[{path,message}] }. */
export function checkMapping(mapping, header, fields = FIELDS, required = REQUIRED_FIELDS) {
  const errors = [];
  if (!mapping || typeof mapping !== 'object' || Array.isArray(mapping))
    return { ok: false, errors: [{ path: 'mapping', message: 'MUST_BE_AN_OBJECT' }] };
  const names = header.map((h) => h.trim().toLowerCase());
  const columns = {};
  const used = new Set();
  for (const [field, heading] of Object.entries(mapping)) {
    if (!fields.includes(field)) {
      errors.push({ path: `mapping.${field}`, message: 'FIELD_NOT_KNOWN' });
      continue;
    }
    if (typeof heading !== 'string') {
      errors.push({ path: `mapping.${field}`, message: 'MUST_BE_TEXT' });
      continue;
    }
    const at = names.indexOf(heading.trim().toLowerCase());
    if (at < 0) errors.push({ path: `mapping.${field}`, message: 'COLUMN_NOT_IN_FILE' });
    else if (used.has(at)) errors.push({ path: `mapping.${field}`, message: 'COLUMN_USED_TWICE' });
    else {
      used.add(at);
      columns[field] = at;
    }
  }
  for (const f of required) if (!(f in mapping)) errors.push({ path: `mapping.${f}`, message: 'FIELD_REQUIRED' });
  return errors.length ? { ok: false, errors } : { ok: true, columns };
}

const SKU = /^[A-Z0-9][A-Z0-9_-]{1,63}$/;
const VARIANT = /^[A-Z0-9_-]{1,30}$/;

/** The text of one row, read through the mapping. Returns { sku, variantCode, quantity } with trimmed text. */
export function readRow(cells, columns) {
  const at = (f) => (f in columns ? (cells[columns[f]] ?? '').trim() : '');
  return { sku: at('sku').toUpperCase(), variantCode: at('variantCode').toUpperCase(), quantity: at('quantity') };
}

/**
 * Checks one row against the product it names. `product` is null when the SKU is unknown.
 * Returns { ok:true, value:{ productId, variantId|null, unitCode, quantity } } or { ok:false, field, code }.
 */
export function checkRow(row, product, precision) {
  if (!SKU.test(row.sku)) return { ok: false, field: 'sku', code: 'SKU_NOT_VALID' };
  if (!product) return { ok: false, field: 'sku', code: 'PRODUCT_NOT_FOUND' };
  if (product.status === 'ARCHIVED') return { ok: false, field: 'sku', code: 'PRODUCT_ARCHIVED' };
  let variantId = null;
  if (product.variants.length > 0) {
    if (row.variantCode === '') return { ok: false, field: 'variantCode', code: 'VARIANT_REQUIRED' };
    if (!VARIANT.test(row.variantCode)) return { ok: false, field: 'variantCode', code: 'VARIANT_CODE_NOT_VALID' };
    const v = product.variants.find((x) => x.code === row.variantCode);
    if (!v || !v.isActive) return { ok: false, field: 'variantCode', code: 'VARIANT_NOT_FOUND_OR_INACTIVE' };
    variantId = String(v._id);
  } else if (row.variantCode !== '') {
    return { ok: false, field: 'variantCode', code: 'PRODUCT_HAS_NO_VARIANTS' };
  }
  const q = priceResolver.quantityMicro(row.quantity, precision);
  if (!q.ok) return { ok: false, field: 'quantity', code: q.reason };
  return {
    ok: true,
    value: {
      productId: String(product._id),
      variantId,
      unitCode: product.unitCode,
      quantity: inventoryRules.normalizeDecimal(row.quantity),
    },
  };
}
