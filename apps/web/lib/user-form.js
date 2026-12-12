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
