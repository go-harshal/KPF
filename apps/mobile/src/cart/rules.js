// Pure helpers for the cart, checkout and order screens (M12 to M15). The server holds the cart and works out every price, total, discount
// and GST; nothing here adds up money or decides who may buy what. These only handle quantities as text, shape the cart the server
// asked for, and turn a refusal into the text the person should read.

/** The server's limits (shared order rules): fifty lines, five coupon codes. */
export const MAX_LINES = 50;
export const MAX_CODES = 5;

// Quantities are worked in whole millionths as plain numbers: at most 999,999,999 whole units is under 1e15, which a number holds exactly.
const MICRO = 1000000;
const MAX_WHOLE = 999999999;

/** One cart line's identity: a product and, when it has options, the option. */
export const lineKey = l => `${l.productId}:${l.variantId ?? ''}`;

/** A typed quantity as the server's pattern wants it: positive, at most 6 decimals, no leading zeros. Returns the text or null. */
export function canonicalQuantity(text) {
  const s = String(text ?? '')
    .trim()
    .replace(/,/g, '.');
  if (!/^\d{1,9}(\.\d{1,6})?$/.test(s)) return null;
  const [whole, frac] = s.split('.');
  const w = whole.replace(/^0+(?=\d)/, '');
  const out = frac === undefined ? w : `${w}.${frac}`;
  return toMicro(out) > 0 ? out : null;
}

/** Quantity text -> whole millionths, or null when it is not a quantity. */
export function toMicro(text) {
  const m = /^(\d{1,9})(?:\.(\d{1,6}))?$/.exec(String(text ?? ''));
  if (!m) return null;
  return Number(m[1]) * MICRO + Number((m[2] ?? '').padEnd(6, '0'));
}

/** Millionths -> the shortest quantity text ("2.5", "3"). */
export function fromMicro(micro) {
  const whole = Math.floor(micro / MICRO);
  const frac = String(micro % MICRO)
    .padStart(6, '0')
    .replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : String(whole);
}

/** Two quantities added. Null when either is not a quantity or the sum is more than the server would take. */
export function addQuantity(a, b) {
  const x = toMicro(a);
  const y = toMicro(b);
  if (x === null || y === null) return null;
  const sum = x + y;
  return Math.floor(sum / MICRO) > MAX_WHOLE ? null : fromMicro(sum);
}

/** One step up or down (by 1). Down never reaches zero: it answers null and the person removes the line instead. */
export function stepQuantity(quantity, direction) {
  const x = toMicro(quantity);
  if (x === null) return null;
  const next = direction < 0 ? x - MICRO : x + MICRO;
  if (next <= 0 || Math.floor(next / MICRO) > MAX_WHOLE) return null;
  return fromMicro(next);
}

/** What the server needs to know about each line, and nothing it works out itself (no name, price, availability). */
export function linesForSave(lines) {
  return (lines ?? []).map(l => ({
    productId: l.productId,
    ...(l.variantId ? { variantId: l.variantId } : {}),
    quantity: l.quantity,
    unitCode: l.unitCode,
  }));
}

/** The body of PUT /cart. `expectedVersion` is the version the person was looking at (omitted for the first save). */
export function cartBody({ cart, addressId, customerType, lines, couponCodes }) {
  return {
    addressId,
    selectedCustomerType: customerType,
    lines: linesForSave(lines),
    couponCodes: couponCodes ?? [],
    ...(cart && Number.isInteger(cart.priceVersion) ? { expectedVersion: cart.priceVersion } : {}),
  };
}

/** The saved lines with one more line added (same product and option: the quantities are added). { ok, lines } or { ok: false, reason }. */
export function withLine(lines, add) {
  const list = linesForSave(lines);
  const key = lineKey(add);
  const at = list.findIndex(l => lineKey(l) === key);
  if (at >= 0) {
    const sum = addQuantity(list[at].quantity, add.quantity);
    if (sum === null) return { ok: false, reason: 'QUANTITY_TOO_LARGE' };
    list[at] = { ...list[at], quantity: sum };
    return { ok: true, lines: list };
  }
  if (list.length >= MAX_LINES) return { ok: false, reason: 'TOO_MANY_LINES' };
  return { ok: true, lines: [...list, ...linesForSave([add])] };
}

/** The saved lines with one line's quantity set. */
export const withQuantity = (lines, key, quantity) => linesForSave(lines).map(l => (lineKey(l) === key ? { ...l, quantity } : l));

/** The saved lines without one line. */
export const withoutLine = (lines, key) => linesForSave(lines).filter(l => lineKey(l) !== key);

