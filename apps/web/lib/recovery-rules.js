// Staff password recovery pages (D-0189): checking what is typed before it is sent, and turning the API's answer into a text key. The API
// decides everything that matters (whether an account uses the address, the link, whether the password is acceptable); these only save a
// round trip and say the problem in words.
import { readActivationToken } from './activation-rules.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const PASSWORD_MIN = 14;
const PASSWORD_MAX = 256;

/** The token from "#token=…" in a reset link: the same shape and the same rules as an activation link (32 to 512 URL-safe characters). */
export const readResetToken = readActivationToken;

/** ['EMAIL'] when the address cannot be right; an empty list means it can be sent. */
export function checkForgot({ email }) {
  const e = String(email ?? '').trim();
  return EMAIL.test(e) && e.length <= 254 ? [] : ['EMAIL'];
}
export const forgotBody = ({ email }) => ({ email: String(email).trim() });

/** Codes for what is wrong with the new password, in the order of the fields; an empty list means it can be sent. */
export function checkReset({ password, confirm }) {
  const pw = String(password ?? '');
  const len = [...pw].length;
  if (len < PASSWORD_MIN) return ['PASSWORD_SHORT'];
  if (len > PASSWORD_MAX) return ['PASSWORD_LONG'];
  return pw === String(confirm ?? '') ? [] : ['PASSWORD_MATCH'];
}
/** The request body. Call only when checkReset is empty and there is a token. */
export const resetBody = ({ token, password }) => ({ resetToken: String(token), newPassword: String(password) });

/** The text key for a failed "ask for a link" answer. */
export function forgotFailure(status) {
  if (status === 0) return 'network';
  if (status === 429) return 'slow';
  if (status === 422) return 'invalid';
  return 'failed';
}

/** The text key for a failed "choose a new password" answer. 'dead' means the link cannot be used any more, so the page offers a new one. */
export function resetFailure(status, code) {
  if (status === 0) return 'network';
  if (status === 400 && code === 'LINK_INVALID_OR_EXPIRED') return 'dead';
  if (status === 422 && code === 'PASSWORD_REJECTED') return 'passwordRejected';
  if (status === 422) return 'invalid';
  if (status === 429) return 'slow';
  return 'failed';
}

/** How long to wait, from a Retry-After header: whole seconds up to 90, whole minutes after that. null when the header is missing or unusable. */
export function waitFrom(retryAfter) {
  const n = Number(retryAfter);
  if (!Number.isFinite(n) || n <= 0) return null;
  const s = Math.ceil(n);
  return s <= 90 ? { unit: 'seconds', n: s } : { unit: 'minutes', n: Math.ceil(s / 60) };
}
