// Product import rules (D-0263), pure: the columns and what one row says. No database, no file. One row is one product, created as a
// draft: nothing is published by an import. No tax code, GST rate, customer type or PIN code is ever assumed; an empty cell stays empty.
export const PRODUCT_FIELDS = Object.freeze([
  'sku',
  'nameEn',
  'nameHi',
  'categoryCode',
  'unitCode',
  'visibility',
  'customerTypes',
  'pinCodes',
  'taxCode',
  'gstPercent',
  'descriptionEn',
  'descriptionHi',
]);
export const PRODUCT_REQUIRED_FIELDS = Object.freeze(['sku', 'nameEn', 'nameHi', 'categoryCode', 'unitCode']);
export const PRODUCT_IMPORT_MAX_DESCRIPTION = 1000; // characters per language; a longer text is entered on the product page
const UPPER = new Set(['sku', 'categoryCode', 'unitCode', 'visibility', 'taxCode']);

export function readProductRow(cells, columns) {
  return Object.fromEntries(
    PRODUCT_FIELDS.map((f) => {
      const v = f in columns ? (cells[columns[f]] ?? '').trim() : '';
      return [f, UPPER.has(f) ? v.toUpperCase() : v];
    }),
  );
}

// "TRADER; SHOP_OWNER", "trader|shop owner" -> ['TRADER', 'SHOP_OWNER']; empty -> [].
const listOf = (text) => [
  ...new Set(
    text
      .split(/[;|,]/)
      .map((s) => s.trim())
      .filter(Boolean),
  ),
];

/** "5", "12.5", "0" -> basis points (500, 1250, 0); null when it is not a percentage from 0 to 100. */
export function gstBpsOf(text) {
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?\s*%?$/.exec(text);
  if (!m) return null;
  const bps = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return bps <= 10000 ? bps : null;
}

/** The checks a row can fail on its own. Returns { ok:true, value } or { ok:false, field, code }. */
export function checkProductRow(row) {
  const bad = (field, code) => ({ ok: false, field, code });
  for (const f of PRODUCT_REQUIRED_FIELDS) if (row[f] === '') return bad(f, 'FIELD_REQUIRED');
  if (!/^[A-Z0-9][A-Z0-9_-]{1,63}$/.test(row.sku)) return bad('sku', 'SKU_FORMAT');
  const visibility = row.visibility || 'VISIBLE';
  if (visibility !== 'VISIBLE' && visibility !== 'HIDDEN') return bad('visibility', 'VISIBILITY_NOT_VALID');
  const customerTypes = listOf(row.customerTypes).map((t) => t.toUpperCase().replace(/[\s-]+/g, '_'));
  const pinCodes = listOf(row.pinCodes);
  if (!pinCodes.every((p) => /^[1-9][0-9]{5}$/.test(p))) return bad('pinCodes', 'PIN_CODE_FORMAT');
  let gstRateBps;
  if (row.gstPercent !== '') {
    gstRateBps = gstBpsOf(row.gstPercent);
    if (gstRateBps === null) return bad('gstPercent', 'RATE_RANGE');
  }
  if ((row.descriptionEn === '') !== (row.descriptionHi === ''))
    return bad(row.descriptionEn === '' ? 'descriptionEn' : 'descriptionHi', 'NAME_BOTH_LANGUAGES');
  for (const f of ['descriptionEn', 'descriptionHi']) if (row[f].length > PRODUCT_IMPORT_MAX_DESCRIPTION) return bad(f, 'TOO_LONG');
  return {
    ok: true,
    value: {
      sku: row.sku,
      categoryCode: row.categoryCode,
      unitCode: row.unitCode,
      pinCodes,
      body: {
        sku: row.sku,
        name: { en: row.nameEn, hi: row.nameHi },
        visibility,
        serviceability: { customerTypes },
        ...(row.descriptionEn ? { description: { en: row.descriptionEn, hi: row.descriptionHi } } : {}),
        ...(row.taxCode ? { taxCode: row.taxCode } : {}),
        ...(gstRateBps === undefined ? {} : { gstRateBps }),
      },
    },
  };
}
