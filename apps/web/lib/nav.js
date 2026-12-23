// Role-aware navigation (D-0144). An entry is shown when the role's grant for that function includes "read" (or the level the entry names) in the authorisation
// policy the API itself enforces (packages/shared/src/authz/policy.js), so the menu cannot drift from the rules.
// UX ONLY: the API decides every request. Restrictions on the signed-in person are taken into account when passed in (D-0268).
// `built` is true only for screens that exist; the rest are listed as "Not built yet" so nobody is led to a missing page.
import { POLICY } from '@kpf/shared/authz-policy';
import { allowsAfterRestrictions } from '@kpf/shared/authz-restrictions';

export const NAV_GROUPS = Object.freeze([
  {
    id: 'overview',
    items: [{ id: 'dashboard', fn: 'dashboard', href: '/portal', built: true, screen: 'A02' }],
  },
  {
    id: 'people',
    items: [
      { id: 'onboarding', fn: ['onboardingApproval', 'onboardingDrafts'], href: '/portal/onboarding', built: true, screen: 'A04' },
      { id: 'customers', fn: 'endUsers', href: '/portal/customers', built: true, screen: 'A05' },
      { id: 'users', fn: 'managementAccounts', href: '/portal/users', built: true, screen: 'A03' },
      { id: 'geography', fn: 'areaPin', href: '/portal/geography', built: true, screen: 'A06' },
      // There is no read level for assignments: only the role that may change them may list them, so this follows the write grant.
      {
        id: 'pinAssignments',
        fn: 'pinAssignments',
        levels: ['read', 'write'],
        href: '/portal/pin-assignments',
        built: true,
        screen: 'A07',
      },
    ],
  },
  {
    id: 'catalogue',
    items: [
      { id: 'products', fn: 'catalogue', href: '/portal/products', built: true, screen: 'A08' },
      { id: 'prices', fn: 'basePrice', href: '/portal/prices', built: true, screen: 'A10' },
      { id: 'offers', fn: 'coupons', href: '/portal/offers', built: true, screen: 'A11' },
      { id: 'advertisements', fn: 'advertisements', href: '/portal/advertisements', built: true, screen: 'A12' },
      { id: 'content', fn: 'cms', href: '/portal/content', built: true, screen: 'A13' },
      { id: 'inventory', fn: 'inventory', href: '/portal/inventory', built: true, screen: 'A14' },
    ],
  },
  {
    id: 'sales',
    items: [
      { id: 'orders', fn: 'orders', href: '/portal/orders', built: true, screen: 'A15' },
      { id: 'cash', fn: 'cashCollection', href: '/portal/cash', built: true, screen: 'A17' },
      { id: 'payments', fn: 'payments', href: '/portal/payments', built: true, screen: 'A17' },
      { id: 'refunds', fn: 'refunds', href: '/portal/refunds', built: true, screen: 'A18' },
      { id: 'ledgers', fn: 'ledgers', href: '/portal/ledgers', built: true, screen: 'A19' },
      { id: 'books', fn: 'books', href: '/portal/books', built: true },
      { id: 'reports', fn: 'reports', href: '/portal/reports', built: true, screen: 'A20' },
    ],
  },
  {
    id: 'service',
    items: [
      { id: 'tickets', fn: 'tickets', href: '/portal/tickets', built: true, screen: 'A21' },
      { id: 'grievances', fn: 'grievances', href: '/portal/grievances', built: true },
      { id: 'privacy', fn: 'privacyRequests', href: '/portal/privacy', built: true },
      { id: 'notifications', fn: 'notificationConfig', href: '/portal/notifications', built: true, screen: 'A22' },
      { id: 'audit', fn: 'auditLog', href: '/portal/audit', built: true, screen: 'A23' },
      { id: 'dataCentre', fn: ['imports', 'exports'], href: '/portal/data', built: true, screen: 'A24' },
      { id: 'settings', fn: 'settings', levels: ['write'], href: '/portal/settings', built: true, screen: 'A25' },
    ],
  },
]);

/**
 * True when the person holds a grant for the function (or any of several) at one of the levels (default: read). `access` is a role
 * name, or { role, restrictions } so that what was taken away from this person is hidden too (D-0268).
 */
export function canOpen(access, fn, levels = ['read']) {
  const { role, restrictions } = typeof access === 'string' ? { role: access } : (access ?? {});
  return [fn]
    .flat()
    .some((f) =>
      (POLICY[f]?.[role] ?? []).some((grant) =>
        grant.levels.some((l) => levels.includes(l) && allowsAfterRestrictions(restrictions, f, l)),
      ),
    );
}

/** The groups and items the role should see; groups with nothing in them are left out. */
export function navFor(access) {
  return NAV_GROUPS.map((g) => ({
    ...g,
    items: g.items.filter((i) => canOpen(access, i.fn, i.levels)).map((i) => ({ ...i, built: i.built === true })),
  })).filter((g) => g.items.length > 0);
}
