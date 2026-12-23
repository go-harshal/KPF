// What staff can do with an order after approval (screen A15): quantity edit, hold and resume, cancel, and the pickup steps. The API
// decides every one of these; this only works out which buttons make sense for the order's state and checks the typed text first.
export const PAYMENT_NOT_PAID = [undefined, null, 'CREATED', 'PENDING', 'FAILED', 'CANCELLED'];
const PATH = { ready_for_pickup: 'ready-for-pickup' };
/** Actions that need a reason typed by the person (3 to 500 characters); the others take an optional note. */
const NEEDS_REASON = ['hold', 'cancel', 'reprice'];

// The statuses the API lets a collection date be set in (approved and not yet collected).
const SCHEDULABLE = ['CONFIRMED', 'PAYMENT_PENDING', 'PROCESSING', 'ON_HOLD', 'STOCK_EXCEPTION', 'READY_FOR_PICKUP'];
export const canSchedule = (order, canWrite) => Boolean(canWrite && order && SCHEDULABLE.includes(order.status));
/** "2027-01-05" as a date in the person's language. */
export const collectionDay = (date, lang) =>
  new Intl.DateTimeFormat(lang === 'hi' ? 'hi-IN' : 'en-IN', { dateStyle: 'medium', timeZone: 'UTC' }).format(
    new Date(`${date}T00:00:00Z`),
  );

const MONEY_GONE = ['REFUNDED', 'CASH_REVERSED'];
const CASH_HOLDS = ['CASH_AWAITING_CONFIRMATION', 'CASH_PENDING_APPROVAL', 'CASH_DISPUTED'];
export const actionPath = (kind) => PATH[kind] ?? kind;
export const needsReason = (kind) => NEEDS_REASON.includes(kind);
export const isUnpaid = (order) => PAYMENT_NOT_PAID.includes(order?.paymentStatus);

/**
 * The actions to offer for this order. Only a person who may write orders sees any; the actual quantity is for whoever records weights
 * (the Super Admin, PRD 10.4). Approve and reject have their own buttons.
 * `processing` is the resume step: from ON_HOLD it returns to where the order was; from STOCK_EXCEPTION it takes the stock now.
 */
export function orderActions(order, { canWrite, canWeigh = false }) {
  if (!canWrite || !order) return [];
  const unpaid = isUnpaid(order);
  // All the money has gone back (or a cash entry was reversed): nothing more is prepared or handed over; only cancelling is left.
  if (MONEY_GONE.includes(order.paymentStatus) && ['PROCESSING', 'STOCK_EXCEPTION', 'ON_HOLD', 'READY_FOR_PICKUP'].includes(order.status))
    return ['cancel'];
  // While a cash entry is open the order stays where it is; one already collected can still be closed.
  if (CASH_HOLDS.includes(order.paymentStatus) && order.status !== 'COLLECTED') return [];
  // An invoiced, unpaid order is not changed any more; it can be cancelled.
  if (order.invoiceId && unpaid && ['CONFIRMED', 'PAYMENT_PENDING'].includes(order.status)) return ['cancel'];
  switch (order.status) {
    case 'PENDING_APPROVAL':
      return ['cancel'];
    case 'CONFIRMED':
    case 'PAYMENT_PENDING':
      return unpaid ? ['edit', 'partial', ...(canWeigh ? ['actual'] : []), 'reprice', 'cancel'] : [];
    case 'PROCESSING':
      return ['ready_for_pickup', 'hold'];
    case 'READY_FOR_PICKUP':
      return ['collected', 'hold'];
    case 'COLLECTED':
      return ['complete'];
    case 'ON_HOLD':
    case 'STOCK_EXCEPTION':
      return ['processing'];
    default:
      return [];
  }
}

/** { body, problem }: the request body for a status step. `text` is the reason (hold, cancel) or an optional note. */
export function transitionBody(kind, order, text) {
  const t = String(text ?? '').trim();
  if (needsReason(kind)) {
    if (t.length < 3 || t.length > 500) return { body: null, problem: 'REASON_LENGTH' };
    return { body: { expectedVersion: order.version, reason: t }, problem: null };
  }
  if (t.length > 500) return { body: null, problem: 'NOTE_LENGTH' };
  return { body: { expectedVersion: order.version, ...(t ? { notes: t } : {}) }, problem: null };
}

export const lineKey = (l) => (l.variantId ? `${l.productId}:${l.variantId}` : String(l.productId));
export const startQuantities = (order) => Object.fromEntries(order.lines.map((l) => [lineKey(l), l.quantity]));

