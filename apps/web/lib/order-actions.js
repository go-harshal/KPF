// What staff can do with an order after approval (screen A15): quantity edit, hold and resume, cancel, and the pickup steps. The API
// decides every one of these; this only works out which buttons make sense for the order's state and checks the typed text first.
export const PAYMENT_NOT_PAID = [undefined, null, 'CREATED', 'PENDING', 'FAILED', 'CANCELLED'];
const PATH = { ready_for_pickup: 'ready-for-pickup' };
/** Actions that need a reason typed by the person (3 to 500 characters); the others take an optional note. */
const NEEDS_REASON = ['hold', 'cancel', 'reprice'];

export const actionPath = (kind) => PATH[kind] ?? kind;
export const needsReason = (kind) => NEEDS_REASON.includes(kind);
export const isUnpaid = (order) => PAYMENT_NOT_PAID.includes(order?.paymentStatus);

/**
 * The actions to offer for this order. Only a person who may write orders sees any. Approve and reject have their own buttons.
 * `processing` is the resume step: from ON_HOLD it returns to where the order was; from STOCK_EXCEPTION it takes the stock now.
 */
export function orderActions(order, { canWrite }) {
  if (!canWrite || !order) return [];
  const unpaid = isUnpaid(order);
  switch (order.status) {
    case 'PENDING_APPROVAL':
      return ['cancel'];
    case 'CONFIRMED':
    case 'PAYMENT_PENDING':
      return unpaid ? ['edit', 'reprice', 'cancel'] : [];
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
      'NOTHING_TO_CHANGE',
      'ORDER_CANNOT_BE_REPRICED',
      'INSUFFICIENT_STOCK',
    ].includes(code)
      ? code
      : 'conflict';
  if (status === 422) return 'invalid';
  return 'failed';
}
