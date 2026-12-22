// What the sign-up forms check before anything is sent. The API checks everything again and decides; these checks only save a round
// trip and use the same limits as the contract (CustomerRegistrationRequest, AddressInput, LoginRequest).
export const CUSTOMER_TYPES = Object.freeze([
  'TRADER',
  'RESTAURANT',
  'SHOP_OWNER',
  'CUSTOMER',
]);
const MOBILE = /^(\+91)?[0-9]{10}$/;
const GSTIN = /^[0-9A-Z]{15}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const cleanMobile = v => String(v ?? '').replace(/[\s-]+/g, '');

/** Step 1 of sign-up. Returns an object { field: reasonCode } (empty when fine). */
export function checkProfile(f) {
  const e = {};
  const name = (f.fullName ?? '').trim();
  if (name.length < 2 || name.length > 120) e.fullName = 'NAME_LENGTH';
  const business = (f.businessName ?? '').trim();
  if (business.length < 2 || business.length > 150)
    e.businessName = 'BUSINESS_LENGTH';
  const email = (f.email ?? '').trim();
  if (!EMAIL.test(email) || email.length > 254) e.email = 'EMAIL_NOT_VALID';
  if (!MOBILE.test(cleanMobile(f.mobile))) e.mobile = 'MOBILE_NOT_VALID';
  if (!CUSTOMER_TYPES.includes(f.customerType))
    e.customerType = 'TYPE_REQUIRED';
  const alt = cleanMobile(f.alternateMobile);
  if (alt && !MOBILE.test(alt)) e.alternateMobile = 'MOBILE_NOT_VALID';
  const gstin = (f.gstin ?? '').trim().toUpperCase();
  if (gstin && !GSTIN.test(gstin)) e.gstin = 'GSTIN_NOT_VALID';
  const password = f.password ?? '';
  if (password.length < 12 || password.length > 256)
    e.password = 'PASSWORD_LENGTH';
  else if (password !== f.passwordAgain) e.passwordAgain = 'PASSWORD_MISMATCH';
  return e;
}

/** Step 2 of sign-up: the five places and the address lines. */
export function checkAddress(a) {
  const e = {};
  for (const k of [
    'stateId',
    'districtId',
    'talukaId',
    'villageCityId',
    'pinCodeId',
  ])
    if (!a[k]) e[k] = 'PLACE_REQUIRED';
  const line1 = (a.addressLine1 ?? '').trim();
  if (line1.length < 3 || line1.length > 200) e.addressLine1 = 'LINE1_LENGTH';
  if ((a.addressLine2 ?? '').trim().length > 200)
    e.addressLine2 = 'LINE_TOO_LONG';
  if ((a.landmark ?? '').trim().length > 150) e.landmark = 'LANDMARK_TOO_LONG';
  return e;
}

/** The request body for POST /auth/customer/register. `consent` carries the versions the person actually saw. */
export function registrationBody({ profile, address, consent }) {
  const p = profile;
  const body = {
    fullName: p.fullName.trim(),
    businessName: p.businessName.trim(),
    email: p.email.trim(),
    mobile: cleanMobile(p.mobile),
    password: p.password,
    customerTypesRequested: [p.customerType],
    address: {
      stateId: address.stateId,
      districtId: address.districtId,
      talukaId: address.talukaId,
      villageCityId: address.villageCityId,
      pinCodeId: address.pinCodeId,
      addressLine1: address.addressLine1.trim(),
      ...((address.addressLine2 ?? '').trim()
        ? { addressLine2: address.addressLine2.trim() }
        : {}),
      ...((address.landmark ?? '').trim()
        ? { landmark: address.landmark.trim() }
        : {}),
    },
    consent: {
      accepted: true,
      termsVersion: consent.termsVersion,
      privacyNoticeVersion: consent.privacyNoticeVersion,
      language: consent.language,
      marketingConsent: consent.marketingConsent === true,
    },
  };
  const alt = cleanMobile(p.alternateMobile);
  if (alt) body.alternateMobile = alt;
  const gstin = (p.gstin ?? '').trim().toUpperCase();
  if (gstin) body.gstin = gstin;
  return body;
}

/** The sign-in form: an identifier (email or Indian mobile) and a password. */
export function checkLogin({ identifier, password }) {
  const e = {};
  const id = (identifier ?? '').trim();
  if (id.length < 6 || id.length > 254) e.identifier = 'IDENTIFIER_REQUIRED';
  if (!password) e.password = 'PASSWORD_REQUIRED';
  return e;
}

/** A pasted link or a bare token → the token (32 to 512 characters), or null. Only the `token` parameter or the whole text is used. */
export function tokenFromPaste(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const m = /[?&#]token=([^&#\s]+)/.exec(raw);
  let candidate = raw;
  if (m) {
    try {
      candidate = decodeURIComponent(m[1]);
    } catch {
      return null;
    }
  }
  return /^[A-Za-z0-9_\-.~+/=]{32,512}$/.test(candidate) ? candidate : null;
}

/** "a***@example.in": the address is not shown in full on a shared device. */
export function maskEmail(email) {
  const v = String(email ?? '').trim();
  const at = v.indexOf('@');
  if (at < 1) return '';
  return `${v[0]}***${v.slice(at)}`;
}

/**
 * What a mobile-number box shows as the person types: digits only, a pasted "+91" or "91" in front removed, at most 10 digits, and a
 * space after the fifth digit for reading. The space is for display only; cleanMobile() takes it out before anything is sent.
 */
export function formatMobileInput(text) {
  let d = String(text ?? '').replace(/\D+/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  d = d.slice(0, 10);
  return d.length > 5 ? `${d.slice(0, 5)} ${d.slice(5)}` : d;
}

/** The sign-in identifier as the server wants it: a mobile number becomes its 10 digits, an email is trimmed. */
export function normalizeIdentifier(text) {
  const v = String(text ?? '').trim();
  if (/^\+?[\d\s-]+$/.test(v)) {
    const d = v.replace(/\D+/g, '');
    return d.length === 12 && d.startsWith('91') ? d.slice(2) : d;
  }
  return v;
}

/** The password rule for a new password (the server decides about easy-to-guess ones). */
export function checkNewPassword(password) {
  const p = password ?? '';
  return p.length < 12 || p.length > 256 ? 'PASSWORD_LENGTH' : null;
}