/** Why the cart cannot go to checkout, as a text key, or null when it can. A line with no price blocks the quote; stock does not (it is checked at review). */
export function checkoutBlock(cart) {
  if (!cart || !Array.isArray(cart.lines) || cart.lines.length === 0) return 'empty';
  if (cart.lines.some(l => !Number.isInteger(l.unitPricePaise))) return 'noPrice';
  return null;
}

/** The account types this person may order as, the one to start with, and why not when there is none. */
export function startingType(approved, shoppingAs, cart) {
  const list = Array.isArray(approved) ? approved : [];
  if (cart && cart.lines?.length > 0) return list.includes(cart.selectedCustomerType) ? cart.selectedCustomerType : null;
  if (shoppingAs && list.includes(shoppingAs)) return shoppingAs;
  return list.length === 1 ? list[0] : null;
}

/** The address a new cart starts with: the default one, else the first active one, else none. */
export function startingAddress(addresses) {
  const live = (addresses ?? []).filter(a => a && a.isActive !== false);
  return (live.find(a => a.isDefault) ?? live[0] ?? null)?.id ?? null;
}

/** A saved address as one or two lines of text. */
export function addressLines(a) {
  if (!a) return [];
  const first = [a.businessName, a.addressLine1].filter(Boolean).join(', ');
  const second = [a.villageCity, a.pinCode].filter(Boolean).join(' · ');
  return [first, second].filter(Boolean);
}

const QUANTITY_REASONS = {
  QUANTITY_PRECISION: 'precision',
  QUANTITY_NOT_VALID: 'quantity',
  QUANTITY_TOO_LARGE: 'tooLarge',
  PRODUCT_NOT_AVAILABLE: 'productGone',
  NOT_ORDERABLE: 'notOrderable',
  VARIANT_NOT_FOUND_OR_INACTIVE: 'optionGone',
  VARIANT_REQUIRED: 'optionGone',
  TOO_MANY_LINES: 'tooMany',
  DUPLICATE_LINE: 'failed',
  ADDRESS_NOT_FOUND: 'address',
  ADDRESS_REQUIRED: 'address',
  CUSTOMER_TYPE_REQUIRED: 'typeNotAllowed',
  CUSTOMER_TYPE_NOT_APPROVED: 'typeNotAllowed',
};

/** The coupon problems in a refusal: [{ index, reasons: [...] }] from errors whose path is couponCodes[n] or codes[n]. */
export function couponProblems(errors) {
  const out = [];
  for (const e of errors ?? []) {
    const m = /^(?:couponCodes|codes)\[(\d+)\]$/.exec(e.path ?? '');
    if (!m) continue;
    const reasons = String(e.message ?? '')
      .split(',')
      .map(x => x.trim())
      .filter(Boolean);
    out.push({ index: Number(m[1]), reasons });
  }
  return out;
}

/** The text key for each coupon reason (an unknown one gets the general text). */
export const couponReasonKey = reason => (COUPON_REASONS.includes(reason) ? `cpn_${reason}` : 'cpn_UNKNOWN');
const COUPON_REASONS = [
  'COUPON_NOT_FOUND',
  'COUPON_NOT_AVAILABLE',
  'NOT_STARTED',
  'EXPIRED',
  'TOTAL_CAP_REACHED',
  'PER_CUSTOMER_CAP_REACHED',
  'CUSTOMER_TYPE_NOT_TARGETED',
  'CUSTOMER_NOT_TARGETED',
  'PIN_NOT_TARGETED',
  'NEW_CUSTOMERS_ONLY',
  'STACKING_CONFLICT',
  'NO_ELIGIBLE_LINES',
  'NOTHING_TO_DISCOUNT',
  'ITEMS_MISSING',
  'TYPE_NOT_SUPPORTED_YET',
  'CODE_FORMAT',
  'DUPLICATE_CODE',
  'TOO_MANY_CODES',
];

/** A coupon code as typed: trimmed and upper case; null when it is not 3 to 30 letters, digits, dashes or underscores. */
export function cleanCode(text) {
  const code = String(text ?? '')
    .trim()
    .toUpperCase();
  return /^[A-Z0-9_-]{3,30}$/.test(code) ? code : null;
}

/** The codes sent that the answer does not list as applied (they were kept but take nothing off the present items). */
export const unappliedCodes = (sent, cart) => (sent ?? []).filter(c => !(cart?.couponCodes ?? []).includes(c));

/**
 * The text key for a refused cart, quote or order call (the part after `cart_err_`). A refusal about coupons is read with couponProblems
 * and shown beside the coupon box, so it is 'coupon' here.
 */
