// The public customer pages (D-0232): confirm an e-mail address, choose a new password, finish a staff-assisted sign-up. The API decides
// everything that matters; these only save a round trip and turn an answer into words.
import { readActivationToken } from './activation-rules.js';

export const readPublicToken = readActivationToken;
export const CUSTOMER_PASSWORD_MIN = 12;
const PASSWORD_MAX = 256;

export function checkNewPassword({ password, confirm }) {
  const len = [...String(password ?? '')].length;
  if (len < CUSTOMER_PASSWORD_MIN) return ['PASSWORD_SHORT'];
  if (len > PASSWORD_MAX) return ['PASSWORD_LONG'];
  return String(password) === String(confirm ?? '') ? [] : ['PASSWORD_MATCH'];
}

/** The text key for a failed public request. */
/** The customer reset (contract: PasswordResetRequest) names the field `token`; the staff one (recovery-rules.js) names it `resetToken`. */
export const customerResetBody = ({ token, password }) => ({ token: String(token), newPassword: String(password) });

export function publicFailure(status, code) {
  if (status === 0) return 'network';
  if (status === 429) return 'slow';
  if (code === 'LINK_INVALID_OR_EXPIRED' || code === 'HANDOFF_LINK_INVALID' || code === 'HANDOFF_EMAIL_LINK_INVALID') return 'dead';
  if (status === 401) return 'ended';
  if (code === 'PASSWORD_REJECTED') return 'passwordRejected';
  if (code === 'EMAIL_NOT_VERIFIED') return 'emailNotVerified';
  if (status === 412) return 'changed';
  if (code === 'USER_DETAILS_IN_USE') return 'inUse';
  if (status === 422) return 'invalid';
  return 'failed';
}

export const EDITABLE = Object.freeze(['fullName', 'mobile', 'email', 'businessName']);

/** Only what the person changed, or null when nothing did. An emptied field is left as it was (none of these may be empty). */
export function draftPatch(draft, typed) {
  const changes = {};
  for (const name of EDITABLE) {
    const value = String(typed?.[name] ?? '').trim();
    if (value && value !== String(draft?.[name] ?? '')) changes[name] = value;
  }
  return Object.keys(changes).length ? { expectedVersion: draft.version, ...changes } : null;
}

export const submitBody = ({ password, termsVersion, privacyVersion, language, version }) => ({
  password: String(password),
  consent: { accepted: true, termsVersion: String(termsVersion), privacyNoticeVersion: String(privacyVersion), language },
  expectedVersion: version,
});
