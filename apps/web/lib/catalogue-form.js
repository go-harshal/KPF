// The catalogue forms (products, variants, categories, units): what the person typed -> the request body, and back.
// The checks are the SAME functions the API runs (packages/shared), so the page cannot disagree with the server; the server still decides.
// Nothing here assumes a value: a blank optional box is left out of the request, and the GST rate and tax code are never filled in for you.
import { checkCategory, checkUnit } from '@kpf/shared/catalogue-rules';
import { checkProduct, checkVariantList, CUSTOMER_TYPES } from '@kpf/shared/product-rules';

export { CUSTOMER_TYPES };

const trim = (v) => String(v ?? '').trim();
/** A version as the quoted ETag the API expects in If-Match. */
export const quoted = (version) => `"${version}"`;

/** Both languages, or nothing when both boxes are blank (a half-filled pair is sent as typed and refused by the check). */
export function optionalBilingual(en, hi) {
  const e = trim(en);
  const h = trim(hi);
  return e === '' && h === '' ? undefined : { en: e, hi: h };
}
export const bilingual = (en, hi) => ({ en: trim(en), hi: trim(hi) });

/** "5" or "2.5" or "12.25" (a percent, at most 2 decimals) -> basis points. Blank means "not set". */
export function percentToBps(text) {
  const s = trim(text);
  if (s === '') return { ok: true, value: undefined };
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) return { ok: false, reason: 'PERCENT_FORMAT' };
  const [whole, fraction = ''] = s.split('.');
  const bps = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return bps > 10000 ? { ok: false, reason: 'RATE_RANGE' } : { ok: true, value: bps };
}
export const bpsToPercent = (bps) => (Number.isInteger(bps) ? (bps / 100).toFixed(2).replace(/\.?0+$/, '') : '');

// Which box a check's field belongs to.
const PRODUCT_FIELDS = {
  sku: 'sku',
  name: 'name',
  description: 'description',
  storageInstructions: 'storage',
  qualityInformation: 'quality',
  categoryId: 'categoryId',
  unitId: 'unitId',
  visibility: 'visibility',
  orderable: 'form',
  'serviceability.customerTypes': 'types',
  'serviceability.pinCodeIds': 'form',
  imageAssetIds: 'form',
  taxCode: 'taxCode',
  gstRateBps: 'gst',
};
const fieldOf = (map, path) => map[String(path).replace(/\[\d+\]/g, '')] ?? 'form';

// ---------------------------------------------------------------- products
export const emptyProduct = () => ({
  sku: '',
  nameEn: '',
  nameHi: '',
  descEn: '',
  descHi: '',
  storageEn: '',
  storageHi: '',
  qualityEn: '',
  qualityHi: '',
  categoryId: '',
  unitId: '',
  visibility: 'VISIBLE',
  orderable: true,
  types: [],
  pinCodeIds: [],
  imageAssetIds: [],
  taxCode: '',
  gst: '',
});

/** The boxes for an existing product (the staff read, which carries unitId and gstRateBps). */
export function productToForm(p) {
  return {
    sku: p.sku ?? '',
    nameEn: p.name?.en ?? '',
    nameHi: p.name?.hi ?? '',
    descEn: p.description?.en ?? '',
    descHi: p.description?.hi ?? '',
    storageEn: p.storageInstructions?.en ?? '',
    storageHi: p.storageInstructions?.hi ?? '',
    qualityEn: p.qualityInformation?.en ?? '',
    qualityHi: p.qualityInformation?.hi ?? '',
    categoryId: p.categoryId ?? '',
    unitId: p.unitId ?? '',
    visibility: p.visibility ?? 'VISIBLE',
    orderable: p.orderable !== false,
    types: CUSTOMER_TYPES.filter((t) => (p.serviceability?.customerTypes ?? []).includes(t)),
    pinCodeIds: [...(p.serviceability?.pinCodeIds ?? [])],
    imageAssetIds: [...(p.imageAssetIds ?? [])],
    taxCode: p.taxCode ?? '',
    gst: bpsToPercent(p.gstRateBps),
  };
}

