// The payments and refunds screens (A17, A18). The API decides every action; this works out what makes sense to offer and checks the
// typed values before they are sent.
import { rupeesToPaise } from './price-form.js';

export const PAYMENT_STATUSES = [
  'CREATED',
  'PENDING',
  'AUTHORIZED',
  'CAPTURED',
  'FAILED',
  'CANCELLED',
  'REFUND_PENDING',
  'PARTIALLY_REFUNDED',
  'REFUNDED',
  'DISPUTED',
];
export const REFUND_STATUSES = ['PENDING', 'PROCESSED', 'FAILED'];

/** Money that has arrived and has not all gone back. */
export const canRefundPayment = (p) => ['CAPTURED', 'REFUND_PENDING', 'PARTIALLY_REFUNDED'].includes(p?.status);
/** Worth asking the provider again: not settled, or a refund still waiting. */
export const canCheckPayment = (p) => ['CREATED', 'PENDING', 'AUTHORIZED', 'FAILED', 'REFUND_PENDING'].includes(p?.status);
export const refundableLeft = (p) => Math.max(0, p.amountPaise - (p.refundedPaise ?? 0));

/** { body, problems } for a refund. The amount is typed in rupees; the smallest refund is one rupee. */
export function checkRefund(payment, rupees, reason) {
  const problems = [];
  const amount = rupeesToPaise(rupees);
  if (!amount.ok || amount.value === undefined || amount.value < 100) problems.push('AMOUNT_NOT_VALID');
  else if (amount.value > refundableLeft(payment)) problems.push('AMOUNT_TOO_LARGE');
  const why = String(reason ?? '').trim();
  if (why.length < 5 || why.length > 1000) problems.push('REASON_LENGTH');
  return problems.length ? { body: null, problems } : { body: { paymentId: payment.id, amountPaise: amount.value, reason: why }, problems };
}

/** The message key for a failed answer. */
export function paymentFailure(res) {
  if (res.code === 'STEP_UP_CANCELLED') return 'cancelled';
  if (res.status === 0) return 'network';
  if (['PAYMENTS_NOT_CONFIGURED', 'REFUND_TOO_LARGE', 'PAYMENT_NOT_REFUNDABLE', 'PAYMENT_GATEWAY_ERROR'].includes(res.code))
    return res.code;
  if (res.status === 403) return res.code === 'SELF_APPROVAL' ? 'SELF_APPROVAL' : 'denied';
  if (res.status === 409 || res.status === 412) return 'changed';
  if (res.status === 422) return 'invalid';
  return 'failed';
}
