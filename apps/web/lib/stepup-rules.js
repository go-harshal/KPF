// Re-authentication ("step-up") for sensitive management actions (PRD 7.2; API operations marked stepUp).
// The API refuses such an action with 403 STEP_UP_REQUIRED when the last authenticator check is too old. The page then asks for a
// fresh code, sends it to /bff/auth/mfa with challengeId "reauth", and repeats the action once.
// Pure functions only; nothing here stores or logs a code.

/** True for the API's "do the authenticator check again first" answer. */
export const needsStepUp = (res) => Boolean(res) && res.ok === false && res.status === 403 && res.code === 'STEP_UP_REQUIRED';

/** An authenticator code is 6 digits; a recovery code is letters and digits. Spaces and dashes are ignored by the API, so are removed here. */
export function cleanCode(raw) {
  return String(raw ?? '')
    .replace(/[\s-]/g, '')
    .toUpperCase();
}

/** Why a code cannot be sent, as a code the page turns into a message; null when it can be sent. */
export function codeProblem(raw) {
  const c = cleanCode(raw);
  if (c === '') return 'EMPTY';
  if (!/^[A-Z0-9]{6,20}$/.test(c)) return 'FORMAT';
  return null;
}

/** The message key for a failed re-authentication answer. */
export function stepUpFailure(res) {
  if (!res || res.ok) return null;
  if (res.status === 0) return 'NETWORK';
  if (res.status === 401 && res.code === 'MFA_CODE_INVALID') return 'WRONG';
  if (res.status === 429) return 'SLOW';
  if (res.status === 423) return 'LOCKED';
  return 'FAILED';
}
