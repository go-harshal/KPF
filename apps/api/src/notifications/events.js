// Placeholders are written {{name}}, as in the design (A22).
// The notification events of Release 1 (D-0184; PRD 17.5). Each event has a fixed audience and a fixed list of placeholders a
// template may use. The Super Admin chooses channels and wording; the events, who they go to and which details may appear in them
// are decided here, so a template cannot pull any other detail out of a customer's record.

export const CHANNELS = Object.freeze(['IN_APP', 'PUSH', 'EMAIL']);
export const LANGUAGES = Object.freeze(['en', 'hi']);
export const STAFF = Object.freeze(['SUPER_ADMIN', 'GENERAL_MANAGER']);

const ev = (key, audience, placeholders) => Object.freeze({ key, audience, placeholders: Object.freeze(placeholders) });

export const EVENTS = Object.freeze([
  // Customers (PRD 17.5: registration, approval, rejection, deactivation; order, payment and cash status; coupons; tickets)
  ev('ACCOUNT_REGISTERED', 'CUSTOMER', ['customerName']),
  ev('ACCOUNT_APPROVED', 'CUSTOMER', ['customerName']),
  ev('ACCOUNT_REJECTED', 'CUSTOMER', ['customerName']),
  ev('ACCOUNT_DEACTIVATED', 'CUSTOMER', ['customerName']),
  ev('ORDER_PLACED', 'CUSTOMER', ['customerName', 'orderNumber']),
  ev('ORDER_APPROVED', 'CUSTOMER', ['customerName', 'orderNumber', 'amount']),
  ev('ORDER_REJECTED', 'CUSTOMER', ['customerName', 'orderNumber']),
  ev('ORDER_CANCELLED', 'CUSTOMER', ['customerName', 'orderNumber']),
  ev('ORDER_STATUS_CHANGED', 'CUSTOMER', ['customerName', 'orderNumber', 'status']),
  ev('PAYMENT_CONFIRMED', 'CUSTOMER', ['customerName', 'orderNumber', 'amount']),
  ev('PAYMENT_REFUNDED', 'CUSTOMER', ['customerName', 'orderNumber', 'amount']),
  ev('CASH_REQUEST_DECIDED', 'CUSTOMER', ['customerName', 'orderNumber', 'status']),
  ev('COUPON_ASSIGNED', 'CUSTOMER', ['customerName', 'couponCode', 'expiryDate']),
  ev('COUPON_EXPIRING', 'CUSTOMER', ['customerName', 'couponCode', 'expiryDate']),
  ev('COUPON_REVOKED', 'CUSTOMER', ['customerName', 'couponCode']),
  ev('TICKET_UPDATED', 'CUSTOMER', ['customerName', 'ticketNumber', 'status']),
  ev('GRIEVANCE_UPDATED', 'CUSTOMER', ['customerName', 'referenceNumber', 'status']),
  // Staff (PRD 17.5: management alerts; 11.4: low stock goes to General Manager and Super Admin; 12: cash approvals)
  ev('ORDER_AWAITING_REVIEW', 'STAFF', ['customerName', 'orderNumber']),
  ev('CASH_REQUEST_PENDING', 'STAFF', ['customerName', 'orderNumber', 'amount']),
  ev('TICKET_ESCALATED', 'STAFF', ['ticketNumber']),
  ev('GRIEVANCE_ESCALATED', 'STAFF', ['referenceNumber']),
  ev('LOW_STOCK_ALERT', 'STAFF', ['productName', 'quantity']),
  // Only the person who sent the invitation gets this one (D-0219), not every Super Admin and General Manager.
  ev('STAFF_EMAIL_CORRECTED', 'STAFF', ['staffName']),
]);

const BY_KEY = new Map(EVENTS.map((e) => [e.key, e]));
export const eventOf = (key) => BY_KEY.get(key) ?? null;

/** The placeholder names used in a text, in order of first use, e.g. "Hi {{customerName}}" gives ['customerName']. */
export function placeholdersIn(text) {
  const found = [];
  for (const m of String(text).matchAll(/\{\{([^{}]*)\}\}/g)) if (!found.includes(m[1])) found.push(m[1]);
  return found;
}

/** Problems with a template text for an event: unknown placeholders and stray braces. Empty means it can be used. */
export function templateProblems(eventKey, { subject, body }) {
  const e = eventOf(eventKey);
  if (!e) return ['EVENT_UNKNOWN'];
  const problems = [];
  for (const text of [subject, body]) {
    if (text === undefined) continue;
    for (const name of placeholdersIn(text)) if (!e.placeholders.includes(name)) problems.push(`PLACEHOLDER_NOT_ALLOWED:${name}`);
    const stripped = String(text).replace(/\{\{[^{}]*\}\}/g, '');
    if (/[{}]/.test(stripped)) problems.push('BRACES_NOT_BALANCED');
  }
  return [...new Set(problems)];
}
