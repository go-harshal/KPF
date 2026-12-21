// What the customer edit form sends. The API accepts a partial change (only the fields present) and checks everything again; this
// builds the smallest change and catches mistakes early with the same reason codes. The saved GSTIN, alternate mobile and notes are
// NOT returned by the API, so an empty box here means "keep what is saved", never "clear it".
const MOBILE = /^(\+91)?[0-9]{10}$/;
const GSTIN = /^[0-9A-Z]{15}$/;

/**
 * current: the customer as the API returned it (only fullName matters here).
 * fields: { fullName, alternateMobile, gstin, additionalInformation } as typed.
 * Returns { body, problems }. body is empty when nothing was changed.
 */
export function customerPatch(current, fields) {
  const body = {};
  const problems = [];
  const name = fields.fullName.trim();
  if (name.length < 2 || name.length > 120) problems.push('NAME_LENGTH');
  else if (name !== (current?.fullName ?? '').trim()) body.fullName = name;
  const mobile = fields.alternateMobile.replace(/\s+/g, '');
  if (mobile) {
    if (MOBILE.test(mobile)) body.alternateMobile = mobile;
    else problems.push('MOBILE_NOT_VALID');
  }
  const gstin = fields.gstin.trim().toUpperCase();
  if (gstin) {
    if (GSTIN.test(gstin)) body.gstin = gstin;
    else problems.push('GSTIN_NOT_VALID');
  }
  const info = fields.additionalInformation.trim();
  if (info) {
    if (info.length <= 1000) body.additionalInformation = info;
    else problems.push('INFO_LENGTH');
  }
  return { body, problems };
}

// Account status changes (D-0207): which buttons a customer in each status offers. The server decides again.
const STATUS_ACTIONS = { ACTIVE: ['suspend', 'deactivate'], SUSPENDED: ['reactivate', 'deactivate'], DEACTIVATED: ['reactivate'] };
export const statusActions = (status) => STATUS_ACTIONS[status] ?? [];

// The reason is required, 3 to 500 characters; it is kept in the audit log and never e-mailed.
export const reasonProblem = (text) => {
  const n = String(text ?? '').trim().length;
  return n < 3 ? 'TOO_SHORT' : n > 500 ? 'TOO_LONG' : null;
};
