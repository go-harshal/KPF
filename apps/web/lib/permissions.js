// Transcription of PRD v2.0 section 6.6 "Permission and approval matrix", cell by cell, with the owner changes of
// 2026-12-08 (answers Q-01..Q-19 and the second round) applied. Changed cells are listed in OWNER_AMENDED; the PRD file carries the same changes (D-0067).
// UX ONLY. This decides which navigation entries are shown. It is NOT access control:
// the API enforces permissions (deny by default) and may grant or remove access per user.
export const ROLES = Object.freeze(['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING']);

export const MATRIX = Object.freeze({
  managementAccounts: {
    label: 'Management accounts',
    SUPER_ADMIN: 'Full; one Super Admin account',
    GENERAL_MANAGER: 'Create users below GM; edit permitted users; no delete',
    ASSISTANT_MANAGER: 'Read-only',
    MARKETING: 'No',
  },
  endUsers: {
    label: 'End users',
    SUPER_ADMIN: 'Full',
    GENERAL_MANAGER: 'Create/edit within scope',
    ASSISTANT_MANAGER: 'Read-only',
    MARKETING: 'Create draft and submit; no edits after submit',
  },
  onboardingApproval: {
    label: 'Onboarding approval',
    SUPER_ADMIN: 'Yes; can override rejection',
    GENERAL_MANAGER: 'Yes',
    ASSISTANT_MANAGER: 'No',
    MARKETING: 'No',
  },
  basePrice: {
    label: 'Base prices',
    SUPER_ADMIN: 'Yes; create, edit and publish (owner Q-02)',
    GENERAL_MANAGER: 'Create/edit/publish/view/read (owner Q-02)',
    ASSISTANT_MANAGER: 'Read-only',
    MARKETING: 'No',
  },
  catalogue: {
    label: 'Catalogue',
    SUPER_ADMIN: 'Full',
    GENERAL_MANAGER: 'Permitted product management except price',
    ASSISTANT_MANAGER: 'Read-only',
    MARKETING: 'No',
  },
  coupons: {
    label: 'Coupons',
    SUPER_ADMIN: 'Full',
    GENERAL_MANAGER: 'Create/edit/publish/disable',
    ASSISTANT_MANAGER: 'Read-only',
    MARKETING: 'Assign/use Super Admin- or GM-created offers only (owner Q-15)',
  },
  advertisements: {
    label: 'Advertisements',
    SUPER_ADMIN: 'Full including delete',
    GENERAL_MANAGER: 'Create/edit/publish/pause; no delete',
    ASSISTANT_MANAGER: 'Read-only',
    MARKETING: 'No',
  },
  cms: {
    label: 'CMS content',
    SUPER_ADMIN: 'Full',
    GENERAL_MANAGER: 'Edit all CMS content, including publish/restore of legal pages (owner Q-06)',
    ASSISTANT_MANAGER: 'Read-only',
    MARKETING: 'No',
  },
  areaPin: {
    label: 'Areas and PIN codes',
    SUPER_ADMIN: 'Yes',
    GENERAL_MANAGER: 'Read-only (owner parity)',
    ASSISTANT_MANAGER: 'Read-only',
    MARKETING: 'No',
  },
  orders: {
    label: 'Orders',
    SUPER_ADMIN: 'Yes',
    GENERAL_MANAGER: 'Yes',
    ASSISTANT_MANAGER: 'Read-only',
    MARKETING: 'View own customer order context only',
  },
  inventory: {
    label: 'Inventory adjustments',
    SUPER_ADMIN: 'Configure/approve; create/write (owner Q-04)',
    GENERAL_MANAGER: 'Create/approve subject to no self-approval',
    ASSISTANT_MANAGER: 'Read-only',
    MARKETING: 'No',
  },
  cashCollection: {
    label: 'Cash collection',
    SUPER_ADMIN:
      'Approve; record counter cash, which needs no approval (owner Q-03); type the bank transaction number against it (owner R4-1)',
    GENERAL_MANAGER: 'Approve',
    ASSISTANT_MANAGER: 'No approval',
    MARKETING: 'Collect and submit request',
  },
  refunds: { label: 'Refunds', SUPER_ADMIN: 'Approve and execute', GENERAL_MANAGER: 'No', ASSISTANT_MANAGER: 'No', MARKETING: 'No' },
  auditLog: {
    label: 'Audit log',
    SUPER_ADMIN: 'Yes',
    GENERAL_MANAGER: 'Yes, read only (owner parity)',
    ASSISTANT_MANAGER: 'Yes, read only (owner Q-17)',
    MARKETING: 'No',
  },
  tickets: { label: 'Tickets', SUPER_ADMIN: 'L3', GENERAL_MANAGER: 'L2', ASSISTANT_MANAGER: 'L1', MARKETING: 'Create/view own tickets' },
});

// Cells the owner changed from the PRD text on 2026-12-08, as [module, role, owner answer].
export const OWNER_AMENDED = Object.freeze([
  ['basePrice', 'GENERAL_MANAGER', 'Q-02'],
  ['coupons', 'MARKETING', 'Q-15'],
  ['cms', 'GENERAL_MANAGER', 'Q-06'],
  ['inventory', 'SUPER_ADMIN', 'Q-04'],
  ['cashCollection', 'SUPER_ADMIN', 'Q-03'],
  ['auditLog', 'ASSISTANT_MANAGER', 'Q-17'],
  ['auditLog', 'GENERAL_MANAGER', 'parity'],
  ['areaPin', 'GENERAL_MANAGER', 'parity'],
]);

// Visible unless the PRD cell is "No" or "No unless ...". Grants are the server's call.
// Owner-confirmed 2026-12-07 (D-0048): the cell "No approval" (Assistant Manager, cash collection) means
// the role may see cash requests but cannot approve them, so the module is shown.
export function isVisible(role, key) {
  const cell = MATRIX[key]?.[role];
  if (typeof cell !== 'string') return false;
  return !/^No($|\s)/.test(cell) || /^No approval/.test(cell);
}

export function visibleModules(role) {
  if (!ROLES.includes(role)) return [];
  return Object.keys(MATRIX).filter((k) => isVisible(role, k));
}
