// What the account screens decide on the phone: whether typed text is worth sending, and which words explain a refusal.
// The server decides everything that matters (who owns an address, how many are allowed, whether a place is served).
import { cleanMobile } from '../auth/rules.js';

const MOBILE = /^(\+91)?[0-9]{10}$/;
const squash = v => String(v ?? '').trim().replace(/\s+/g, ' ');

/** "Dewas · 455001": where an address is, as short as it can be. */
export const placeText = a => [a?.villageCity, a?.pinCode].filter(Boolean).join(' · ');

/** The lines of a saved address in reading order, empty ones left out. */
export function addressText(a) {
  return [
    [a.businessName, a.addressLine1].filter(Boolean).join(', '),
    a.addressLine2,
    a.landmark,
    [a.villageCity, a.taluka, a.district, a.state].filter(Boolean).join(', '),
    a.pinCode,
  ].filter(Boolean);
}

export function checkName(v) {
  const n = squash(v);
  return n.length < 2 || n.length > 120 ? 'NAME_LENGTH' : null;
}

/** { field: reasonCode } for the address form. `withPlace` is true when adding (the five place choices are then required). */
export function checkAddressForm(f, { withPlace }) {
  const e = {};
  if (withPlace) for (const k of ['stateId', 'districtId', 'talukaId', 'villageCityId', 'pinCodeId']) if (!f[k]) e[k] = 'PLACE_REQUIRED';
  const line1 = squash(f.addressLine1);
  if (line1.length < 3 || line1.length > 200) e.addressLine1 = 'LINE1_LENGTH';
  if (squash(f.addressLine2).length > 200) e.addressLine2 = 'LINE_TOO_LONG';
  if (squash(f.landmark).length > 150) e.landmark = 'LANDMARK_TOO_LONG';
  if (squash(f.businessName).length > 150) e.businessName = 'BUSINESS_TOO_LONG';
  if (squash(f.contactPerson).length > 100) e.contactPerson = 'CONTACT_TOO_LONG';
  const mobile = cleanMobile(f.contactMobile);
  if (mobile && !MOBILE.test(mobile)) e.contactMobile = 'MOBILE_NOT_VALID';
  return e;
}

/**
 * The request body. Adding sends the five place ids and only the optional texts that were filled. Editing sends the texts the server
 * lets a customer change (never the place): the optional lines can be cleared by sending them empty; a contact person and a contact
 * mobile cannot be cleared, so they are sent only when something was typed (the mobile is never shown back, only a masked copy).
 */
export function addressBody(f, { withPlace }) {
  const body = { addressLine1: squash(f.addressLine1) };
  if (withPlace) for (const k of ['stateId', 'districtId', 'talukaId', 'villageCityId', 'pinCodeId']) body[k] = f[k];
  for (const k of ['addressLine2', 'landmark', 'businessName']) {
    const v = squash(f[k]);
    if (withPlace ? v : true) body[k] = v;
  }
  const person = squash(f.contactPerson);
  if (person) body.contactPerson = person;
  const mobile = cleanMobile(f.contactMobile);
  if (mobile) body.contactMobile = mobile;
  return body;
}

/** The text key (acc_err_<key>) that explains a refused account call. */
export function accountFailure(status, code) {
  if (status === 0) return 'network';
  if (code === 'ADDRESS_NOT_SERVICEABLE') return 'notServed';
  if (code === 'ADDRESS_LIMIT') return 'limit';
  if (code === 'ADDRESS_EXISTS') return 'exists';
  if (code === 'LAST_ADDRESS') return 'last';
  if (code === 'DEFAULT_REQUIRED') return 'defaultRequired';
  if (status === 404) return 'gone';
  if (status === 403) return 'notAllowed';
  if (status === 422 || status === 400) return 'invalid';
  return 'failed';
}

const OWN_MOBILE = /^(\+91)?[0-9]{10}$/;
const OWN_GSTIN = /^[0-9A-Z]{15}$/;

/** The alternate mobile as the customer types it: ten digits, without +91. */
export const altMobileForForm = stored => String(stored ?? '').replace(/^\+91/, '');

/**
 * The optional details a customer may change (D-0215). The server cannot clear one once given, so emptying a filled field is refused
 * here in words instead of being silently ignored. Returns { field: reasonCode }.
 */
export function checkOwnDetails({ alternateMobile, gstin }, current = {}) {
  const e = {};
  const alt = String(alternateMobile ?? '').replace(/[\s-]+/g, '');
  const g = String(gstin ?? '').trim().toUpperCase();
  if (alt === '' && current.alternateMobile) e.alternateMobile = 'CANNOT_CLEAR';
  else if (alt !== '' && !OWN_MOBILE.test(alt)) e.alternateMobile = 'MOBILE_NOT_VALID';
  if (g === '' && current.gstin) e.gstin = 'CANNOT_CLEAR';
  else if (g !== '' && !OWN_GSTIN.test(g)) e.gstin = 'GSTIN_NOT_VALID';
  return e;
}

/** The PATCH /customers/me body: the name, and each optional detail only when it was filled and differs from what is stored. */
export function ownDetailsBody({ fullName, alternateMobile, gstin, note }, current = {}) {
  const body = { fullName };
  const alt = String(alternateMobile ?? '').replace(/[\s-]+/g, '');
  const g = String(gstin ?? '').trim().toUpperCase();
  if (alt !== '' && alt.replace(/^\+91/, '') !== altMobileForForm(current.alternateMobile)) body.alternateMobile = alt;
  if (g !== '' && g !== (current.gstin ?? '')) body.gstin = g;
  // Additional information may be emptied again; it is sent only when it was changed.
  if (note !== undefined && note.trim() !== (current.additionalInformation ?? '')) body.additionalInformation = note.trim();
  return body;
}
