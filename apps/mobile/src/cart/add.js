// Put one line into the saved cart (M11 "Add to cart"). The cart belongs to the server; this reads it, adds the line and saves it back.
import { loadCart, loadMe, saveCart } from './api.js';
import { cartBody, startingAddress, withLine } from './rules.js';

/**
 * A cart that already has lines keeps its address and account type, so shopping as another type is refused instead of silently changing
 * the cart's prices. An empty or missing cart starts at the default address and the type being shopped as.
 * Answers { ok: true, cart } | { ok: false, res } (a refused call) | { ok: false, reason, cartType? } (refused before anything was saved).
 */
export const addToCart = (api, { productId, variantId, quantity, unitCode, customerType }) => addLinesToCart(api, { lines: [{ productId, variantId, quantity, unitCode }], customerType });

/**
 * Empty the saved cart (lines and codes). It is saved against the default address and a still-approved account type, so a cart whose own
 * address was removed, or whose type is no longer approved, can still be emptied.
 */
export async function emptyCart(api, cart) {
  const me = await loadMe(api);
  if (!me.ok) return { ok: false, res: me };
  const approved = me.data.approvedCustomerTypes ?? [];
  const kept = (me.data.addresses ?? []).some(a => a.id === cart.addressId && a.isActive !== false);
  const addressId = kept ? cart.addressId : startingAddress(me.data.addresses);
  if (!addressId) return { ok: false, reason: 'address' };
  const customerType = approved.includes(cart.selectedCustomerType) ? cart.selectedCustomerType : (approved[0] ?? cart.selectedCustomerType);
  const res = await saveCart(api, cartBody({ cart, addressId, customerType, lines: [], couponCodes: [] }));
  return res.ok ? { ok: true, cart: res.data } : { ok: false, res };
}

/**
 * The same for several lines at once ("Order these items again"): they are added to what the cart already holds, never replacing it, and
 * all or none are saved. Prices, availability and whether the account type is still approved are the server's to decide when it saves.
 */
export async function addLinesToCart(api, { lines, customerType }) {
  const got = await loadCart(api);
  if (!got.ok) return { ok: false, res: got.res };
  const cart = got.cart;
  let addressId;
  if ((cart?.lines?.length ?? 0) > 0) {
    if (cart.selectedCustomerType !== customerType) return { ok: false, reason: 'typeDiffers', cartType: cart.selectedCustomerType };
    addressId = cart.addressId;
  } else {
    const me = await loadMe(api);
    if (!me.ok) return { ok: false, res: me };
    addressId = startingAddress(me.data.addresses);
    if (!addressId) return { ok: false, reason: 'address' };
  }
  let kept = cart?.lines ?? [];
  for (const line of lines) {
    const merged = withLine(kept, line);
    if (!merged.ok) return { ok: false, reason: merged.reason === 'TOO_MANY_LINES' ? 'tooMany' : 'tooLarge' };
    kept = merged.lines;
  }
  const res = await saveCart(
    api,
    cartBody({ cart, addressId, customerType, lines: kept, couponCodes: cart?.couponCodes ?? [] }),
  );
  return res.ok ? { ok: true, cart: res.data } : { ok: false, res };
}
