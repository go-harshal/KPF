// Products and variants (PRD 9; Blueprint 5.3.6; D-0112). Pure rules. No tax code, GST rate or price is ever assumed: a product
// may be saved as a draft without them, and publishing is blocked until they are entered.
import { cleanBilingual } from './catalogue-rules.js';

export const SKU = /^[A-Z0-9][A-Z0-9_-]{1,63}$/;
export const VARIANT_CODE = /^[A-Z0-9_-]{1,30}$/;
export const HSN_LIKE = /^[0-9]{4,8}$/; // the shape of a tax classification code (4 to 8 digits); WHICH code is the owner's / tax adviser's to supply
export const CUSTOMER_TYPES = Object.freeze(['TRADER', 'RESTAURANT', 'SHOP_OWNER', 'CUSTOMER']);
export const MAX_VARIANTS = 30;
export const MAX_IMAGES = 8;
export const MAX_PIN_CODES = 500;

const bad = (field, reason) => ({ ok: false, field, reason });
const isId = (v) => typeof v === 'string' && /^[0-9a-f]{24}$/.test(v);
const uniqueIds = (list, max) => Array.isArray(list) && list.length <= max && list.every(isId) && new Set(list).size === list.length;

/** One variant as sent. Returns { ok:true, value } or { ok:false, field, reason }. */
export function checkVariant(v, path = 'variants') {
  if (!v || typeof v !== 'object') return bad(path, 'NOT_AN_OBJECT');
  if (typeof v.code !== 'string' || !VARIANT_CODE.test(v.code)) return bad(`${path}.code`, 'CODE_FORMAT');
  const name = cleanBilingual(v.name);
  if (!name) return bad(`${path}.name`, 'NAME_BOTH_LANGUAGES');
  if (v.isActive !== undefined && typeof v.isActive !== 'boolean') return bad(`${path}.isActive`, 'NOT_BOOLEAN');
  const attributes = {};
  if (v.attributes !== undefined) {
    if (!v.attributes || typeof v.attributes !== 'object' || Array.isArray(v.attributes)) return bad(`${path}.attributes`, 'NOT_AN_OBJECT');
    const entries = Object.entries(v.attributes);
    if (entries.length > 10) return bad(`${path}.attributes`, 'TOO_MANY');
    for (const [k, val] of entries) {
      if (typeof val !== 'string' || val.length === 0 || val.length > 100 || !/^[A-Za-z0-9_ -]{1,40}$/.test(k))
        return bad(`${path}.attributes`, 'ATTRIBUTE_FORMAT');
      attributes[k] = val.trim();
    }
  }
  // Both languages, like every other text a customer reads (owner, 2026-12-23): the Hindi map has the same names, each with the
  // Hindi name and value.
  const attributesHi = {};
  const names = Object.keys(attributes);
  const hindi = v.attributesHi;
  if (hindi !== undefined && (!hindi || typeof hindi !== 'object' || Array.isArray(hindi)))
    return bad(`${path}.attributesHi`, 'NOT_AN_OBJECT');
  if (Object.keys(hindi ?? {}).length !== names.length) return bad(`${path}.attributesHi`, 'ATTRIBUTE_HINDI');
  for (const k of names) {
    const pair = hindi && Object.hasOwn(hindi, k) ? hindi[k] : null;
    const label = typeof pair?.name === 'string' ? pair.name.trim() : '';
    const value = typeof pair?.value === 'string' ? pair.value.trim() : '';
    if (!label || !value || label.length > 40 || value.length > 100) return bad(`${path}.attributesHi`, 'ATTRIBUTE_HINDI');
    attributesHi[k] = { name: label, value };
  }
  return { ok: true, value: { code: v.code, name, attributes, attributesHi, isActive: v.isActive ?? true } };
}

/** A list of variants (the variants operation, or the definitions on create). Codes are unique inside the list. */
export function checkVariantList(list, path = 'variants') {
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_VARIANTS) return bad(path, 'VARIANT_COUNT');
  const out = [];
  const seen = new Set();
  for (const [i, v] of list.entries()) {
    const c = checkVariant(v, `${path}[${i}]`);
    if (!c.ok) return c;
    if (seen.has(c.value.code)) return bad(`${path}[${i}].code`, 'DUPLICATE_CODE');
    seen.add(c.value.code);
    out.push(c.value);
  }
  return { ok: true, value: out };
}

