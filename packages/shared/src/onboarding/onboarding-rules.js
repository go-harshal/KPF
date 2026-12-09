// Customer onboarding review rules (PRD 7.3, 7.4, 6.6; D-0104). Pure: no database, no clock, no request objects.
//
// The review has three decisions:
//   APPROVE            General Manager or Super Admin: PENDING_APPROVAL -> ACTIVE, with the approved customer types;
//   REJECT             General Manager or Super Admin: PENDING_APPROVAL -> REJECTED, with a mandatory reason;
//   OVERRIDE_APPROVE   Super Admin only (PRD 6.2, 6.6): REJECTED -> ACTIVE.
// Who may do what is decided by the authorisation engine before any of this runs; the rules here only say which state change
// is allowed and what the decision must contain.
//
// PROPOSALS, not owner-approved (D-0104):
//  - the approved types must be a subset of the types the customer asked for (an approver cannot grant a price matrix the
//    customer never asked for; widening an account's types later is the Super Admin's account-types function, PRD 7.5);
//  - an override approves exactly the requested types (the override request carries no type list);
//  - the reason of a rejection or override is 5 to 1000 characters after trimming, the limits the contract already gives.

export const CUSTOMER_TYPES = Object.freeze(['TRADER', 'RESTAURANT', 'SHOP_OWNER', 'CUSTOMER']);
export const REVIEW_ACTIONS = Object.freeze(['APPROVE', 'REJECT', 'OVERRIDE_APPROVE']);
export const REASON_MIN = 5;
export const REASON_MAX = 1000;
export const REMARKS_MAX = 500;
export const HISTORY_MAX = 20;

// The decision names stored in the approval history and shown in ApprovalHistoryResource.
export const DECISION_OF = Object.freeze({ APPROVE: 'APPROVED', REJECT: 'REJECTED', OVERRIDE_APPROVE: 'OVERRIDE_APPROVED' });
// The state each action needs and the state it leaves behind.
const TRANSITIONS = Object.freeze({
  APPROVE: { from: 'PENDING_APPROVAL', to: 'ACTIVE' },
  REJECT: { from: 'PENDING_APPROVAL', to: 'REJECTED' },
  OVERRIDE_APPROVE: { from: 'REJECTED', to: 'ACTIVE' },
});

const refuse = (status, code, detail) => ({ ok: false, status, code, detail });

// Trimmed text, or null when it is not text. Only trims the ends; the inside is kept as typed.
export function cleanText(value) {
  return typeof value === 'string' ? value.trim() : null;
}

// Does `types` look like a list of distinct known customer types? (Order is kept.)
export function validTypeList(types) {
  return (
    Array.isArray(types) &&
    types.length >= 1 &&
    types.length <= CUSTOMER_TYPES.length &&
    types.every((t) => CUSTOMER_TYPES.includes(t)) &&
    new Set(types).size === types.length
  );
}

/**
 * Decide whether `action` may be applied to a customer in `status` and what the new state is.
 *   input: { action, status, requestedTypes, approvedTypes?, reason?, remarks? }
 *   output: { ok: true, from, to, decision, approvedTypes, reason, remarks }  or  { ok: false, status, code, detail }
 * `status` and `code` on a refusal are the HTTP status and problem code the caller should answer with.
 */
export function planReview({ action, status, requestedTypes, approvedTypes, reason, remarks }) {
  const t = TRANSITIONS[action];
  if (!t) throw new TypeError(`unknown review action ${String(action)}`);
  if (status !== t.from) {
    return refuse(409, 'ONBOARDING_STATE_INVALID', `This decision needs a registration in state ${t.from}; this one is ${String(status)}.`);
  }
  if (!validTypeList(requestedTypes)) {
    // A stored registration without a usable type list is a data fault, not something an approver can fix by retrying.
    return refuse(409, 'ONBOARDING_DATA_INVALID', 'The registration does not carry a valid list of requested customer types.');
  }

  let reasonText = null;
  if (action !== 'APPROVE') {
    reasonText = cleanText(reason);
    if (reasonText === null || reasonText.length < REASON_MIN || reasonText.length > REASON_MAX) {
      return refuse(422, 'REASON_REQUIRED', `A reason of ${REASON_MIN} to ${REASON_MAX} characters is required.`);
    }
  }

  let remarksText = null;
  if (action === 'APPROVE' && remarks !== undefined && remarks !== null) {
    remarksText = cleanText(remarks);
    if (remarksText === null || remarksText.length > REMARKS_MAX) {
      return refuse(422, 'REMARKS_NOT_VALID', `Remarks can be at most ${REMARKS_MAX} characters.`);
    }
    if (remarksText === '') remarksText = null;
  }

  let granted = [];
  if (action === 'APPROVE') {
    if (!validTypeList(approvedTypes)) return refuse(422, 'TYPES_NOT_VALID', 'Approve at least one customer type, each only once.');
    const stray = approvedTypes.filter((x) => !requestedTypes.includes(x));
    if (stray.length > 0) return refuse(422, 'TYPE_NOT_REQUESTED', 'Only customer types the customer asked for can be approved.');
    granted = [...approvedTypes];
  } else if (action === 'OVERRIDE_APPROVE') {
    granted = [...requestedTypes];
  }

  return {
    ok: true,
    from: t.from,
    to: t.to,
    decision: DECISION_OF[action],
    approvedTypes: granted,
    reason: reasonText,
    remarks: remarksText,
  };
}

// "+919876543210" -> "+91XXXXXX3210": the country code and the last four digits are all a reviewer or a customer needs to
// recognise a number. Anything that is not a stored Indian mobile number gives null (never echoes unknown text).
export function maskMobile(stored) {
  if (typeof stored !== 'string') return null;
  const m = /^\+91([0-9]{6})([0-9]{4})$/.exec(stored);
  return m ? `+91XXXXXX${m[2]}` : null;
}
