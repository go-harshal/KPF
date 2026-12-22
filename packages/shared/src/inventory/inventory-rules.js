// Inventory rules (D-0115), pure. Quantities are exact decimal text, never floating point, and never more decimal places than the
// product's unit allows. One central location only (Release 1); no reservations; stock never goes below zero by normal flow.
import { quantityMicro } from '../catalogue/price-resolver.js';

export const SOURCES = Object.freeze(['PRODUCTION_OUTPUT', 'OPENING_BALANCE', 'ADJUSTMENT_REVERSAL']);
const bad = (field, reason) => ({ ok: false, field, reason });
const HEX = /^[0-9a-f]{24}$/;
const text = (v, min, max) => (typeof v === 'string' && v.trim().length >= min && v.trim().length <= max ? v.trim() : null);

/** Decimal text without trailing zeros ("3.500" -> "3.5", "2.0" -> "2", "0.000" -> "0"). Input is a plain decimal string. */
export function normalizeDecimal(t) {
  const s = String(t);
  const neg = s.startsWith('-');
  const [w, f = ''] = (neg ? s.slice(1) : s).split('.');
  const frac = f.replace(/0+$/, '');
  const out = frac ? `${w}.${frac}` : w;
  return out === '0' ? '0' : neg ? `-${out}` : out;
}

const idsOf = (body) => {
  if (typeof body.productId !== 'string' || !HEX.test(body.productId)) return bad('productId', 'ID_NOT_VALID');
  if (body.variantId !== undefined && (typeof body.variantId !== 'string' || !HEX.test(body.variantId)))
    return bad('variantId', 'ID_NOT_VALID');
  return null;
};

/** A receipt or opening balance: a positive quantity within the unit's precision. */
export function checkReceipt(body, { precision, opening }) {
  const id = idsOf(body);
  if (id) return id;
  if (opening ? body.source !== 'OPENING_BALANCE' : !SOURCES.includes(body.source) || body.source === 'OPENING_BALANCE')
    return bad('source', opening ? 'SOURCE_MUST_BE_OPENING_BALANCE' : 'SOURCE_NOT_ALLOWED_HERE');
  const q = quantityMicro(body.quantity, precision);
  if (!q.ok) return bad('quantity', q.reason);
  const reason = text(body.reason, 3, 500);
  if (!reason) return bad('reason', 'REASON_LENGTH');
  let reference = null;
  if (body.reference !== undefined) {
    reference = text(body.reference, 1, 100);
    if (!reference) return bad('reference', 'REFERENCE_LENGTH');
  }
  if (body.source === 'ADJUSTMENT_REVERSAL' && !reference) return bad('reference', 'REFERENCE_REQUIRED');
  return {
    ok: true,
    value: {
      productId: body.productId,
      variantId: body.variantId ?? null,
      quantity: normalizeDecimal(body.quantity),
      reason,
      reference,
      source: body.source,
    },
  };
}

/** An adjustment: a signed, non-zero quantity within the unit's precision, a reason, and at most 5 evidence files. */
// Why stock changes by hand (PRD 11.2, D-0287). Wastage and stock issue only take stock out; an adjustment goes either way.
export const ADJUSTMENT_CATEGORIES = Object.freeze(['ADJUSTMENT', 'WASTAGE', 'STOCK_ISSUE']);