/** A product as sent for create or edit. `variantDefinitions` are checked here too (create only; the caller refuses them on edit). */
export function checkProduct(body) {
  if (typeof body.sku !== 'string' || !SKU.test(body.sku)) return bad('sku', 'SKU_FORMAT');
  const name = cleanBilingual(body.name);
  if (!name) return bad('name', 'NAME_BOTH_LANGUAGES');
  if (!isId(body.categoryId)) return bad('categoryId', 'ID_NOT_VALID');
  if (!isId(body.unitId)) return bad('unitId', 'ID_NOT_VALID');
  if (body.visibility !== 'VISIBLE' && body.visibility !== 'HIDDEN') return bad('visibility', 'VISIBILITY_NOT_VALID');
  const value = { sku: body.sku, name, categoryId: body.categoryId, unitId: body.unitId, visibility: body.visibility };
  // PRD 8.2: whether it can be ordered is separate from whether it is shown. Left out on a change, the saved setting stays.
  if (body.orderable !== undefined) {
    if (typeof body.orderable !== 'boolean') return bad('orderable', 'TRUE_OR_FALSE');
    value.orderable = body.orderable;
  }
  for (const f of ['description', 'storageInstructions', 'qualityInformation']) {
    if (body[f] === undefined) continue;
    const t = cleanBilingual(body[f], 5000);
    if (!t) return bad(f, 'NAME_BOTH_LANGUAGES');
    value[f] = t;
  }
  const s = body.serviceability;
  if (!s || typeof s !== 'object') return bad('serviceability', 'REQUIRED');
  const pins = s.pinCodeIds ?? [];
  const types = s.customerTypes ?? [];
  if (!uniqueIds(pins, MAX_PIN_CODES)) return bad('serviceability.pinCodeIds', 'IDS_NOT_VALID');
  if (!Array.isArray(types) || new Set(types).size !== types.length || !types.every((t) => CUSTOMER_TYPES.includes(t)))
    return bad('serviceability.customerTypes', 'CUSTOMER_TYPES_NOT_VALID');
  value.serviceability = { pinCodeIds: pins, customerTypes: types };
  const images = body.imageAssetIds ?? [];
  if (!uniqueIds(images, MAX_IMAGES)) return bad('imageAssetIds', 'IDS_NOT_VALID');
  value.imageAssetIds = images;
  if (body.taxCode !== undefined) {
    if (typeof body.taxCode !== 'string' || !HSN_LIKE.test(body.taxCode)) return bad('taxCode', 'TAX_CODE_FORMAT');
    value.taxCode = body.taxCode;
  }
  if (body.gstRateBps !== undefined) {
    if (!Number.isInteger(body.gstRateBps) || body.gstRateBps < 0 || body.gstRateBps > 10000) return bad('gstRateBps', 'RATE_RANGE');
    value.gstRateBps = body.gstRateBps;
  }
  if (body.variantDefinitions !== undefined) {
    const v = checkVariantList(body.variantDefinitions, 'variantDefinitions');
    if (!v.ok) return v;
    value.variantDefinitions = v.value;
  }
  return { ok: true, value };
}

/**
 * Why a product cannot be published (or stay published). `ctx` = { categoryStatus, unitActive }.
 * Each reason names missing owner data or a broken link; nothing is guessed. An empty list means it may be published.
 */
export function publishProblems(product, ctx) {
  const out = [];
  if (ctx.categoryStatus !== 'PUBLISHED') out.push('CATEGORY_NOT_PUBLISHED');
  if (!ctx.unitActive) out.push('UNIT_NOT_ACTIVE');
  if (!product.taxCode) out.push('TAX_CODE_MISSING');
  if (product.gstRateBps === null || product.gstRateBps === undefined) out.push('GST_RATE_MISSING');
  if (product.serviceability.customerTypes.length === 0) out.push('NO_CUSTOMER_TYPE');
  if (product.serviceability.pinCodeIds.length === 0) out.push('NO_PIN_CODE');
  if (product.variants.length > 0 && !product.variants.some((v) => v.isActive)) out.push('NO_ACTIVE_VARIANT');
  return out;
}

/** Merge variants by code: an existing code is updated, a new code is added, nothing is removed (deactivate instead). */
export function mergeVariants(current, incoming, newId) {
  const byCode = new Map(current.map((v) => [v.code, v]));
  const out = current.map((v) => ({ ...v }));
  for (const v of incoming) {
    if (byCode.has(v.code)) {
      const i = out.findIndex((x) => x.code === v.code);
      out[i] = { ...out[i], name: v.name, attributes: v.attributes, attributesHi: v.attributesHi, isActive: v.isActive };
    } else
      out.push({ _id: newId(), code: v.code, name: v.name, attributes: v.attributes, attributesHi: v.attributesHi, isActive: v.isActive });
  }
  return out.length > MAX_VARIANTS ? null : out;
}
