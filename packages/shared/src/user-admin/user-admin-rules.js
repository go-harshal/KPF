// Management-user administration (PRD 5.3, 6.2, 6.3, 7.6; Q-08, Q-18; D-0110). Pure rules, no database.
export const ROLE_RANK = Object.freeze({ MARKETING: 1, ASSISTANT_MANAGER: 2, GENERAL_MANAGER: 3, SUPER_ADMIN: 4 });
export const MANAGEMENT_ROLES = Object.freeze(Object.keys(ROLE_RANK));

// Fields the contract's UserPatchRequest names that are NOT built yet, each with the reason (D-0110). They are refused loudly,
// never ignored, so nobody believes a change was made.
export const UNSUPPORTED_PATCH_FIELDS = Object.freeze({
  email: 'EMAIL_CHANGE_NEEDS_VERIFICATION_FLOW',
  customerTypes: 'NOT_A_MANAGEMENT_FIELD',
  assignedPinCodeIds: 'USE_PIN_ASSIGNMENT_OPERATIONS',
  fieldMaskingPolicy: 'MASKING_POLICY_NOT_DESIGNED',
  permissions: 'ROLE_MATRIX_IS_FIXED',
});

const clean = (v) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : null);

/** Checks a PATCH body. Answers { ok:true, value, expectedVersion } or { ok:false, field, reason }. */
export function checkUserPatch(body) {
  for (const [field, reason] of Object.entries(UNSUPPORTED_PATCH_FIELDS))
    if (body[field] !== undefined) return { ok: false, field, reason };
  const value = {};
  if (body.fullName !== undefined) {
    const t = clean(body.fullName);
    if (t === null || t.length < 2 || t.length > 120) return { ok: false, field: 'fullName', reason: 'NAME_LENGTH' };
    value.fullName = t;
  }
  if (body.mobile !== undefined) value.mobile = body.mobile;
  if (body.role !== undefined) {
    if (!MANAGEMENT_ROLES.includes(body.role)) return { ok: false, field: 'role', reason: 'ROLE_NOT_VALID' };
    value.role = body.role;
  }
  if (body.reportsToUserId !== undefined) value.reportsToUserId = body.reportsToUserId === '' ? null : body.reportsToUserId;
  return { ok: true, value, expectedVersion: Number.isInteger(body.expectedVersion) ? body.expectedVersion : null };
}

/**
 * May `actorRole` change `from` into `to`? Nobody becomes or stops being the one Super Admin; a General Manager only moves
 * people between the roles below General Manager (PRD 6.3, Q-08). Answers null when allowed, otherwise a reason.
 */
export function roleChangeProblem(actorRole, from, to) {
  if (from === to) return null;
  if (from === 'SUPER_ADMIN' || to === 'SUPER_ADMIN') return 'SUPER_ADMIN_ROLE_IS_FIXED';
  if (actorRole === 'SUPER_ADMIN') return null;
  if (actorRole === 'GENERAL_MANAGER')
    return ROLE_RANK[from] < ROLE_RANK.GENERAL_MANAGER && ROLE_RANK[to] < ROLE_RANK.GENERAL_MANAGER ? null : 'ABOVE_YOUR_ROLE';
  return 'NOT_PERMITTED';
}

/** Who a person of `role` may report to (PRD 5.3). The contract has ONE reportsToUserId, so a Marketing user names one of the two. */
export const REPORTS_TO_ROLES = Object.freeze({
  SUPER_ADMIN: [],
  GENERAL_MANAGER: [],
  ASSISTANT_MANAGER: ['GENERAL_MANAGER'],
  MARKETING: ['GENERAL_MANAGER', 'ASSISTANT_MANAGER'],
});
export const reportsToProblem = (role, managerRole) => {
  if (managerRole === null) return null;
  return REPORTS_TO_ROLES[role]?.includes(managerRole) ? null : 'REPORTS_TO_ROLE_NOT_ALLOWED';
};

/** Status moves. A Super Admin is never deactivated through the API: the account is the only one and nobody could undo it. */
export function statusChangeProblem({ action, targetRole, targetStatus, isSelf }) {
  if (isSelf) return 'SELF_ACTION';
  if (targetRole === 'SUPER_ADMIN') return 'SUPER_ADMIN_ROLE_IS_FIXED';
  if (action === 'deactivate') return ['ACTIVE', 'PENDING_ACTIVATION'].includes(targetStatus) ? null : 'NOT_ACTIVE';
  if (action === 'reactivate') return targetStatus === 'DEACTIVATED' ? null : 'NOT_DEACTIVATED';
  return 'UNKNOWN_ACTION';
}
