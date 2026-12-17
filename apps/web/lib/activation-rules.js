// Staff activation page (D-0188): reading the link and checking what is typed before it is sent. The API decides everything that matters
// (the link, the e-mail address it was sent to, whether the password is acceptable); these only save a round trip and say the problem in words.

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const PASSWORD_MIN = 14;
const TOKEN = /^[A-Za-z0-9_-]{32,512}$/;

/**
 * The token from the part of the address after "#": "#token=abc". A link that does not look like one gives ''. The token is in the
 * fragment on purpose: a browser never sends it to a server, so it is not in access logs or Referer headers.
 */
export function readActivationToken(hash) {
  const m = /^#?token=([^&]*)$/.exec(String(hash ?? ''));
  if (!m) return '';
  let value;
  try {
    value = decodeURIComponent(m[1]);
  } catch {
    return '';
  }
  return TOKEN.test(value) ? value : '';
}

/** Codes for what is wrong with the form, in the order of the fields; an empty list means it can be sent. */
export function checkActivation({ email, password, confirm }) {
  const problems = [];
  const e = String(email ?? '').trim();
  if (!EMAIL.test(e) || e.length > 254) problems.push('EMAIL');
  const pw = String(password ?? '');
  if ([...pw].length < PASSWORD_MIN) problems.push('PASSWORD_SHORT');
  else if ([...pw].length > 256) problems.push('PASSWORD_LONG');
  else if (pw !== String(confirm ?? '')) problems.push('PASSWORD_MATCH');
  return problems;
}

/** The request body. Call only when checkActivation is empty and there is a token. */
export const activationBody = ({ email, token, password }) => ({
  email: String(email).trim(),
  activationToken: String(token),
  newPassword: String(password),
});

/** The text key for a failed activation answer. */
export function activationFailure(status, code) {
  if (status === 0) return 'network';
  if (status === 400 && code === 'ACTIVATION_LINK_INVALID') return 'linkInvalid';
  if (status === 422 && code === 'PASSWORD_REJECTED') return 'passwordRejected';
  if (status === 422) return 'invalid';
  if (status === 429) return 'slow';
  return 'failed';
}
