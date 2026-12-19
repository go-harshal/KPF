// Put one line into the saved cart (M11 "Add to cart"). The cart belongs to the server; this reads it, adds the line and saves it back.
import { loadCart, loadMe, saveCart } from './api.js';
import { cartBody, startingAddress, withLine } from './rules.js';

/**
 * A cart that already has lines keeps its address and account type, so shopping as another type is refused instead of silently changing
 * the cart's prices. An empty or missing cart starts at the default address and the type being shopped as.
 * Answers { ok: true, cart } | { ok: false, res } (a refused call) | { ok: false, reason, cartType? } (refused before anything was saved).
 */
export async function addToCart(api, { productId, variantId, quantity, unitCode, customerType }) {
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
  const merged = withLine(cart?.lines ?? [], { productId, variantId, quantity, unitCode });
  if (!merged.ok) return { ok: false, reason: merged.reason === 'TOO_MANY_LINES' ? 'tooMany' : 'tooLarge' };
  const res = await saveCart(
    api,
    cartBody({ cart, addressId, customerType, lines: merged.lines, couponCodes: cart?.couponCodes ?? [] }),
  );
  return res.ok ? { ok: true, cart: res.data } : { ok: false, res };
}
