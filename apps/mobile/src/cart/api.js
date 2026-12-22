// The calls the cart, checkout and order screens make. Each returns the client's answer as it is ({ ok, status, data, code, errors });
// only "no cart yet" is turned into a normal answer. Nothing here works out money.
import { newKey } from '../api/client.js';
import { basketChanged } from '../header/events.js';

/** { ok: true, cart } (cart is null when none has been saved yet) or { ok: false, res }. */
export async function loadCart(api) {
  const res = await api.get('/cart', { auth: 'required' });
  if (res.ok) return { ok: true, cart: res.data };
  if (res.status === 404) return { ok: true, cart: null };
  return { ok: false, res };
}

/** Save the whole cart (address, type, lines, codes). A fresh Idempotency-Key goes with every save. */
export async function saveCart(api, body) {
  const res = await api.put('/cart', body, { auth: 'required', idempotencyKey: newKey() });
  if (res.ok) basketChanged(); // the header's cart count reads again
  return res;
}

/** The account: its addresses and approved customer types. */
export const loadMe = api => api.get('/customers/me', { auth: 'required' });

/** Price the basket and keep the quote for 15 minutes (the answer carries the hash that placing needs). */
export const requestQuote = (api, body) => api.post('/orders/quote', body, { auth: 'required' });

/** Place the order from a quote. The same key with the same quote always gives the same order, so a retry cannot place two. */
export async function placeOrder(api, body, idempotencyKey) {
  const res = await api.post('/orders', body, { auth: 'required', idempotencyKey });
  if (res.ok) basketChanged(); // placing empties the saved cart
  return res;
}

export const loadOrder = (api, id) => api.get(`/orders/${encodeURIComponent(id)}`, { auth: 'required' });

/** Accept the changed total of a confirmed order (PRD 10.5): the quote id and hash are exactly the ones the order carries. */
export const acceptPrice = (api, id, pending, idempotencyKey) =>
  api.post(`/orders/${encodeURIComponent(id)}/price-acceptance`, { quoteId: pending.quoteId, quoteHash: pending.quoteHash, accepted: true }, { auth: 'required', idempotencyKey });

/** Cancel an order before payment. `version` is the order version the person was looking at. */
export const cancelOrder = (api, id, reason, version, idempotencyKey) =>
  api.post(`/orders/${encodeURIComponent(id)}/cancel`, { reason, expectedVersion: version }, { auth: 'required', idempotencyKey });

/** The customer confirms they collected their own order (READY_FOR_PICKUP -> COLLECTED). `version` is the order version they were looking at. */
/** The customer's answer to cash the farm recorded: confirmed true (paid it) or false. The amount must be the recorded one. */
export const confirmCash = (api, cash, confirmed, idempotencyKey) =>
  api.post(
    `/cash-collections/${encodeURIComponent(cash.id)}/customer-confirmation`,
    { confirmed, amountPaise: cash.amountPaise },
    { auth: 'required', idempotencyKey },
  );
export const collectOrder = (api, id, version, idempotencyKey) =>
  api.post(`/orders/${encodeURIComponent(id)}/collected`, { expectedVersion: version }, { auth: 'required', idempotencyKey });
