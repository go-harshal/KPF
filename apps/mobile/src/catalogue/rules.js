// Pure helpers for the catalogue screens (M10, M11). The server decides what is shown, to whom and at what price; nothing here
// works out a price or checks eligibility. These only format, filter what is already loaded, and check typed text before it is sent.

/** The text of a { en, hi } pair in the person's language, falling back to the other one, then to ''. */
export function pickText(pair, lang) {
  if (!pair || typeof pair !== 'object') return '';
  return pair[lang] || pair.en || pair.hi || '';
}

/** Whole paise as rupees with Indian digit grouping: 12345678 -> ₹1,23,456.78. Anything that is not a whole number gives '—'. */
export function formatPaise(paise) {
  if (!Number.isInteger(paise) || paise < 0) return '—';
  const rupees = Math.floor(paise / 100);
  const pad = String(paise % 100).padStart(2, '0');
  const s = String(rupees);
  const grouped = s.length > 3 ? `${s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${s.slice(-3)}` : s;
  return `₹${grouped}.${pad}`;
}

/** Products whose name, SKU or description contains the typed words (all of them, in either language). Empty search keeps everything. */
export function filterProducts(items, search) {
  const words = String(search ?? '')
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return items;
  return items.filter(p => {
    const hay = [p.name?.en, p.name?.hi, p.sku, p.description?.en, p.description?.hi].filter(Boolean).join(' ').toLowerCase();
    return words.every(w => hay.includes(w));
  });
}

/** A quantity as the server wants it: positive decimal text with at most 6 places. Returns the cleaned text or null. */
export function cleanQuantity(text) {
  const s = String(text ?? '')
    .trim()
    .replace(/,/g, '.');
  if (!/^\d{1,9}(\.\d{1,6})?$/.test(s)) return null;
  return Number(s) > 0 ? s : null;
}

/** The query for the price call. Only what the person chose is sent; the server works out the rest from the account. */
export function priceQuery({ variantId, quantity, unitCode, customerType }) {
  return { variantId, quantity, unitCode, customerType };
}

/** The customer type to shop as: the only approved one, the chosen one if it is approved, else none yet (the person must choose). */
export function shoppingType(approved, chosen) {
  const list = Array.isArray(approved) ? approved : [];
  if (list.length === 1) return list[0];
  return list.includes(chosen) ? chosen : null;
}

/** The text key for a failed catalogue or price call. */
export function catalogueFailure(status, code, reasons = []) {
  if (status === 0) return 'network';
  if (status === 409 && code === 'PRICE_NOT_AVAILABLE') return 'noPrice';
  if (status === 404) return 'gone';
  if (status === 401 || status === 403) return 'notAllowed';
  if (status === 422 || status === 400) {
    const m = reasons.map(r => r.message);
    if (m.includes('CUSTOMER_TYPE_REQUIRED') || m.includes('CUSTOMER_TYPE_NOT_APPROVED')) return 'chooseType';
    if (m.includes('ADDRESS_REQUIRED') || m.includes('ADDRESS_NOT_FOUND')) return 'noAddress';
    if (m.includes('UNIT_DIFFERS_FROM_PRODUCT')) return 'failed';
    return 'invalid';
  }
  return 'failed';
}