export function cartFailure(status, code, errors = []) {
  if (status === 0) return 'network';
  if (status === 412) return 'changed';
  if (status === 401 || status === 403) return 'notAllowed';
  if (status === 404) return 'gone';
  if (status === 409) {
    if (code === 'PRICE_NOT_AVAILABLE') return 'noPrice';
    if (code === 'QUOTE_STALE' || code === 'QUOTE_EXPIRED' || code === 'QUOTE_HASH_MISMATCH') return 'quoteStale';
    if (code === 'QUOTE_ALREADY_USED') return 'quoteUsed';
    if (code === 'COUPON_CAP_REACHED') return 'couponGone';
    if (code === 'ORDER_NOT_CANCELLABLE') return 'notCancellable';
    if (code === 'ORDER_STATUS_NOT_ALLOWED' || code === 'CASH_NOT_AWAITING') return 'statusMoved';
    if (code === 'NOTHING_TO_ACCEPT' || code === 'PRICE_QUOTE_MISMATCH') return 'priceMoved';
    return 'failed';
  }
  if (status === 422 || status === 400) {
    if (couponProblems(errors).length > 0) return 'coupon';
    const reason = errors.map(e => e.message).find(m => QUANTITY_REASONS[m]);
    if (reason) return QUANTITY_REASONS[reason];
    if (errors.some(e => e.message === 'TERMS_VERSION_NOT_VALID')) return 'terms';
    return 'invalid';
  }
  return 'failed';
}

/** Order statuses in the order a customer lives through them, for the status screen. Others (rejected, cancelled, on hold) are off the line. */
export const PROGRESS = Object.freeze(['PENDING_APPROVAL', 'CONFIRMED', 'PAYMENT_PENDING', 'PROCESSING', 'READY_FOR_PICKUP', 'COLLECTED', 'COMPLETED']);

/** How far an order has got: the index in PROGRESS, or -1 for a status that is off the line. PLACED counts as the first step. */
export function progressIndex(status) {
  if (status === 'PLACED') return 0;
  return PROGRESS.indexOf(status);
}

/** The text key for an order status as the customer reads it (ON_HOLD and STOCK_EXCEPTION read the same: we are checking it). */
export function statusKey(status) {
  if (status === 'STOCK_EXCEPTION') return 'ost_ON_HOLD';
  return `ost_${PROGRESS.includes(status) || ['PLACED', 'ON_HOLD', 'REJECTED', 'CANCELLED'].includes(status) ? status : 'UNKNOWN'}`;
}

/** "2027-01-26" as 26-01-2027, the day-first order used in India. */
export const dayText = day => day.split('-').reverse().join('-');

/**
 * The days a customer may ask to collect on: today (India) to the last day of the farm's window, without closed days, and without
 * today once the same-day cut-off has passed. The server checks the chosen day again.
 */
export function advanceDays(pickup, now) {
  if (!pickup?.advance) return [];
  const india = new Date(now + 330 * 60 * 1000).toISOString();
  const today = india.slice(0, 10);
  const late = Boolean(pickup.sameDayCutoff) && india.slice(11, 16) > pickup.sameDayCutoff;
  const days = [];
  for (let i = late ? 1 : 0; i <= pickup.advance.maxDaysAhead; i += 1) {
    const day = new Date(Date.parse(`${today}T00:00:00Z`) + i * 86400000).toISOString().slice(0, 10);
    if (!pickup.closedOn?.includes(day)) days.push(day);
  }
  return days;
}

// The billing address a customer may give instead of the registered one (PRD 12.1; D-0347). The server checks the same things.
export const EMPTY_BILLING = Object.freeze({ addressLine1: '', addressLine2: '', city: '', state: '', pinCode: '' });
const tidy = v => String(v ?? '').trim().replace(/\s+/g, ' ');

/** { errors: field -> message code, body: what to send }. */
export function checkBilling(f) {
  const body = Object.fromEntries(Object.keys(EMPTY_BILLING).map(k => [k, tidy(f[k])]).filter(([, v]) => v !== ''));
  const errors = {};
  for (const [field, min, code] of [
    ['addressLine1', 3, 'BILL_ADDRESS_REQUIRED'],
    ['city', 2, 'BILL_CITY_REQUIRED'],
    ['state', 2, 'BILL_STATE_REQUIRED'],
  ])
    if ((body[field] ?? '').length < min) errors[field] = code;
  if (!/^[1-9][0-9]{5}$/.test(body.pinCode ?? '')) errors.pinCode = 'BILL_PIN_NOT_VALID';
  for (const [field, value] of Object.entries(body)) if (/[<>]/.test(value)) errors[field] = 'BILL_CHARACTERS';
  return { errors, body };
}
