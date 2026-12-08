// One definition of "this field name looks like a secret", shared by the audit writer (which refuses to store such a field) and the
// logger (which replaces its value). Two copies would drift: a name added to one and not the other leaves a gap.
const LONG_SECRET_WORDS = [
  'password',
  'passwd',
  'secret',
  'token',
  'authorization',
  'cookie',
  'apikey',
  'privatekey',
  'recoverycode',
  'cardnumber',
];
const SHORT_SECRET_KEYS = new Set(['otp', 'totp', 'cvv', 'cvc', 'pan']);

export function looksLikeSecretName(name) {
  const norm = String(name)
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  return SHORT_SECRET_KEYS.has(norm) || LONG_SECRET_WORDS.some((w) => norm.includes(w));
}
