// Sensitive-field masking for Assistant Managers (PRD 6.3, 6.4, 25; D-0259). The Super Admin chooses which kinds of personal detail an
// Assistant Manager does not see. It is applied on the server to every response a management operation gives that role, by field name
// and at any depth, so a new screen is covered without its own code. Free text that a person typed (a ticket message, a note) is not
// searched.
export const MASK_FIELDS = Object.freeze(['MOBILE', 'EMAIL', 'GSTIN', 'ADDRESS']);

const HIDDEN = '***';
const MASKERS = Object.freeze({
  // every role already sees at most the last four digits of a customer's number; this hides those too
  MOBILE: () => '+91XXXXXXXXXX',
  // still the shape of an e-mail address, so the response stays within the contract
  EMAIL: (v) => (v.includes('@') ? `${v[0]}${HIDDEN}${v.slice(v.lastIndexOf('@'))}` : HIDDEN),
  GSTIN: () => HIDDEN,
  ADDRESS: () => HIDDEN,
});
const KEYS = Object.freeze({
  MOBILE: [
    'mobile',
    'alternateMobile',
    'contactMobile',
    'customerMobile',
    'mobileKey',
    'alternateMobileKey',
    'mobileMasked',
    'contactMobileMasked',
  ],
  EMAIL: ['email', 'emailKey', 'emailMasked'],
  GSTIN: ['gstin', 'buyerGstin'],
  ADDRESS: ['addressLine1', 'addressLine2', 'landmark'],
});

/** A copy of a stored invoice with the chosen kinds of the buyer's detail masked, for the PDF drawn for that role (D-0346). */
export function maskRecipient(invoice, fields) {
  const r = invoice.recipient;
  const hide = (field, value) => (fields.includes(field) && value ? HIDDEN : value);
  return { ...invoice, recipient: { ...r, address: hide('ADDRESS', r.address), gstin: hide('GSTIN', r.gstin) } };
}

/** A copy of `body` with the chosen kinds of detail masked. Anything that is not a plain object or a list is left as it is. */
export function maskBody(body, fields) {
  const byKey = new Map(fields.flatMap((f) => (KEYS[f] ?? []).map((k) => [k, MASKERS[f]])));
  if (byKey.size === 0) return body;
  const walk = (v) => {
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== 'object' || Object.getPrototypeOf(v) !== Object.prototype) return v;
    return Object.fromEntries(
      Object.entries(v).map(([k, val]) => {
        const mask = byKey.get(k);
        return [k, mask && typeof val === 'string' && val !== '' ? mask(val) : walk(val)];
      }),
    );
  };
  return walk(body);
}
