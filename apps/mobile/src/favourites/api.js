import { cartFailure } from '../cart/rules.js';

export const loadFavourites = (api, cursor) =>
  api.get('/customers/me/favourites', { auth: 'required', query: { limit: 100, cursor: cursor || undefined } });
export const addFavourite = (api, productId) => api.put(`/customers/me/favourites/${encodeURIComponent(productId)}`, undefined, { auth: 'required' });
export const removeFavourite = (api, productId) => api.del(`/customers/me/favourites/${encodeURIComponent(productId)}`, { auth: 'required' });

/**
 * Is this product one of the customer's favourites? There is no single-product read, so the list is read (100 at a time, at most 200
 * are kept) until it is found or ends. Resolves to { ok: true, favourite } or { ok: false } when a read fails.
 */
export async function isFavourite(api, productId) {
  let cursor = null;
  for (let i = 0; i < 3; i += 1) {
    const res = await loadFavourites(api, cursor);
    if (!res.ok) return { ok: false };
    const page = res.page ?? res.data;
    if ((page.items ?? []).some(f => f.productId === productId)) return { ok: true, favourite: true };
    cursor = page.nextCursor;
    if (!cursor) break;
  }
  return { ok: true, favourite: false };
}

/** The full text key for a refused favourites call. */
export function favouriteFailure(status, code, errors = []) {
  if (status === 409 && code === 'FAVOURITES_LIMIT_REACHED') return 'fav_err_limit';
  return `cart_err_${cartFailure(status, code, errors)}`;
}
