// Management-user administration (PRD 5.3, 6.2, 6.3, 7.2, 7.6; Q-08, Q-18; D-0110, D-0188). Pure rules, no database.
import { emailKey, mobileKey, mobileStorage } from '../security/uniqueness-keys.js';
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

/** The name an erased staff account is left with (D-0265). It is what reports show for that person afterwards. */
export const DELETED_STAFF_NAME = 'Deleted staff account';

/** Why a staff account may not be deleted, or null. Deletion is permanent, so it must be deactivated first (D-0265). */
export function deletionProblem({ targetRole, targetStatus, isSelf }) {
  if (isSelf) return 'SELF_ACTION';
  if (targetRole === 'SUPER_ADMIN') return 'SUPER_ADMIN_ROLE_IS_FIXED';
  return targetStatus === 'DEACTIVATED' ? null : 'NOT_DEACTIVATED';
}

// ---- creating staff by invitation (D-0188) ------------------------------------------------------------------------------------------

/** How long an e-mailed activation link works. The PRD says "expiring" and gives no figure; 24 hours is my proposal (D-0188). */
export const STAFF_ACTIVATION_HOURS = 24;
export const STAFF_ACTIVATION_MINUTES = STAFF_ACTIVATION_HOURS * 60;
export const activationExpiry = (at) => new Date(at.getTime() + STAFF_ACTIVATION_HOURS * 3600 * 1000);

/** Fields of the contract's UserCreateRequest that are NOT honoured, each with the reason. Refused loudly, never ignored. */
export const UNSUPPORTED_CREATE_FIELDS = Object.freeze({
  permissions: 'ROLE_MATRIX_IS_FIXED',
  assignedPinCodeIds: 'USE_PIN_ASSIGNMENT_OPERATIONS',
});

/**
 * May `actorRole` create a person with `role`? Nobody creates a second Super Admin (the one account comes from the operator
 * bootstrap); a General Manager creates only the roles below General Manager (PRD 6.3, Q-08). null when allowed, else a reason.
 */
export function roleCreateProblem(actorRole, role) {
  if (role === 'SUPER_ADMIN') return 'SUPER_ADMIN_ROLE_IS_FIXED';
  if (actorRole === 'SUPER_ADMIN') return null;
  if (actorRole === 'GENERAL_MANAGER') return ROLE_RANK[role] < ROLE_RANK.GENERAL_MANAGER ? null : 'ABOVE_YOUR_ROLE';
  return 'NOT_PERMITTED';
}

/**
 * Checks a POST /admin/users body. Answers { ok:true, value } or { ok:false, field, reason, forbidden? }; `forbidden` marks a role the actor
 * may not give (403), everything else is a 422. The e-mail is kept as typed (trimmed) and its key is the lower-cased form.
 */
export function checkUserCreate(body, { actorRole } = {}) {
  for (const [field, reason] of Object.entries(UNSUPPORTED_CREATE_FIELDS)) {
    const v = body[field];
    if (v !== undefined && !(Array.isArray(v) && v.length === 0)) return { ok: false, field, reason };
  }
  if (body.status !== undefined && body.status !== 'PENDING_ACTIVATION')
    return { ok: false, field: 'status', reason: 'NEW_STAFF_START_PENDING' };
  const name = clean(body.fullName);
  if (name === null || name.length < 2 || name.length > 120) return { ok: false, field: 'fullName', reason: 'NAME_LENGTH' };
  const email = typeof body.email === 'string' ? body.email.trim() : '';
  const key = emailKey(email);
  if (key === null) return { ok: false, field: 'email', reason: 'EMAIL_NOT_VALID' };
  const stored = mobileStorage(body.mobile);
  if (stored === null) return { ok: false, field: 'mobile', reason: 'NOT_AN_INDIAN_MOBILE' };
  if (!MANAGEMENT_ROLES.includes(body.role)) return { ok: false, field: 'role', reason: 'ROLE_NOT_VALID' };
  const problem = roleCreateProblem(actorRole, body.role);
  if (problem) return { ok: false, field: 'role', reason: problem, forbidden: true };
  const reportsToUserId =
    body.reportsToUserId === undefined || body.reportsToUserId === null || body.reportsToUserId === '' ? null : body.reportsToUserId;
  if (reportsToUserId !== null && typeof reportsToUserId !== 'string')
    return { ok: false, field: 'reportsToUserId', reason: 'ID_NOT_VALID' };
  return {
    ok: true,
    value: { fullName: name, email, emailKey: key, mobile: stored, mobileKey: mobileKey(stored), role: body.role, reportsToUserId },
  };
}

/** PRD 7.2: two-step verification is mandatory for Super Admin and General Manager; Super Admin may switch it on for the others. */
export const MFA_MANDATORY_ROLES = Object.freeze(['SUPER_ADMIN', 'GENERAL_MANAGER']);
export const mfaSetupRequired = (role, mfaRequired = false) => mfaRequired === true || MFA_MANDATORY_ROLES.includes(role);

/** The one answer of "ask for a staff password reset link" (D-0189): the same for every address, so it cannot be used to find out who has an account. */
export const ADMIN_FORGOT_MESSAGE = 'If a staff account uses that address, we have sent a password reset email to it.';
export const adminForgotAcknowledgement = (requestId) => ({ requestId, message: ADMIN_FORGOT_MESSAGE });

/** Checks the body of a staff e-mail change (D-0216). Answers { ok:true, value:{ email, emailKey } } or { ok:false, field, reason }. */
export function checkEmailChange(body) {
  const email = typeof body?.email === 'string' ? body.email.trim() : '';
  const key = emailKey(email);
  if (key === null) return { ok: false, field: 'email', reason: 'EMAIL_NOT_VALID' };
  return { ok: true, value: { email, emailKey: key } };
}
