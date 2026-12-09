// Marketing-assisted hand-off rules (PRD 7.3, D-0107). Pure functions: no database, no clock of their own.
//
// One hand-off record per draft. The staff member issues a single-use link; the customer redeems it for a short session bound to
// that one draft, checks and corrects their own details, confirms their email address, then sets a password, accepts the terms and
// submits. While a link is waiting or a session is open the draft is LOCKED against staff edits (SEC-071), so the customer never
// submits something that changed under them.
export const MINUTE = 60 * 1000;

// The contract bounds `expiresInMinutes` to 5..1440 and gives no default. The default and the session length are PROPOSALS (D-0107).
export const MIN_LINK_MINUTES = 5;
export const MAX_LINK_MINUTES = 1440;
export const DEFAULT_LINK_MINUTES = 60;
export const SESSION_MINUTES = 60;
export const EMAIL_LINK_MINUTES = 60;

export const STATES = Object.freeze({
  NOT_ISSUED: 'NOT_ISSUED',
  ACTIVE: 'ACTIVE',
  REDEEMED: 'REDEEMED',
  EXPIRED: 'EXPIRED',
  REVOKED: 'REVOKED',
  SUBMITTED: 'SUBMITTED',
});

/** Check the issue body. `{}` or no body means the default lifetime. Answers { ok:true, minutes } or { ok:false, reason }. */
export function checkIssue(body) {
  if (body === undefined || body === null) return { ok: true, minutes: DEFAULT_LINK_MINUTES };
  if (typeof body !== 'object' || Array.isArray(body)) return { ok: false, reason: 'BODY_NOT_VALID' };
  const m = body.expiresInMinutes;
  if (m === undefined) return { ok: true, minutes: DEFAULT_LINK_MINUTES };
  if (!Number.isInteger(m) || m < MIN_LINK_MINUTES || m > MAX_LINK_MINUTES) return { ok: false, reason: 'EXPIRY_NOT_VALID' };
  return { ok: true, minutes: m };
}

/**
 * The state of a draft's hand-off. `doc` is the stored record or null.
 *   a submitted hand-off is SUBMITTED for ever; a revoked one is REVOKED;
 *   a redeemed link is REDEEMED while its session lasts and EXPIRED after (the link cannot be used twice);
 *   an unredeemed link is ACTIVE until it expires.
 */
export function stateOf(doc, now) {
  if (!doc) return STATES.NOT_ISSUED;
  if (doc.submittedAt) return STATES.SUBMITTED;
  if (doc.revokedAt) return STATES.REVOKED;
  if (doc.redeemedAt) return now < doc.sessionExpiresAt ? STATES.REDEEMED : STATES.EXPIRED;
  return now < doc.expiresAt ? STATES.ACTIVE : STATES.EXPIRED;
}

/** While a link waits or a session is open, only the customer may change the draft. */
export const locksDraft = (state) => state === STATES.ACTIVE || state === STATES.REDEEMED;
/** A new link may be issued when none is in play. Never after submission. */
export const canIssue = (state) => state === STATES.NOT_ISSUED || state === STATES.EXPIRED || state === STATES.REVOKED;
export const canRevoke = (state) => locksDraft(state);

export const linkExpiry = (now, minutes) => new Date(now.getTime() + minutes * MINUTE);
export const sessionExpiry = (now) => new Date(now.getTime() + SESSION_MINUTES * MINUTE);

const PATCH_KEYS = [
  'fullName',
  'mobile',
  'alternateMobile',
  'email',
  'businessName',
  'customerTypesRequested',
  'address',
  'gstin',
  'profileImageAssetId',
  'additionalInformation',
];

/**
 * Lay the customer's change over the stored draft and answer a body in the shape the staff draft operations take
 * ({ customerData, requestedCustomerTypes, address, marketingPinCodeId }), so one set of checks serves both.
 * `current` has the AddressInput shape for `address`. A key the patch leaves out keeps its stored value. The customer cannot name a
 * PIN code of their own choosing outside the address: `marketingPinCodeId` always follows the address.
 * Answers { ok:true, body } or { ok:false, reason: 'NOTHING_TO_CHANGE' }.
 */
export function mergePatch(current, patch) {
  const keys = PATCH_KEYS.filter((k) => patch[k] !== undefined);
  if (keys.length === 0) return { ok: false, reason: 'NOTHING_TO_CHANGE' };
  const next = { ...current };
  for (const k of keys) next[k] = patch[k];
  const customerData = {
    fullName: next.fullName,
    mobile: next.mobile,
    email: next.email,
    businessName: next.businessName,
  };
  for (const k of ['alternateMobile', 'gstin', 'profileImageAssetId', 'additionalInformation'])
    if (next[k] !== undefined && next[k] !== null) customerData[k] = next[k];
  return {
    ok: true,
    body: {
      customerData,
      requestedCustomerTypes: next.customerTypesRequested,
      address: next.address,
      marketingPinCodeId: next.address?.pinCodeId,
    },
  };
}

// Attempt limits for the five customer-side routes (D-0107; PROPOSED, not owner-set). A link token is 256 random bits, so guessing
// it is not the risk; the limits stop a script from hammering the routes or a password being guessed through submit's checks.
const HOUR = 3600;
const perIp = (max) =>
  Object.freeze({ limits: Object.freeze([Object.freeze({ key: 'ip', max, windowSeconds: HOUR })]), cooldownSeconds: 0 });
export const HANDOFF_ATTEMPT_POLICY = Object.freeze({
  post_handoff_redeem: perIp(20),
  get_handoff_draft: perIp(120),
  patch_handoff_draft: perIp(60),
  post_handoff_email_verify: perIp(20),
  post_handoff_submit: perIp(10),
});
