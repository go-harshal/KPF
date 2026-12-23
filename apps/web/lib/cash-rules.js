// Cash (PRD 13.3; D-0281, D-0336): what the screens offer and how the typed text is checked. The API decides every step again.
import { PAYMENT_NOT_PAID } from './order-actions.js';

export const CASH_AWAITING = 'CASH_AWAITING_CONFIRMATION';

export const canRecordCash = (order, { canCash }) =>
  Boolean(canCash && order?.status === 'PAYMENT_PENDING' && PAYMENT_NOT_PAID.includes(order.paymentStatus));

export function cashBody(order, { receipt, note }, now = new Date()) {
  const receiptReference = (receipt ?? '').trim();
  // empty is let through: the server asks for a number only while receipts are not numbered automatically
  if (receiptReference.length > 60) return { problem: 'receipt' };
  const text = (note ?? '').trim();
  if (text.length > 500) return { problem: 'note' };
  return {
    body: {
      orderId: order.id,
      amountPaise: order.totalPaise,
      currency: 'INR',
      ...(receiptReference ? { receiptReference } : {}),
      collectedAt: now.toISOString(),
      ...(text ? { note: text } : {}),
    },
  };
}

/** Cash the Marketing team collected, always against the order's invoice. */
export function collectBody(order, { receipt, note, evidence = [], location = null }, now = new Date()) {
  const counter = cashBody(order, { receipt, note }, now);
  if (counter.problem) return counter;
  return {
    body: {
      ...counter.body,
      invoiceId: order.invoiceId,
      ...(evidence.length ? { evidenceAssetIds: evidence } : {}),
      ...(location ? { location } : {}),
    },
  };
}

/** The decisions to offer on one entry. `canDecide`: General Manager or Super Admin; `canCorrect`: Super Admin. */
export function entryActions(entry, { canDecide = false, canCorrect = false, canWithdraw = false, canBank = false }) {
  const out = [];
  if (entry.status === 'PENDING_APPROVAL' && canDecide) out.push('approve', 'reject', 'dispute');
  if (entry.status === 'DISPUTED' && canDecide) out.push('reject');
  if (entry.status === 'APPROVED' && canDecide) out.push('reverse');
  if (['REJECTED', 'DISPUTED', 'REVERSED'].includes(entry.status) && canCorrect) out.push('correct');
  if (entry.status === 'PENDING_CUSTOMER_CONFIRMATION' && canWithdraw) out.push('withdraw');
  if (entry.status === 'APPROVED' && entry.approvalMode === 'WAIVED_SUPER_ADMIN_COUNTER' && canBank) out.push('bank');
  return out;
}

/** The request for one decision: { body, ifMatch } or { problem }. `text` is the typed reason (correct also takes a receipt number). */
export function decisionRequest(kind, entry, { text = '', receipt = '' } = {}) {
  if (kind === 'approve') return { body: { decision: 'APPROVE' }, ifMatch: `"${entry.version}"` };
  const reason = String(text).trim();
  if (reason.length < 3 || reason.length > 500) return { problem: 'reason' };
  if (kind === 'reject') return { body: { decision: 'REJECT', reason } };
  if (kind !== 'correct') return { body: { reason, expectedVersion: entry.version } };
  const receiptReference = String(receipt).trim();
  if (receiptReference.length > 60) return { problem: 'receipt' };
  return { body: { reason, expectedVersion: entry.version, ...(receiptReference ? { receiptReference } : {}) } };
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
  if (res.code === 'SELF_APPROVAL') return 'self';
  if (res.code === 'NOT_ASSIGNED_APPROVER') return 'approver';
  if (res.code === 'RECEIPT_NUMBER_AUTOMATIC') return 'auto';
  if (res.errors?.some((e) => e.path === 'receiptReference')) return 'receipt';
  if (res.code === 'INVOICE_NOT_READY') return 'invoice';
  if (res.status === 409 || res.status === 412) return 'changed';
  if (res.status === 403) return 'denied';
  if (res.status === 422) return 'invalid';
  return 'failed';
}
