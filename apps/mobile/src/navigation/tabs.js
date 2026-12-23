// The five places of the bottom navigation an approved customer sees (Blueprint 7.2). Pure helpers, so the rules can be tested without a screen.
export const TABS = Object.freeze([
  { route: 'Home', label: 'tab_home' },
  { route: 'Catalogue', label: 'tab_catalogue' },
  { route: 'Orders', label: 'tab_orders' },
  { route: 'Offers', label: 'tab_offers' },
  { route: 'Account', label: 'tab_account' },
]);
export const TAB_ROUTES = Object.freeze(TABS.map(t => t.route));

/** The bar is for an approved, signed-in customer on every page (owner 2026-12-21). A waiting, rejected or suspended account never gets it (7.2). */
export const showsTabBar = (group, active, routeName) => group === 'signedIn' && active === true && typeof routeName === 'string';

// The tab a page belongs to, so the bar still shows where you are on a product, the cart or an order.
const BELONGS_TO = Object.freeze({
  Product: 'Catalogue',
  Cart: 'Catalogue',
  Checkout: 'Catalogue',
  OrderPlaced: 'Orders',
  Order: 'Orders',
  Payment: 'Orders',
  Favourites: 'Catalogue',
  Personal: 'Account',
  Addresses: 'Account',
  AddressForm: 'Account',
  Devices: 'Account',
  Statements: 'Account',
  Privacy: 'Account',
  Notifications: 'Home',
  Support: 'Account',
  SupportForm: 'Account',
  Ticket: 'Account',
  Grievance: 'Account',
});
/** The tab to mark for a page: the page's own tab, the tab it belongs to, or null (a page that is none of them marks nothing). */
export const tabFor = routeName => (TAB_ROUTES.includes(routeName) ? routeName : (BELONGS_TO[routeName] ?? null));

/** The stack a tab press leaves behind: Home alone, or Home with the tab on top, so Back from a tab goes Home and then out of the app. */
export function tabReset(route) {
  if (!TAB_ROUTES.includes(route)) return null;
  return route === 'Home'
    ? { index: 0, routes: [{ name: 'Home' }] }
    : { index: 1, routes: [{ name: 'Home' }, { name: route }] };
}