/**
 * Checks the boxes and builds the request. Returns { ok, body } or { ok:false, problems:[{ field, reason }] }.
 */
export function checkProductForm(form) {
  const problems = [];
  const rate = percentToBps(form.gst);
  if (!rate.ok) problems.push({ field: 'gst', reason: rate.reason });
  const body = {
    sku: trim(form.sku),
    name: bilingual(form.nameEn, form.nameHi),
    categoryId: trim(form.categoryId),
    unitId: trim(form.unitId),
    visibility: form.visibility,
    orderable: form.orderable !== false,
    serviceability: {
      pinCodeIds: form.pinCodeIds,
      customerTypes: CUSTOMER_TYPES.filter((t) => form.types.includes(t)),
    },
    imageAssetIds: form.imageAssetIds,
  };
  for (const [key, en, hi] of [
    ['description', form.descEn, form.descHi],
    ['storageInstructions', form.storageEn, form.storageHi],
    ['qualityInformation', form.qualityEn, form.qualityHi],
  ]) {
    const v = optionalBilingual(en, hi);
    if (v) body[key] = v;
  }
  if (trim(form.taxCode) !== '') body.taxCode = trim(form.taxCode);
  if (rate.ok && rate.value !== undefined) body.gstRateBps = rate.value;
  const checked = checkProduct(body);
  if (!checked.ok) problems.push({ field: fieldOf(PRODUCT_FIELDS, checked.field), reason: checked.reason });
  return problems.length > 0 ? { ok: false, problems } : { ok: true, body };
}

// ---------------------------------------------------------------- variants
export const emptyVariant = () => ({ code: '', nameEn: '', nameHi: '', active: true, existing: false, details: '', detailsHi: '' });

// A variant's attributes (PRD 9.2) are typed one per line as "name: value". The limits are the server's.
const detailsText = (attributes) =>
  Object.entries(attributes ?? {})
    .map(([name, value]) => `${name}: ${value}`)
    .join('\n');
/** The typed lines -> { attributes }, or { reason } for a line without a name and a value, or a name written twice. */
export function parseDetails(text) {
  const attributes = {};
  for (const line of String(text ?? '').split('\n')) {
    if (line.trim() === '') continue;
    const at = line.indexOf(':');
    const name = line.slice(0, Math.max(at, 0)).trim();
    const value = line.slice(at + 1).trim();
    if (at < 0 || !name || !value || Object.hasOwn(attributes, name)) return { reason: 'ATTRIBUTE_LINE' };
    attributes[name] = value;
  }
  return { attributes };
}

export const variantsToRows = (list) =>
  (list ?? []).map((v) => ({
    code: v.code,
    nameEn: v.name?.en ?? '',
    nameHi: v.name?.hi ?? '',
    active: v.isActive !== false,
    existing: true,
    details: detailsText(v.attributes),
    detailsHi: detailsText(
      Object.fromEntries(
        Object.keys(v.attributes ?? {}).flatMap((k) => (v.attributesHi?.[k] ? [[v.attributesHi[k].name, v.attributesHi[k].value]] : [])),
      ),
    ),
  }));

/** The rows -> the variants request. The attributes box is what is kept: an emptied box clears them. */
export function checkVariantRows(rows) {
  const parsed = rows.map((r) => parseDetails(r.details));
  const hindi = rows.map((r) => parseDetails(r.detailsHi));
  const bad = rows.findIndex((_, i) => parsed[i].reason || hindi[i].reason);
  if (bad >= 0) return { ok: false, problems: [{ field: 'variants', row: bad, reason: 'ATTRIBUTE_LINE' }] };
  // The two boxes are read line by line: the first Hindi line is the first English one.
  const list = rows.map((r, i) => {
    const names = Object.keys(parsed[i].attributes);
    const pairs = Object.entries(hindi[i].attributes);
    const attributesHi = Object.fromEntries(pairs.map(([name, value], n) => [names[n] ?? `extra-${n}`, { name, value }]));
    return {
      code: trim(r.code),
      name: bilingual(r.nameEn, r.nameHi),
      isActive: r.active === true,
      ...(names.length > 0 ? { attributes: parsed[i].attributes } : {}),
      ...(pairs.length > 0 ? { attributesHi } : {}),
    };
  });
  const checked = checkVariantList(list);
  if (checked.ok) return { ok: true, body: list };
  const row = /\[(\d+)\]/.exec(checked.field);
  return { ok: false, problems: [{ field: 'variants', row: row ? Number(row[1]) : null, reason: checked.reason }] };
}

