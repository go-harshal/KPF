// The invoice details form: the boxes as the value the API stores, and why a save was refused. The API checks every value again.
const HINDI = ['legalName', 'address', 'stateName', 'terms', 'paymentText'];
const PLAIN = [
  'legalName',
  'address',
  'stateName',
  'stateCode',
  'gstin',
  'numberPrefix',
  'signatoryName',
  'terms',
  'paymentText',
  'phone',
  'email',
];
const REASONS = [
  'DETAILS_MISSING',
  'GSTIN_NOT_VALID',
  'GSTIN_STATE_MISMATCH',
  'STATE_CODE_NOT_VALID',
  'PREFIX_NOT_VALID',
  'TEXT_NOT_VALID',
];

export function invoiceForm(fields) {
  const value = Object.fromEntries(PLAIN.map((k) => [k, String(fields[k] ?? '').trim()]));
  value.enabled = fields.enabled !== undefined;
  value.hi = Object.fromEntries(HINDI.map((k) => [k, String(fields[`hi_${k}`] ?? '').trim()]).filter(([, t]) => t !== ''));
  return value;
}

export function invoiceFailure(res) {
  if (res.code === 'STEP_UP_CANCELLED') return 'cancelled';
  if (res.status === 412 || res.status === 409) return 'changed';
  const reason = res.errors?.find((e) => REASONS.includes(e.message))?.message;
  return res.status === 422 && reason ? reason : 'failed';
}
