// Assisted sign-up (PRD 7.3): the form staff fill with the customer present -> the request body. The API checks everything again and
// decides who may do it. A password and consent are never part of this: the customer gives both on their own link.
export const PLACE_LEVELS = Object.freeze([
  { key: 'stateId', path: '/geo/states', parent: null },
  { key: 'districtId', path: '/geo/districts', parent: 'stateId' },
  { key: 'talukaId', path: '/geo/talukas', parent: 'districtId' },
  { key: 'villageCityId', path: '/geo/villages', parent: 'talukaId' },
  { key: 'pinCodeId', path: '/geo/pincodes', parent: 'villageCityId' },
]);

const trim = (v) => String(v ?? '').trim();
/** Spaces and dashes are how people write numbers; the API wants the digits. */
export const mobileDigits = (v) => trim(v).replace(/[\s-]/g, '');
const MOBILE = /^(\+91)?[0-9]{10}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GSTIN = /^[0-9A-Z]{15}$/;

export const emptyDraft = () => ({
  fullName: '',
  businessName: '',
  mobile: '',
  alternateMobile: '',
  email: '',
  gstin: '',
  types: [],
  stateId: '',
  districtId: '',
  talukaId: '',
  villageCityId: '',
  pinCodeId: '',
  addressLine1: '',
  addressLine2: '',
  landmark: '',
});

/**
 * A saved draft back into the boxes. The API gives the mobile numbers masked and the place by name, so those (and the GSTIN) are
 * typed and picked again before saving.
 */
export function draftToForm(resource) {
  const c = resource.customer ?? {};
  const a = c.addresses?.[0] ?? {};
  return {
    ...emptyDraft(),
    fullName: c.fullName ?? '',
    businessName: c.businessName ?? '',
    email: c.email ?? '',
    types: [...(c.requestedCustomerTypes ?? [])],
    addressLine1: a.addressLine1 ?? '',
    addressLine2: a.addressLine2 ?? '',
    landmark: a.landmark ?? '',
  };
}

/** { ok, body } or { ok: false, problems: [fieldName] }. */
export function checkDraftForm(form) {
  const problems = [];
  const text = (name, min, max) => {
    const v = trim(form[name]);
    if (v.length < min || v.length > max) problems.push(name);
    return v;
  };
  const fullName = text('fullName', 2, 120);
  const businessName = text('businessName', 2, 150);
  const addressLine1 = text('addressLine1', 3, 200);
  const mobile = mobileDigits(form.mobile);
  if (!MOBILE.test(mobile)) problems.push('mobile');
  const alternateMobile = mobileDigits(form.alternateMobile);
  if (alternateMobile !== '' && !MOBILE.test(alternateMobile)) problems.push('alternateMobile');
  const email = trim(form.email);
  if (!EMAIL.test(email) || email.length > 254) problems.push('email');
  const gstin = trim(form.gstin).toUpperCase();
  if (gstin !== '' && !GSTIN.test(gstin)) problems.push('gstin');
  if (form.types.length === 0) problems.push('types');
  if (PLACE_LEVELS.some((l) => !form[l.key])) problems.push('place');
  if (problems.length > 0) return { ok: false, problems };
  const optional = (entries) => Object.fromEntries(Object.entries(entries).filter(([, v]) => v !== ''));
  return {
    ok: true,
    body: {
      customerData: { fullName, businessName, mobile, email, ...optional({ alternateMobile, gstin }) },
      requestedCustomerTypes: [...form.types],
      address: {
        ...Object.fromEntries(PLACE_LEVELS.map((l) => [l.key, form[l.key]])),
        addressLine1,
        ...optional({ addressLine2: trim(form.addressLine2), landmark: trim(form.landmark) }),
      },
      marketingPinCodeId: form.pinCodeId,
    },
  };
}

/** Choosing a place clears every place below it. */
export function choosePlace(form, key, value) {
  const at = PLACE_LEVELS.findIndex((l) => l.key === key);
  const next = { ...form, [key]: value };
  for (const l of PLACE_LEVELS.slice(at + 1)) next[l.key] = '';
  return next;
}

/** A link may be made when none is waiting or open, and the customer has not submitted. */
export const canIssueLink = (state) => ['NOT_ISSUED', 'EXPIRED', 'REVOKED'].includes(state);
export const canRevokeLink = (state) => ['ACTIVE', 'REDEEMED'].includes(state);
