// The billing address a customer may give at checkout (PRD 12.1; D-0347). It is what the invoice is made out to; it changes no price,
// tax or pickup. Anywhere in India, so it is typed, not picked from the served places.
const FIELDS = Object.freeze([
  // name, shortest, longest
  ['addressLine1', 3, 200],
  ['addressLine2', 0, 200],
  ['city', 2, 80],
  ['state', 2, 60],
  ['pinCode', 6, 6],
]);
// control characters and angle brackets have no place in an address
const NOT_ALLOWED = /[\p{Cc}<>]/u;

/** { value } (null when none was given) or { field } naming the first one that is wrong. */
export function billingAddressOf(input) {
  if (input === undefined || input === null) return { value: null };
  if (typeof input !== 'object' || Array.isArray(input)) return { field: 'billingAddress' };
  const value = {};
  for (const [name, min, max] of FIELDS) {
    const raw = input[name] ?? '';
    if (typeof raw !== 'string' || NOT_ALLOWED.test(raw)) return { field: name };
    const text = raw.trim().replace(/\s+/g, ' ');
    if (text.length < min || text.length > max) return { field: name };
    if (text) value[name] = text;
  }
  if (!/^[1-9][0-9]{5}$/.test(value.pinCode)) return { field: 'pinCode' };
  return { value };
}

export const billingAddressLine = (a) => [a.addressLine1, a.addressLine2, a.city, a.state, a.pinCode].filter(Boolean).join(', ');
