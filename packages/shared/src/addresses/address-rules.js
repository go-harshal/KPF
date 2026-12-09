// A customer's own saved addresses (D-0109). Pure rules, no database.
//
// The contract (AddressInput / AddressPatchRequest) gives lengths but not what an empty text means, how many addresses a
// customer may keep, or what happens to the default one. Those three are PROPOSALS recorded in D-0109:
//   - an empty text for an optional field clears it; the address line and the contact name can never be empty;
//   - at most MAX_ACTIVE_ADDRESSES active addresses per customer, so the list never grows without bound;
//   - exactly one active address is the default; the last active address cannot be removed (it carries the customer's PIN code,
//     and the price depends on a valid PIN code).
import * as uniquenessKeys from '../security/uniqueness-keys.js';

export const MAX_ACTIVE_ADDRESSES = 10;
export const SAVED_ADDRESS_LABEL = 'Saved address';

const clean = (v) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : null);

// field -> [min, max, clearable]
const TEXT = Object.freeze({
  addressLine1: [3, 200, false],
  addressLine2: [1, 200, true],
  landmark: [1, 150, true],
  businessName: [1, 150, true],
  contactPerson: [1, 100, false],
});

/**
 * Checks and normalises the editable fields. `body` is already schema-valid; this adds what the schema cannot say.
 * Answers { ok:true, value } where value holds ONLY the fields that were sent (a cleared field is null), or
 * { ok:false, field, reason }.
 */
export function checkAddressFields(body) {
  const value = {};
  for (const [field, [min, max, clearable]] of Object.entries(TEXT)) {
    if (body[field] === undefined) continue;
    const t = clean(body[field]);
    if (t === null) return { ok: false, field, reason: 'NOT_TEXT' };
    if (t === '' && clearable) {
      value[field] = null;
      continue;
    }
    if (t.length < min) return { ok: false, field, reason: t === '' ? 'REQUIRED' : 'TOO_SHORT' };
    if (t.length > max) return { ok: false, field, reason: 'TOO_LONG' };
    value[field] = t;
  }
  if (body.contactMobile !== undefined) {
    if (body.contactMobile === '') value.contactMobile = null;
    else {
      const stored = uniquenessKeys.mobileStorage(body.contactMobile);
      if (stored === null) return { ok: false, field: 'contactMobile', reason: 'NOT_AN_INDIAN_MOBILE' };
      value.contactMobile = stored;
    }
  }
  if (body.isDefault !== undefined) {
    if (typeof body.isDefault !== 'boolean') return { ok: false, field: 'isDefault', reason: 'NOT_BOOLEAN' };
    value.isDefault = body.isDefault;
  }
  return { ok: true, value };
}

/** The same address text, on the same PIN code, saved twice is a double tap, not a second address. */
export const sameAddress = (a, b) =>
  String(a.pinCodeId) === String(b.pinCodeId) && String(a.addressLine1).toLowerCase() === String(b.addressLine1).toLowerCase();

/**
 * What to do when an address is removed. Answers { allowed:true, promote } (promote = the id to make the new default, or null),
 * or { allowed:false, reason }. `actives` are the customer's active addresses, oldest first, including the one being removed.
 */
export function planRemoval(actives, id) {
  const target = actives.find((a) => String(a._id) === String(id));
  if (!target) return { allowed: false, reason: 'NOT_FOUND' };
  if (actives.length <= 1) return { allowed: false, reason: 'LAST_ADDRESS' };
  if (!target.isDefault) return { allowed: true, promote: null };
  const next = actives.find((a) => String(a._id) !== String(id));
  return { allowed: true, promote: String(next._id) };
}