export function checkAdjustment(body, { precision }) {
  const id = idsOf(body);
  if (id) return id;
  if (typeof body.quantityDelta !== 'string' || !/^-?\d/.test(body.quantityDelta)) return bad('quantityDelta', 'QUANTITY_NOT_VALID');
  const negative = body.quantityDelta.startsWith('-');
  const q = quantityMicro(negative ? body.quantityDelta.slice(1) : body.quantityDelta, precision);
  if (!q.ok) return bad('quantityDelta', q.reason);
  const category = body.category ?? 'ADJUSTMENT';
  if (!ADJUSTMENT_CATEGORIES.includes(category)) return bad('category', 'CATEGORY_NOT_VALID');
  if (category !== 'ADJUSTMENT' && !negative) return bad('quantityDelta', 'MUST_REMOVE_STOCK');
  const reason = text(body.reason, 3, 500);
  if (!reason) return bad('reason', 'REASON_LENGTH');
  const evidence = body.evidenceAssetIds ?? [];
  if (
    !Array.isArray(evidence) ||
    evidence.length > 5 ||
    new Set(evidence).size !== evidence.length ||
    !evidence.every((e) => typeof e === 'string' && HEX.test(e))
  )
    return bad('evidenceAssetIds', 'EVIDENCE_NOT_VALID');
  return {
    ok: true,
    value: {
      productId: body.productId,
      variantId: body.variantId ?? null,
      quantityDelta: normalizeDecimal(body.quantityDelta),
      category,
      reason,
      evidenceAssetIds: evidence,
    },
  };
}

/** The location: a name and an address, both typed by the Super Admin; `validated` is their confirmation. */
export function checkLocation(body) {
  const name = text(body.name, 1, 150);
  if (!name) return bad('name', 'NAME_LENGTH');
  const address = text(body.address, 5, 500);
  if (!address) return bad('address', 'ADDRESS_LENGTH');
  if (typeof body.validated !== 'boolean') return bad('validated', 'VALIDATED_REQUIRED');
  return { ok: true, value: { name, address, validated: body.validated } };
}

export const MAX_COUNT_LINES = 200;

/**
 * A counted quantity in micro-units: like any stock quantity but zero is allowed (nothing was found on the shelf).
 * Returns { ok, micro } or { ok: false, reason }.
 */
export function countedMicro(text, precision) {
  if (typeof text === 'string' && /^0+(\.0*)?$/.test(text)) return { ok: true, micro: 0n };
  const q = quantityMicro(text, precision);
  return q.ok ? { ok: true, micro: q.micro } : q;
}

/**
 * The shape of a stock count (D-0124): when it was counted (not in the future) and between 1 and 200 lines, each naming a product (and
 * variant) once, with the counted quantity as text and the unit code. Product, variant, unit and precision are checked against the
 * catalogue by the service. Returns { ok, value: { countedAt: Date, lines } } or { ok: false, field, reason }.
 */
export function checkStockCountShape(body, now) {
  if (typeof body.countedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(body.countedAt)) return bad('countedAt', 'DATE_TIME_NOT_VALID');
  const countedAt = new Date(body.countedAt);
  if (Number.isNaN(countedAt.getTime())) return bad('countedAt', 'DATE_TIME_NOT_VALID');
  if (countedAt > now) return bad('countedAt', 'COUNT_TIME_IN_FUTURE');
  if (!Array.isArray(body.lines) || body.lines.length < 1) return bad('lines', 'LINES_REQUIRED');
  if (body.lines.length > MAX_COUNT_LINES) return bad('lines', 'TOO_MANY_LINES');
  const seen = new Set();
  const lines = [];
  for (const [i, l] of body.lines.entries()) {
    const id = idsOf(l ?? {});
    if (id) return bad(`lines[${i}].${id.field}`, id.reason);
    if (typeof l.countedQuantity !== 'string') return bad(`lines[${i}].countedQuantity`, 'QUANTITY_NOT_VALID');
    if (typeof l.unitCode !== 'string' || l.unitCode.length === 0) return bad(`lines[${i}].unitCode`, 'UNIT_REQUIRED');
    const key = `${l.productId}:${l.variantId ?? ''}`;
    if (seen.has(key)) return bad(`lines[${i}]`, 'DUPLICATE_LINE');
    seen.add(key);
    lines.push({ productId: l.productId, variantId: l.variantId ?? null, countedQuantity: l.countedQuantity, unitCode: l.unitCode });
  }
  return { ok: true, value: { countedAt, lines } };
}
