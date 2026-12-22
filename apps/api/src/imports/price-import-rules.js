// Price import rules (D-0254), pure: the columns, what one row says, and how rows become price rules. No database, no file.
// One row is one flat price. Rows with a min_quantity for the same product, variant, customer type, PIN code and class are the
// quantity slabs of one rule. No price is ever assumed: every number comes from the file.

export const PRICE_FIELDS = Object.freeze([
  'sku',
  'variantCode',
  'customerType',
  'pinCode',
  'pricingClass',
  'price',
  'minQuantity',
  'maxQuantity',
  'effectiveFrom',
]);
export const PRICE_REQUIRED_FIELDS = Object.freeze(['sku', 'customerType', 'pinCode', 'price']);
const CUSTOMER_TYPES = Object.freeze(['TRADER', 'RESTAURANT', 'SHOP_OWNER', 'CUSTOMER']);
const IST_OFFSET_MS = 330 * 60 * 1000;

export function readPriceRow(cells, columns) {
  const at = (f) => (f in columns ? (cells[columns[f]] ?? '').trim() : '');
  return {
    sku: at('sku').toUpperCase(),
    variantCode: at('variantCode').toUpperCase(),
    customerType: at('customerType')
      .toUpperCase()
      .replace(/[\s-]+/g, '_'),
    pinCode: at('pinCode'),
    pricingClass: at('pricingClass').toUpperCase(),
    price: at('price'),
    minQuantity: at('minQuantity'),
    maxQuantity: at('maxQuantity'),
    effectiveFrom: at('effectiveFrom'),
  };
}

/** Rupees as typed ("182" or "182.50") to whole paise, or null. No commas, signs or currency marks: a doubtful cell is refused. */
export function paiseOf(text) {
  const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(text);
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : null;
}

/**
 * The day a price starts, as YYYY-MM-DD in India. Blank or today means "from the moment it is posted" (null); a later day means
 * midnight India time of that day. Returns { ok, value } or { ok:false, code }.
 */
export function startOf(text, now) {
  if (text === '') return { ok: true, value: null };
  const at = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T00:00:00+05:30`) : null;
  // the round trip refuses days that do not exist (31 February)
  if (!at || Number.isNaN(at.getTime()) || new Date(at.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10) !== text)
    return { ok: false, code: 'DATE_NOT_VALID' };
  const today = new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
  if (text < today) return { ok: false, code: 'EFFECTIVE_FROM_IN_PAST' };
  return { ok: true, value: text === today ? null : at.toISOString() };
}

/** The checks a row can fail on its own. Returns { ok:true, value } or { ok:false, field, code }. */
export function checkPriceRow(row, now) {
  const bad = (field, code) => ({ ok: false, field, code });
  if (!/^[A-Z0-9][A-Z0-9_-]{1,63}$/.test(row.sku)) return bad('sku', 'SKU_NOT_VALID');
  if (!CUSTOMER_TYPES.includes(row.customerType)) return bad('customerType', 'CUSTOMER_TYPE_NOT_VALID');
  if (!/^[1-9]\d{5}$/.test(row.pinCode)) return bad('pinCode', 'PIN_CODE_NOT_VALID');
  const paise = paiseOf(row.price);
  if (paise === null || paise < 1) return bad('price', 'PRICE_NOT_VALID');
  if (row.minQuantity === '' && row.maxQuantity !== '') return bad('minQuantity', 'MIN_QUANTITY_REQUIRED');
  const start = startOf(row.effectiveFrom, now);
  if (!start.ok) return bad('effectiveFrom', start.code);
  return { ok: true, value: { paise, effectiveFrom: start.value } };
}

export const ruleKeyOf = (r) => [r.sku, r.variantCode, r.customerType, r.pinCode, r.pricingClass].join('|');

/**
 * Rows that passed, gathered into rules. Returns [{ rows, problem }] where problem is null or { field, code }:
 * the same key twice without quantities, mixed flat and slab rows, or slabs with different start days, refuse the whole group.
 */
export function groupPriceRows(rows) {
  const groups = new Map();
  for (const r of rows) {
    const key = ruleKeyOf(r);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  return [...groups.values()].map((list) => {
    const slabbed = list.filter((r) => r.minQuantity !== '');
    let problem = null;
    if (list.length > 1 && slabbed.length !== list.length) problem = { field: 'sku', code: 'DUPLICATE_IN_FILE' };
    const other = list.find((r) => r.effectiveFrom !== list[0].effectiveFrom);
    if (!problem && other) problem = { field: 'effectiveFrom', code: 'SLAB_DATES_DIFFER' };
    const sorted = slabbed.length === list.length ? [...list].sort((a, b) => Number(a.minQuantity) - Number(b.minQuantity)) : list;
    return { rows: sorted, problem };
  });
}
