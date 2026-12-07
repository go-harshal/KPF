// Transcription of PRD v2.0 section 6.6 "Permission and approval matrix", cell by cell.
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
  basePrice: { label: 'Base prices', SUPER_ADMIN: 'Yes', GENERAL_MANAGER: 'No', ASSISTANT_MANAGER: 'Read-only', MARKETING: 'No' },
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
    MARKETING: 'Assign/use GM-created offer only',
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
    GENERAL_MANAGER: 'Edit all CMS content',
    ASSISTANT_MANAGER: 'Read-only',
    MARKETING: 'No',
  },
  areaPin: { label: 'Areas and PIN codes', SUPER_ADMIN: 'Yes', GENERAL_MANAGER: 'No', ASSISTANT_MANAGER: 'Read-only', MARKETING: 'No' },
  orders: {
    label: 'Orders',
    SUPER_ADMIN: 'Yes',
    GENERAL_MANAGER: 'Yes',
    ASSISTANT_MANAGER: 'Read-only',
    MARKETING: 'View own customer order context only',
  },
  inventory: {
    label: 'Inventory adjustments',
    SUPER_ADMIN: 'Configure/approve',
    GENERAL_MANAGER: 'Create/approve subject to no self-approval',
    ASSISTANT_MANAGER: 'Read-only',
    MARKETING: 'No',
  },
  cashCollection: {
    label: 'Cash collection',
    SUPER_ADMIN: 'Approve',
    GENERAL_MANAGER: 'Approve',
    ASSISTANT_MANAGER: 'No approval',
    MARKETING: 'Collect and submit request',
  },
  refunds: { label: 'Refunds', SUPER_ADMIN: 'Approve and execute', GENERAL_MANAGER: 'No', ASSISTANT_MANAGER: 'No', MARKETING: 'No' },
  auditLog: {
    label: 'Audit log',
    SUPER_ADMIN: 'Yes',
    GENERAL_MANAGER: 'No unless explicitly granted',
    ASSISTANT_MANAGER: 'No',
    MARKETING: 'No',
  },
  tickets: { label: 'Tickets', SUPER_ADMIN: 'L3', GENERAL_MANAGER: 'L2', ASSISTANT_MANAGER: 'L1', MARKETING: 'Create/view own tickets' },
});

// Visible unless the PRD cell is "No" or "No unless ...". Grants are the server's call.
// ASSUMPTION (needs owner confirmation): the cell "No approval" (Assistant Manager, cash collection) means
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
