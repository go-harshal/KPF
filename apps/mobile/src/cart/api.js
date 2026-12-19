// The calls the cart, checkout and order screens make. Each returns the client's answer as it is ({ ok, status, data, code, errors });
// only "no cart yet" is turned into a normal answer. Nothing here works out money.
import { newKey } from '../api/client.js';

/** { ok: true, cart } (cart is null when none has been saved yet) or { ok: false, res }. */
export async function loadCart(api) {
  const res = await api.get('/cart', { auth: 'required' });
  if (res.ok) return { ok: true, cart: res.data };
  if (res.status === 404) return { ok: true, cart: null };
  return { ok: false, res };
}

/** Save the whole cart (address, type, lines, codes). A fresh Idempotency-Key goes with every save. */
export const saveCart = (api, body) => api.put('/cart', body, { auth: 'required', idempotencyKey: newKey() });

/** The account: its addresses and approved customer types. */
export const loadMe = api => api.get('/customers/me', { auth: 'required' });

/** Price the basket and keep the quote for 15 minutes (the answer carries the hash that placing needs). */
export const requestQuote = (api, body) => api.post('/orders/quote', body, { auth: 'required' });

/** Place the order from a quote. The same key with the same quote always gives the same order, so a retry cannot place two. */
export const placeOrder = (api, body, idempotencyKey) => api.post('/orders', body, { auth: 'required', idempotencyKey });

export const loadOrder = (api, id) => api.get(`/orders/${encodeURIComponent(id)}`, { auth: 'required' });
