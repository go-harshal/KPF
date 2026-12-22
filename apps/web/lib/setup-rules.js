// First-time set-up of the Super Admin account: the one-time claim and the authenticator. Only checks typed text before it is sent;
// the API decides (the setup token, the e-mail address the owner approved, password strength, and that only one Super Admin exists).

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const PASSWORD_MIN = 14;

/** Codes for what is wrong with the claim form, in the order of the fields; an empty list means it can be sent. */
export function checkClaim({ email, token, password, confirm, device }) {
  const problems = [];
  const e = String(email ?? '').trim();
  if (!EMAIL.test(e) || e.length > 254) problems.push('EMAIL');
  const tk = String(token ?? '').trim();
  if (tk.length < 32 || tk.length > 512) problems.push('TOKEN');
  const pw = String(password ?? '');
  if (pw.length < PASSWORD_MIN) problems.push('PASSWORD_SHORT');
  else if (pw.length > 256) problems.push('PASSWORD_LONG');
  else if (pw !== String(confirm ?? '')) problems.push('PASSWORD_MATCH');
  const d = String(device ?? '').trim();
  if (d.length < 2 || d.length > 100) problems.push('DEVICE');
  return problems;
}

/** The request body for the claim. Call only when checkClaim is empty. */
export const claimBody = ({ email, token, password, device }) => ({
  email: String(email).trim(),
  setupToken: String(token).trim(),
  newPassword: String(password),
  deviceName: String(device).trim(),
});

/** The setup key in groups of four letters, easier to read and type into an authenticator app. */
export const groupSecret = (secret) =>
  String(secret ?? '')
    .replace(/\s+/g, '')
    .replace(/(.{4})/g, '$1 ')
    .trim();

/** The recovery codes as a plain text file the person keeps safe. Nothing else is put in it. */
export const recoveryText = (codes, title) => `${title}\n\n${codes.map((c, i) => `${String(i + 1).padStart(2, '0')}  ${c}`).join('\n')}\n`;

/** The text key for a failed claim, enrol or confirm answer. */
export function setupFailure(status, code) {
  if (status === 0) return 'network';
  if (status === 401 && code === 'BOOTSTRAP_CLAIM_INVALID') return 'claimInvalid';
  if (status === 401 && code === 'MFA_CODE_INVALID') return 'wrongCode';
  if (status === 401) return 'signedOut';
  // More than a few minutes since signing in. There is no authenticator to ask a code from yet, so the person signs in again.
  if (status === 403 && code === 'STEP_UP_REQUIRED') return 'signInAgain';
  if (status === 409) return code === 'MFA_ALREADY_ENROLLED' ? 'alreadyEnrolled' : 'conflict';
  if (status === 410) return 'claimClosed';
  if (status === 422) return code === 'PASSWORD_REJECTED' ? 'passwordRejected' : 'invalid';
  if (status === 429) return 'slow';
  if (status === 423) return 'locked';
  return 'failed';
}