// ---------------------------------------------------------------- categories
export const emptyCategory = () => ({ code: '', nameEn: '', nameHi: '', descEn: '', descHi: '', parentId: '', sortOrder: '0' });
export const categoryToForm = (c) => ({
  code: c.code,
  nameEn: c.name?.en ?? '',
  nameHi: c.name?.hi ?? '',
  descEn: c.description?.en ?? '',
  descHi: c.description?.hi ?? '',
  parentId: c.parentId ?? '',
  sortOrder: String(c.sortOrder ?? 0),
});
const CATEGORY_FIELDS = { code: 'code', name: 'name', description: 'description', sortOrder: 'sortOrder', parentId: 'parentId' };

/** Status is never sent: it moves only by publish and archive. */
export function checkCategoryForm(form) {
  const sort = trim(form.sortOrder);
  if (!/^\d{1,6}$/.test(sort)) return { ok: false, problems: [{ field: 'sortOrder', reason: 'SORT_ORDER_RANGE' }] };
  const body = {
    code: trim(form.code),
    name: bilingual(form.nameEn, form.nameHi),
    parentId: trim(form.parentId) || null,
    sortOrder: Number(sort),
  };
  const d = optionalBilingual(form.descEn, form.descHi);
  if (d) body.description = d;
  const checked = checkCategory(body);
  return checked.ok
    ? { ok: true, body }
    : { ok: false, problems: [{ field: fieldOf(CATEGORY_FIELDS, checked.field), reason: checked.reason }] };
}

// ---------------------------------------------------------------- units
export const emptyUnit = () => ({ code: '', nameEn: '', nameHi: '', precision: '0', baseUnitCode: '', factor: '', isActive: true });
export const unitToForm = (u) => ({
  code: u.code,
  nameEn: u.name?.en ?? '',
  nameHi: u.name?.hi ?? '',
  precision: String(u.precision ?? 0),
  baseUnitCode: u.baseUnitCode ?? '',
  factor: u.conversionFactor ?? '',
  isActive: u.isActive !== false,
});
const UNIT_FIELDS = {
  code: 'code',
  name: 'name',
  precision: 'precision',
  baseUnitCode: 'baseUnitCode',
  conversionFactor: 'factor',
  isActive: 'isActive',
};

export function checkUnitForm(form) {
  const precision = trim(form.precision);
  if (!/^[0-9]$/.test(precision)) return { ok: false, problems: [{ field: 'precision', reason: 'PRECISION_RANGE' }] };
  const body = {
    code: trim(form.code),
    name: bilingual(form.nameEn, form.nameHi),
    precision: Number(precision),
    isActive: form.isActive === true,
  };
  if (trim(form.baseUnitCode) !== '') body.baseUnitCode = trim(form.baseUnitCode);
  if (trim(form.factor) !== '') body.conversionFactor = trim(form.factor);
  const checked = checkUnit(body);
  return checked.ok
    ? { ok: true, body }
    : { ok: false, problems: [{ field: fieldOf(UNIT_FIELDS, checked.field), reason: checked.reason }] };
}

/** The reasons an API refusal lists ([{ path, message }]) as form problems: the same shape the checks give. */
export function serverProblems(errors, map = PRODUCT_FIELDS) {
  return (errors ?? []).map((e) => ({ field: fieldOf({ ...map, ...UNIT_FIELDS, ...CATEGORY_FIELDS }, e.path), reason: e.message }));
}
