// Password rules (PRD 7.2 names Argon2id for storage but no composition rules). My proposal, approved by the owner on
// 2026-12-08 18:25 IST: length is the rule that matters (OWASP and NIST 800-63B), no forced character classes, and a
// refusal list for the obvious. The check against public breach lists needs a
// network call, so it is in the API (apps/api/src/security/breach-check.js, D-0288), not in this pure function.
export const PASSWORD_MIN = 12; // customers, password reset (contract minLength 12)
export const PASSWORD_MIN_SUPER_ADMIN = 14; // bootstrap claim (contract minLength 14)
export const PASSWORD_MIN_MANAGEMENT = 14; // staff activation claim, every management role (D-0188; contract minLength 14)
export const PASSWORD_MAX = 256;

const COMMON = new Set(
  (
    'password passw0rd p@ssw0rd p@ssword qwerty qwertyuiop qwerty123 asdfghjkl zxcvbnm 1q2w3e4r 1qaz2wsx letmein welcome ' +
    'welcome1 admin administrator iloveyou monkey dragon football baseball abc123 trustno1 changeme secret india india123 ' +
    'bharat kunal kunalpoultry kunalpoultryfarms poultry poultryfarm chicken dewas dewas123 mumbai delhi krishna ' +
    'harharmahadev jaishriram namaste sachin cricket'
  ).split(' '),
);

export function checkPassword(password, { minLength = PASSWORD_MIN, email, mobileKey, fullName } = {}) {
  const problems = [];
  if (typeof password !== 'string') return { ok: false, problems: ['NOT_A_STRING'] };
  const len = [...password].length;
  if (len < minLength) problems.push('TOO_SHORT');
  if (len > PASSWORD_MAX) problems.push('TOO_LONG');
  if (password.trim().length === 0) problems.push('BLANK');
  const lower = password.toLowerCase();
  const squashed = lower.replace(/[^a-z0-9@]/g, '');
  const stem = squashed.replace(/[0-9!@#$%^&*]+$/, '');
  if (COMMON.has(squashed) || COMMON.has(stem)) problems.push('COMMON');
  if (new Set([...password]).size <= 2 && len > 0) problems.push('REPEATED');
  if (typeof email === 'string' && email.includes('@')) {
    const local = email.split('@')[0].toLowerCase();
    if (local.length >= 4 && lower.includes(local)) problems.push('CONTAINS_EMAIL');
  }
  if (typeof mobileKey === 'string' && mobileKey.length === 10 && password.includes(mobileKey)) problems.push('CONTAINS_MOBILE');
  if (typeof fullName === 'string') {
    for (const part of fullName.toLowerCase().split(/\s+/)) if (part.length >= 5 && lower.includes(part)) problems.push('CONTAINS_NAME');
  }
  return { ok: problems.length === 0, problems: [...new Set(problems)] };
}
