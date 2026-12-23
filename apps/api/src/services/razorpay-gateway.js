// The one place that talks to Razorpay (D-0117). The service never calls it directly, so a test passes a fake with the same two methods.
// Keys come from the environment; nothing here is logged. A gateway failure becomes 502 with no provider detail.
import crypto from 'node:crypto';
import { ApiError } from '@kpf/shared';

const API = 'https://api.razorpay.com/v1';

/** HMAC-SHA256 of the exact raw bytes, hex, compared in constant time. Anything missing or malformed is simply "not valid". */
export function verifyWebhookSignature(rawBody, signature, secret) {
  if (!Buffer.isBuffer(rawBody) || typeof signature !== 'string' || !/^[0-9a-f]{64}$/i.test(signature) || !secret) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest();
  return crypto.timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}

export function createRazorpayGateway({ keyId, keySecret, fetchImpl = fetch, timeoutMs = 10000 }) {
  const auth = `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`;
  async function call(method, path, body, headers = {}) {
    let res;
    try {
      res = await fetchImpl(`${API}${path}`, {
        method,
        headers: { Authorization: auth, 'Content-Type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new ApiError(
        502,
        'PAYMENT_GATEWAY_ERROR',
        'Payment provider unavailable',
        'The payment provider could not be reached. Try again.',
      );
    }
    if (!res.ok) {
      const err = new ApiError(502, 'PAYMENT_GATEWAY_ERROR', 'Payment provider error', 'The payment provider refused the request.');
      // A plain refusal means nothing happened at the provider. Anything else (a timeout, its own fault, "busy") leaves that unknown.
      err.refused = res.status >= 400 && res.status < 500 && res.status !== 409 && res.status !== 429;
      throw err;
    }
    return res.json();
  }
  const paymentOf = (r) => ({
    id: String(r.id),
    orderId: r.order_id ?? null,
    status: String(r.status),
    amountPaise: Number(r.amount),
    feePaise: r.fee === undefined || r.fee === null ? null : Number(r.fee),
  });
  const refundOf = (r) => ({
    id: String(r.id),
    paymentId: r.payment_id ?? null,
    status: String(r.status),
    amountPaise: Number(r.amount),
    ourId: typeof r.notes?.kpfRefundId === 'string' ? r.notes.kpfRefundId : null,
  });
  return Object.freeze({
    keyId,
    /** Create a provider order for an exact amount in paise. Returns { id }. */
    async createOrder({ amountPaise, receipt, notes }) {
      const r = await call('POST', '/orders', { amount: amountPaise, currency: 'INR', receipt, notes });
      return { id: String(r.id) };
    },
    /** The provider's own record of one payment: { id, orderId, status, amountPaise, feePaise }. */
    async fetchPayment(paymentId) {
      return paymentOf(await call('GET', `/payments/${encodeURIComponent(paymentId)}`));
    },
    /** Every attempt the provider knows of for one of its orders. */
    async fetchOrderPayments(providerOrderId) {
      const r = await call('GET', `/orders/${encodeURIComponent(providerOrderId)}/payments`);
      return (r.items ?? []).map(paymentOf);
    },
    /** Ask for money back. The same `ourId` sent again is the same refund (provider idempotency header). */
    async createRefund({ paymentId, amountPaise, ourId }) {
      const r = await call(
        'POST',
        `/payments/${encodeURIComponent(paymentId)}/refund`,
        { amount: amountPaise, notes: { kpfRefundId: ourId } },
        { 'X-Refund-Idempotency': `kpf-refund-${ourId}` },
      );
      return refundOf(r);
    },
    async fetchRefunds(paymentId) {
      const r = await call('GET', `/payments/${encodeURIComponent(paymentId)}/refunds`);
      return (r.items ?? []).map(refundOf);
    },
  });
}
