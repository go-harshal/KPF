// The five places of the bottom navigation an approved customer sees (Blueprint 7.2). Pure helpers, so the rules can be tested without a screen.
export const TABS = Object.freeze([
  { route: 'Home', label: 'tab_home' },
  { route: 'Catalogue', label: 'tab_catalogue' },
  { route: 'Orders', label: 'tab_orders' },
  { route: 'Offers', label: 'tab_offers' },
  { route: 'Account', label: 'tab_account' },
]);
export const TAB_ROUTES = Object.freeze(TABS.map(t => t.route));

/** The bar is for an approved, signed-in customer on one of the five main pages. A waiting, rejected or suspended account never gets it (7.2). */
export const showsTabBar = (group, active, routeName) =>
  group === 'signedIn' && active === true && TAB_ROUTES.includes(routeName);

/** The stack a tab press leaves behind: Home alone, or Home with the tab on top, so Back from a tab goes Home and then out of the app. */
export function tabReset(route) {
  if (!TAB_ROUTES.includes(route)) return null;
  return route === 'Home'
    ? { index: 0, routes: [{ name: 'Home' }] }
    : { index: 1, routes: [{ name: 'Home' }, { name: route }] };
}