/**
 * A quantity edit for an approved, unpaid order: only lines whose quantity changed are sent, each as the amount wanted (not zero).
 * The new price then waits for the customer to accept it. Returns { body, problems } where a problem is { code, line } (1-based; 0 = whole).
 */
export function checkEdit(order, quantities, reason) {
  const problems = [];
  const lines = [];
  order.lines.forEach((l, i) => {
    const key = lineKey(l);
    const q = String(quantities[key] ?? '').trim();
    if (!/^\d+(\.\d+)?$/.test(q) || !/[1-9]/.test(q)) return problems.push({ code: 'QUANTITY_NOT_VALID', line: i + 1 });
    if (Number(q) !== Number(l.quantity)) lines.push({ orderLineId: key, quantity: q });
  });
  const r = String(reason ?? '').trim();
  if (r.length < 3 || r.length > 500) problems.push({ code: 'REASON_LENGTH', line: 0 });
  if (!problems.length && lines.length === 0) problems.push({ code: 'NOTHING_CHANGED', line: 0 });
  return problems.length ? { body: null, problems } : { body: { expectedVersion: order.version, reason: r, lines }, problems: [] };
}

/** The text key for a failed order step. */
export function failureKey(status, code) {
  if (status === 412) return 'stale';
  if (status === 404) return 'gone';
  if (status === 403) return code === 'SELF_APPROVAL' ? 'SELF_APPROVAL' : 'denied';
  if (status === 409)
    return [
      'ORDER_STATUS_NOT_ALLOWED',
      'PAID_ORDER_NEEDS_REFUND',
      'ORDER_REFUNDED',
      'ORDER_INVOICED',
      'CASH_ENTRY_OPEN',
      'NOTHING_TO_CHANGE',
      'ORDER_CANNOT_BE_REPRICED',
      'INSUFFICIENT_STOCK',
    ].includes(code)
      ? code
      : 'conflict';
  if (status === 422) return 'invalid';
  return 'failed';
}

const DECIMAL = /^\d+(\.\d+)?$/;
const nonZero = (q) => DECIMAL.test(q) && /[1-9]/.test(q);

/** Units that appear on exactly one line: the API applies a measured weight to "the line sold in that unit" and refuses a shared unit. */
export function unitChoices(order) {
  const count = {};
  for (const l of order.lines) count[l.unitCode] = (count[l.unitCode] ?? 0) + 1;
  return Object.keys(count).map((unitCode) => ({ unitCode, usable: count[unitCode] === 1 }));
}

/** The measured quantity of the one line sold in `unitCode`. Returns { body, problems }; a problem is { code, line }. */
export function checkActual(order, unitCode, measured, reason) {
  const problems = [];
  const choice = unitChoices(order).find((u) => u.unitCode === unitCode);
  if (!choice) problems.push({ code: 'UNIT_REQUIRED', line: 0 });
  else if (!choice.usable) problems.push({ code: 'MORE_THAN_ONE_LINE_WITH_THIS_UNIT', line: 0 });
  const q = String(measured ?? '').trim();
  if (!nonZero(q)) problems.push({ code: 'QUANTITY_NOT_VALID', line: 0 });
  const r = String(reason ?? '').trim();
  if (r.length > 500) problems.push({ code: 'REASON_LENGTH_MAX', line: 0 });
  if (problems.length) return { body: null, problems };
  return { body: { measuredQuantity: q, unitCode, measurementSource: 'MANUAL', ...(r ? { reason: r } : {}) }, problems: [] };
}

/**
 * Partial fulfilment: lines whose quantity goes DOWN (never to zero; to drop everything, cancel). Only changed lines are sent. The
 * customer's agreement is written down as a reference (1 to 200 characters), because the customer must agree (PRD 12.4).
 */
export function checkPartial(order, quantities, reference) {
  const problems = [];
  const lines = [];
  order.lines.forEach((l, i) => {
    const key = lineKey(l);
    const q = String(quantities[key] ?? '').trim();
    if (!nonZero(q)) return problems.push({ code: 'QUANTITY_NOT_VALID', line: i + 1 });
    if (Number(q) > Number(l.quantity)) return problems.push({ code: 'MUST_BE_LOWER', line: i + 1 });
    if (Number(q) < Number(l.quantity)) lines.push({ orderLineId: key, fulfilledQuantity: q, unitCode: l.unitCode });
  });
  const ref = String(reference ?? '').trim();
  if (ref.length < 1 || ref.length > 200) problems.push({ code: 'CONSENT_REFERENCE_LENGTH', line: 0 });
  if (!problems.length && lines.length === 0) problems.push({ code: 'NOTHING_CHANGED', line: 0 });
  return problems.length ? { body: null, problems } : { body: { lines, customerConsentReference: ref }, problems: [] };
}
