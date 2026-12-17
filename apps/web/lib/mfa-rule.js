// Two-step verification of one staff account, as the staff detail page shows it and lets Super Admin change it (D-0190, PRD 7.2).
// Super Admin and General Manager always use it; Assistant Manager and Marketing use it only when Super Admin switches it on. The API tells
// ONLY Super Admin whether the rule applies and whether the person has an authenticator set up, so for anyone else these return null and
// nothing is shown. The API checks every change again; this only hides what it would refuse.
export const SWITCHABLE_ROLES = Object.freeze(['ASSISTANT_MANAGER', 'MARKETING']);
const SWITCHABLE_STATUSES = Object.freeze(['ACTIVE', 'PENDING_ACTIVATION']);

// What to say about the account: { always, required, enrolled }, or null when the API did not say.
export function mfaFact(user) {
  if (typeof user?.mfaRequired !== 'boolean') return null;
  return { always: !SWITCHABLE_ROLES.includes(user.managementRole), required: user.mfaRequired, enrolled: user.mfaEnrolled === true };
}

// Which action the page offers: 'on' (require it), 'off' (stop requiring it), 'needsReset' (it is required and an authenticator is set up,
// so it cannot be switched off until the authenticator is reset) or null (nothing to offer).
export function mfaAction(user) {
  const fact = mfaFact(user);
  if (!fact || fact.always || !SWITCHABLE_STATUSES.includes(user.status)) return null;
  if (!fact.required) return 'on';
  return fact.enrolled ? 'needsReset' : 'off';
}

// The words, in the order they are read: the rule first, then the authenticator (only where it matters).
export function mfaWords(fact, t) {
  const rule = fact.always ? t.mq_stAlways : fact.required ? t.mq_stRequired : t.mq_stNot;
  const authenticator = fact.enrolled ? t.mq_stSetUp : fact.required ? t.mq_stNotSetUp : null;
  return authenticator ? `${rule} · ${authenticator}` : rule;
}

// The version the page must send next, read from an answer that carried a version but no ETag header. A staff answer's ETag is the version
// in quotes.
export const etagFromVersion = (version) => (Number.isInteger(version) && version >= 1 ? `"${version}"` : null);
