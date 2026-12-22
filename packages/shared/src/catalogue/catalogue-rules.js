// Catalogue masters: units of measure, pricing classes, categories (PRD 5, 9; Blueprint 5.3.6; D-0111). Pure rules.
// The contract gives few limits for these, so the limits below are PROPOSALS recorded in D-0111.
export const UNIT_CODE = /^[A-Z0-9_]{1,20}$/;
export const MASTER_CODE = /^[A-Z0-9_-]{2,40}$/;
export const MAX_CATEGORY_DEPTH = 2; // a category, and sub-categories directly under it (Blueprint 5.2: "categories/subcategories")

const clean = (v) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : null);

/** { en, hi } with both texts present. Returns the cleaned pair or null. */
export function cleanBilingual(v, max = 200) {
  if (!v || typeof v !== 'object') return null;
  const en = clean(v.en);
  const hi = clean(v.hi);
  if (!en || !hi || en.length > max || hi.length > max) return null;
  return { en, hi };
}

/** A positive exact decimal such as "1000" or "0.001". At most 12 digits before and 6 after the point. */
export function positiveDecimal(text) {
  if (typeof text !== 'string' || !/^\d{1,12}(\.\d{1,6})?$/.test(text)) return null;
  return /[1-9]/.test(text) ? text : null;
}

const bad = (field, reason) => ({ ok: false, field, reason });

/** A unit as sent (create or edit). Answers { ok:true, value } or { ok:false, field, reason }. */
export function checkUnit(body) {
  if (typeof body.code !== 'string' || !UNIT_CODE.test(body.code)) return bad('code', 'CODE_FORMAT');
  const name = cleanBilingual(body.name);
  if (!name) return bad('name', 'NAME_BOTH_LANGUAGES');
  if (!Number.isInteger(body.precision) || body.precision < 0 || body.precision > 6) return bad('precision', 'PRECISION_RANGE');
  const hasBase = body.baseUnitCode !== undefined;
  const hasFactor = body.conversionFactor !== undefined;
  if (hasBase !== hasFactor) return bad(hasBase ? 'conversionFactor' : 'baseUnitCode', 'BASE_AND_FACTOR_TOGETHER');
  const value = { code: body.code, name, precision: body.precision, baseUnitCode: null, conversionFactor: null };
  if (hasBase) {
    if (typeof body.baseUnitCode !== 'string' || !UNIT_CODE.test(body.baseUnitCode)) return bad('baseUnitCode', 'CODE_FORMAT');
    if (body.baseUnitCode === body.code) return bad('baseUnitCode', 'NOT_ITSELF');
    const factor = positiveDecimal(body.conversionFactor);
    if (factor === null) return bad('conversionFactor', 'POSITIVE_DECIMAL');
    value.baseUnitCode = body.baseUnitCode;
    value.conversionFactor = factor;
  }
  if (body.isActive !== undefined) {
    if (typeof body.isActive !== 'boolean') return bad('isActive', 'NOT_BOOLEAN');
    value.isActive = body.isActive;
  }
  return { ok: true, value };
}

/** What may change on an existing unit: its name, its precision and whether it is active. The code and the conversion never change. */
export function unitEditProblem(stored, checked) {
  if (stored.code !== checked.code) return 'CODE_IS_FIXED';
  if ((stored.baseUnitCode ?? null) !== checked.baseUnitCode) return 'CONVERSION_IS_FIXED';
  if ((stored.conversionFactor ?? null) !== checked.conversionFactor) return 'CONVERSION_IS_FIXED';
  return null;
}

export function checkPricingClass(body) {
  if (typeof body.code !== 'string' || !MASTER_CODE.test(body.code)) return bad('code', 'CODE_FORMAT');
  const name = cleanBilingual(body.name);
  if (!name) return bad('name', 'NAME_BOTH_LANGUAGES');
  if (body.status !== 'ACTIVE' && body.status !== 'INACTIVE') return bad('status', 'STATUS_NOT_VALID');
  const value = { code: body.code, name, status: body.status };
  if (body.description !== undefined) {
    const d = cleanBilingual(body.description, 1000);
    if (!d) return bad('description', 'NAME_BOTH_LANGUAGES');
    value.description = d;
  }
  return { ok: true, value };
}

export function checkCategory(body) {
  if (typeof body.code !== 'string' || !MASTER_CODE.test(body.code)) return bad('code', 'CODE_FORMAT');
  const name = cleanBilingual(body.name);
  if (!name) return bad('name', 'NAME_BOTH_LANGUAGES');
  const value = { code: body.code, name, parentId: body.parentId ?? null, sortOrder: 0 };
  if (body.description !== undefined) {
    const d = cleanBilingual(body.description, 1000);
    if (!d) return bad('description', 'NAME_BOTH_LANGUAGES');
    value.description = d;
  }
  if (body.sortOrder !== undefined) {
    if (!Number.isInteger(body.sortOrder) || body.sortOrder < 0 || body.sortOrder > 100000) return bad('sortOrder', 'SORT_ORDER_RANGE');
    value.sortOrder = body.sortOrder;
  }
  if (body.isActive !== undefined) {
    if (typeof body.isActive !== 'boolean') return bad('isActive', 'NOT_BOOLEAN');
    value.isActive = body.isActive;
  }
  return { ok: true, value };
}

/** Status is moved only by publish and archive, never by the edit: an `isActive` that disagrees with the status is refused. */
export const categoryActivityProblem = (status, isActive) =>
  isActive === undefined || isActive === (status !== 'INACTIVE') ? null : 'USE_PUBLISH_OR_ARCHIVE';

/** parent depth: 1 for a top-level category. */
export const depthProblem = (parentDepth) => (parentDepth + 1 > MAX_CATEGORY_DEPTH ? 'TOO_DEEP' : null);

export const MAX_SCHEDULE_DAYS = 365;
/**
 * Publishing a product or category (PRD 9.4; D-0275): now, or at a time from one minute to a year ahead. Exactly one of the two.
 * The value is { at }, where `at` is null for "now".
 */
export function checkScheduledPublish(body, now) {
  if (body.publishAt === undefined)
    return body.publishNow === true ? { ok: true, value: { at: null } } : bad('publishNow', 'PUBLISH_NOW_REQUIRED');
  if (body.publishNow === true) return bad('publishAt', 'NOT_WITH_PUBLISH_NOW');
  const at = typeof body.publishAt === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(body.publishAt) ? new Date(body.publishAt) : null;
  if (!at || Number.isNaN(at.getTime())) return bad('publishAt', 'DATE_NOT_VALID');
  if (at.getTime() < now.getTime() + 60_000 || at.getTime() > now.getTime() + MAX_SCHEDULE_DAYS * 86_400_000)
    return bad('publishAt', 'MUST_BE_IN_THE_NEXT_YEAR');
  return { ok: true, value: { at } };
}

/** Publish request for a price rule: "now" only; a rule is scheduled by its own start date (effectiveFrom). */
export function checkPublish(body) {
  if (body.publishAt !== undefined) return bad('publishAt', 'SCHEDULING_NOT_BUILT');
  if (body.publishNow !== true) return bad('publishNow', 'PUBLISH_NOW_REQUIRED');
  return { ok: true };
}
