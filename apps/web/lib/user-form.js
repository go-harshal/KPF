// Staff account edit form (screen A03, detail): what the person may type, what is sent, and which roles and managers may be chosen.
// The API repeats every check; these only save a round trip and say the problem in words.
export const ROLE_RANK = Object.freeze({ MARKETING: 1, ASSISTANT_MANAGER: 2, GENERAL_MANAGER: 3, SUPER_ADMIN: 4 });
// Who a person of each role may report to (PRD 5.3; the API holds the same table).
export const REPORTS_TO_ROLES = Object.freeze({
  SUPER_ADMIN: [],
  GENERAL_MANAGER: [],
  ASSISTANT_MANAGER: ['GENERAL_MANAGER'],
  MARKETING: ['GENERAL_MANAGER', 'ASSISTANT_MANAGER'],
});
const MOBILE = /^(\+91)?[0-9]{10}$/;

/** Roles the actor may give: a Super Admin any of the three below; a General Manager only the two below General Manager. Nobody gets Super Admin. */
export function rolesTheActorMayGive(actorRole) {
  if (actorRole === 'SUPER_ADMIN') return ['GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING'];
  if (actorRole === 'GENERAL_MANAGER') return ['ASSISTANT_MANAGER', 'MARKETING'];
  return [];
}

/** May this actor change this person at all? The API wants the actor above the target; the single Super Admin is never changed here. */
export function actorOutranks(actorRole, targetRole) {
  if (!targetRole || targetRole === 'SUPER_ADMIN') return false;
  return (ROLE_RANK[actorRole] ?? 0) > (ROLE_RANK[targetRole] ?? 0);
}

export const startForm = (u) => ({
  fullName: u?.fullName ?? '',
  mobile: '',
  role: u?.managementRole ?? '',
  reportsToUserId: u?.reportsToUserId ?? '',
});

/** Compares the form with the saved person and returns { body, problems }. An empty mobile box keeps the saved number (the API never returns it). */
export function userPatch(user, form) {
  const problems = [];
  const body = {};
  const name = String(form.fullName ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 120) problems.push('NAME_LENGTH');
  else if (name !== user.fullName) body.fullName = name;
  const mobile = String(form.mobile ?? '').trim();
  if (mobile) {
    if (!MOBILE.test(mobile)) problems.push('NOT_AN_INDIAN_MOBILE');
    else body.mobile = mobile;
  }
  if (form.role && form.role !== user.managementRole) body.role = form.role;
  if ((form.reportsToUserId ?? '') !== (user.reportsToUserId ?? '')) body.reportsToUserId = form.reportsToUserId ?? '';
  return { body, problems };
}

/** The people a person of `role` may report to, from a list of active staff. The person themselves is never offered. */
export function managerChoices(role, staff, selfId) {
  const allowed = REPORTS_TO_ROLES[role] ?? [];
  return staff.filter((s) => s.id !== selfId && s.status === 'ACTIVE' && allowed.includes(s.managementRole));
}

// ---- inviting a new staff member (D-0188) -------------------------------------------------------------------------------------
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The empty form. The role starts empty so nobody is invited with a role by accident. */
export const newStaffForm = () => ({ fullName: '', email: '', emailAgain: '', mobile: '', role: '', reportsToUserId: '' });

/**
 * Checks the invitation form and builds the request body: { body, problems }. The e-mail address is where the one-time activation link
 * goes, so it is checked more than a sign-in box would be. Nothing is sent when problems is not empty.
 */
export function userCreate(form, actorRole) {
  const problems = [];
  const name = String(form.fullName ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 120) problems.push('NAME_LENGTH');
  const email = String(form.email ?? '').trim();
  if (!EMAIL.test(email) || email.length > 254) problems.push('EMAIL_NOT_VALID');
  // The link goes only to this address and it cannot be changed later, so it is typed twice: a slip would send a live link to a stranger.
  else if (
    email.toLowerCase() !==
    String(form.emailAgain ?? '')
      .trim()
      .toLowerCase()
  )
    problems.push('EMAIL_MISMATCH');
  const mobile = String(form.mobile ?? '').trim();
  if (!MOBILE.test(mobile)) problems.push('NOT_AN_INDIAN_MOBILE');
  if (!rolesTheActorMayGive(actorRole).includes(form.role)) problems.push('ROLE_NOT_VALID');
  const body = { fullName: name, email, mobile, role: form.role };
  if (form.reportsToUserId) body.reportsToUserId = form.reportsToUserId;
  return { body, problems };
}
