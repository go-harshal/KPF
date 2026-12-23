// The calls the payment screen makes. The key id, the provider order and the amount all come from the server.
export const createPayment = (api, orderId, priceHash, idempotencyKey) =>
  api.post(`/orders/${encodeURIComponent(orderId)}/payments/razorpay`, { quoteHash: priceHash }, { auth: 'required', idempotencyKey });

export const loadPayment = (api, id) => api.get(`/payments/${encodeURIComponent(id)}`, { auth: 'required' });

/** What a payment's state means to the person paying. */
export function outcomeOf(status) {
  if (['CAPTURED', 'REFUND_PENDING', 'PARTIALLY_REFUNDED', 'REFUNDED', 'DISPUTED'].includes(status)) return 'paid';
  if (status === 'FAILED' || status === 'CANCELLED') return 'failed';
  return 'open';
}
