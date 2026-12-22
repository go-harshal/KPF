// What the staff form for a customer's account details may send (D-0269). The API checks the same things and decides.
import { PLACE_LEVELS, mobileDigits } from './draft-rules.js';

export const CORRECTABLE_STATUSES = Object.freeze(['PENDING_APPROVAL', 'ACTIVE', 'REJECTED', 'SUSPENDED']);
const PLACE_KEYS = PLACE_LEVELS.map((l) => l.key);
const ADDRESS_KEYS = [...PLACE_KEYS, 'addressLine1', 'addressLine2', 'landmark'];

/** Returns `{ body }` to send, or `{ problem }`, the message key to show. */
export function checkCorrection(form, { version, withAddress }) {
  const value = (k) => String(form[k] ?? '').trim();
  const reason = value('reason');
  if (reason.length < 5 || reason.length > 500) return { problem: 'cad_reason' };
  const body = { expectedVersion: version, reason };
  const mobile = mobileDigits(form.mobile);
  if (mobile !== '') {
    if (!/^(\+91)?[0-9]{10}$/.test(mobile)) return { problem: 'cad_mobile' };
    body.mobile = mobile;
  }
  const businessName = value('businessName');
  if (businessName !== '') {
    if (businessName.length < 2) return { problem: 'cad_business' };
    body.businessName = businessName;
  }
  if (withAddress && ADDRESS_KEYS.some((k) => value(k) !== '')) {
    if (PLACE_KEYS.some((k) => value(k) === '') || value('addressLine1').length < 3) return { problem: 'cad_address' };
    body.address = Object.fromEntries(ADDRESS_KEYS.filter((k) => value(k) !== '').map((k) => [k, value(k)]));
  }
  if (!body.mobile && !body.businessName && !body.address) return { problem: 'cad_nothing' };
  return { body };
}
