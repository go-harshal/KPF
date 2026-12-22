// Counter cash (PRD 13.3; D-0281): what the screens offer and how the typed text is checked. The API decides every step again.
import { PAYMENT_NOT_PAID } from './order-actions.js';

export const CASH_AWAITING = 'CASH_AWAITING_CONFIRMATION';

export const canRecordCash = (order, { canCash }) =>
  Boolean(canCash && order?.status === 'PAYMENT_PENDING' && PAYMENT_NOT_PAID.includes(order.paymentStatus));

export function cashBody(order, { receipt, note }, now = new Date()) {
  const receiptReference = (receipt ?? '').trim();
  if (!receiptReference || receiptReference.length > 60) return { problem: 'receipt' };
  const text = (note ?? '').trim();
  if (text.length > 500) return { problem: 'note' };
  return {
    body: {
      orderId: order.id,
      amountPaise: order.totalPaise,
      currency: 'INR',
      receiptReference,
      collectedAt: now.toISOString(),
      ...(text ? { note: text } : {}),
    },
  };
}

export function withdrawBody(reason) {
  const text = (reason ?? '').trim();
  return text.length < 3 || text.length > 500 ? { problem: 'reason' } : { body: { reason: text } };
}

/** The bank's transaction number: 4 to 64 characters, letters, digits and the usual separators. */
export function bankBody(typed, version) {
  const bankTransactionNumber = (typed ?? '').trim();
  return bankTransactionNumber.length < 4 || bankTransactionNumber.length > 64
    ? { problem: 'bank' }
    : { body: { bankTransactionNumber, expectedVersion: version } };
}

/** What a failed answer means for the person. */
export function cashFailure(res) {
  if (res.code === 'STEP_UP_CANCELLED') return 'cancelled';
  if (res.code === 'COUNTER_CASH_OFF') return 'off';
  if (res.code === 'INSUFFICIENT_STOCK') return 'stock';
  if (res.status === 409 || res.status === 412) return 'changed';
  if (res.status === 403) return 'denied';
  if (res.status === 422) return 'invalid';
  return 'failed';
}
