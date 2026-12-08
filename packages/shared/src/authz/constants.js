// Shared vocabulary for the authorisation engine. Pure data, no I/O.

export const ROLES = Object.freeze(['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING']);

// Permission levels. `override` implies `decide`; `write` implies `create` (see LEVEL_IMPLIES).
//   read      view records or lists
//   create    create a new record
//   write     change an existing record or run a non-approval state action on it
//   decide    approve / reject / reconcile / execute: an approval-controlled action
//   override  overturn a decision made by someone else (PRD 6.6: Super Admin overrides a rejection)
//   delete    delete / archive-as-delete (PRD 6.3: General Manager has no delete operations)
//   export    export data out of the system
//   configure set up controls (PRD 6.6 'Configure'; ledger/opening-balance posting rules, G-35)
export const LEVELS = Object.freeze(['read', 'create', 'write', 'decide', 'override', 'delete', 'export', 'configure']);

export const LEVEL_IMPLIES = Object.freeze({
  write: ['create'],
  override: ['decide'],
});

// Record scopes a grant can carry.
//   ALL              every record
//   OWN_CREATED      records created by the acting user
//   MARKETING_SCOPE  onboarded by the acting Marketing user AND the record PIN is one of that user's assigned PINs
//                    (intersection, GAP-12 / ER-01; PRD 6.5)
export const SCOPES = Object.freeze(['ALL', 'OWN_CREATED', 'MARKETING_SCOPE']);

export const PRINCIPAL_KINDS = Object.freeze(['anonymous', 'management', 'customer', 'handoff']);

// Operation kinds (see operations.js)
export const OP_KINDS = Object.freeze(['public', 'handoff', 'customer', 'self', 'management', 'deprecated']);

// Customer account status values as defined by the OpenAPI AccountStatus enum.
export const ACCOUNT_STATUS = Object.freeze([
  'DRAFT',
  'PENDING_EMAIL_VERIFICATION',
  'PENDING_APPROVAL',
  'ACTIVE',
  'REJECTED',
  'SUSPENDED',
  'DEACTIVATED',
]);

// Denial codes. Stable strings so callers and tests do not depend on prose.
export const DENY = Object.freeze({
  UNKNOWN_OPERATION: 'UNKNOWN_OPERATION',
  DEPRECATED_OPERATION: 'DEPRECATED_OPERATION',
  UNAUTHENTICATED: 'UNAUTHENTICATED',
  WRONG_PRINCIPAL: 'WRONG_PRINCIPAL',
  ACCOUNT_INACTIVE: 'ACCOUNT_INACTIVE',
  MFA_REQUIRED: 'MFA_REQUIRED',
  STEP_UP_REQUIRED: 'STEP_UP_REQUIRED',
  NO_GRANT: 'NO_GRANT',
  EXPLICIT_DENY: 'EXPLICIT_DENY',
  SCOPE_DENIED: 'SCOPE_DENIED',
  CONDITION_FAILED: 'CONDITION_FAILED',
  SELF_APPROVAL: 'SELF_APPROVAL',
  RESOURCE_REQUIRED: 'RESOURCE_REQUIRED',
  OBJECT_NOT_OWNED: 'OBJECT_NOT_OWNED',
  CUSTOMER_STATUS: 'CUSTOMER_STATUS',
  HANDOFF_MISMATCH: 'HANDOFF_MISMATCH',
  PURPOSE_UNMAPPED: 'PURPOSE_UNMAPPED',
  INVALID_POLICY_INPUT: 'INVALID_POLICY_INPUT',
});
