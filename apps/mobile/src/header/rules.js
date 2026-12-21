// Small decisions of the persistent header (Blueprint 7.2). Nothing here is a price, a total or a stock figure.
import { startingAddress } from '../cart/rules.js';

/** The number on the cart button: how many lines are in the saved cart. */
export const cartCount = cart => (Array.isArray(cart?.lines) ? cart.lines.length : 0);

/** The text of the badge: nothing at zero, "99+" past 99. */
export const countText = n => (n <= 0 ? '' : n > 99 ? '99+' : String(n));

/** Only saved, active addresses can be chosen. */
export const activeAddresses = addresses => (addresses ?? []).filter(a => a && a.isActive !== false);

/** The address shopping is for: the saved cart's own address while it has lines, otherwise the default one. */
export function currentAddress(addresses, cart) {
  const live = activeAddresses(addresses);
  if (cartCount(cart) > 0) {
    const own = live.find(a => a.id === cart.addressId);
    if (own) return own;
  }
  const id = startingAddress(live);
  return live.find(a => a.id === id) ?? null;
}

/** The pages where the address cannot be changed from the header: they hold their own copy of the cart, and the order about to be placed was priced for that address. */
export const ADDRESS_LOCKED_ROUTES = Object.freeze(['Cart', 'Checkout', 'OrderPlaced']);
export const canChangeAddress = (routeName, addresses) => !ADDRESS_LOCKED_ROUTES.includes(routeName) && activeAddresses(addresses).length > 1;

/**
 * What choosing an address does: the address becomes the default one, and a cart that has lines is moved to it too (the server prices it
 * again). { cart: boolean, makeDefault: boolean } or null when nothing needs doing.
 */
export function addressChange(addresses, cart, id) {
  const live = activeAddresses(addresses);
  const target = live.find(a => a.id === id);
  if (!target) return null;
  const moveCart = cartCount(cart) > 0 && cart.addressId !== id;
  const makeDefault = target.isDefault !== true;
  return moveCart || makeDefault ? { cart: moveCart, makeDefault } : null;
}

/** The unread notices badge: '' at zero, '3', or '100+' when the first page of 100 is full and more are waiting. */
export const unreadText = (count, more = false) => (count <= 0 ? '' : more ? `${count}+` : String(count));

/** How long the header trusts what it last read when only the page changed. A cart save, an address change or an opened notice reads at once. */
export const HEADER_MAX_AGE_MS = 30000;

/** Whether the header should read again: the first time, after something it shows was changed, or when the last read is old. */
export const shouldRead = ({ now, last, forced }) => forced === true || last === null || now - last >= HEADER_MAX_AGE_MS;
