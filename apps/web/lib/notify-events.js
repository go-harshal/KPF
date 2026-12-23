// The notification events, who each goes to and which details a message may carry. This mirrors apps/api/src/notifications/events.js
// (the server is the authority and refuses anything else); tools/tests/notify-events-parity.test.mjs fails if the two drift apart.
export const NOTIFY_CHANNELS = ['IN_APP', 'PUSH', 'EMAIL'];
export const NOTIFY_LANGUAGES = ['en', 'hi'];

export const NOTIFY_EVENTS = [
  { key: 'ACCOUNT_REGISTERED', audience: 'CUSTOMER', placeholders: ['customerName'] },
  { key: 'ACCOUNT_APPROVED', audience: 'CUSTOMER', placeholders: ['customerName'] },
  { key: 'ACCOUNT_REJECTED', audience: 'CUSTOMER', placeholders: ['customerName'] },
  { key: 'ACCOUNT_DEACTIVATED', audience: 'CUSTOMER', placeholders: ['customerName'] },
  { key: 'ORDER_PLACED', audience: 'CUSTOMER', placeholders: ['customerName', 'orderNumber'] },
  { key: 'ORDER_APPROVED', audience: 'CUSTOMER', placeholders: ['customerName', 'orderNumber', 'amount'] },
  { key: 'ORDER_REJECTED', audience: 'CUSTOMER', placeholders: ['customerName', 'orderNumber'] },
  { key: 'ORDER_CANCELLED', audience: 'CUSTOMER', placeholders: ['customerName', 'orderNumber'] },
  { key: 'ORDER_STATUS_CHANGED', audience: 'CUSTOMER', placeholders: ['customerName', 'orderNumber', 'status'] },
  { key: 'PAYMENT_CONFIRMED', audience: 'CUSTOMER', placeholders: ['customerName', 'orderNumber', 'amount'] },
  { key: 'PAYMENT_REFUNDED', audience: 'CUSTOMER', placeholders: ['customerName', 'orderNumber', 'amount'] },
  { key: 'CASH_REQUEST_DECIDED', audience: 'CUSTOMER', placeholders: ['customerName', 'orderNumber', 'status'] },
  { key: 'COUPON_ASSIGNED', audience: 'CUSTOMER', placeholders: ['customerName', 'couponCode', 'expiryDate'] },
  { key: 'COUPON_EXPIRING', audience: 'CUSTOMER', placeholders: ['customerName', 'couponCode', 'expiryDate'] },
  { key: 'COUPON_REVOKED', audience: 'CUSTOMER', placeholders: ['customerName', 'couponCode'] },
  { key: 'TICKET_UPDATED', audience: 'CUSTOMER', placeholders: ['customerName', 'ticketNumber', 'status'] },
  { key: 'GRIEVANCE_UPDATED', audience: 'CUSTOMER', placeholders: ['customerName', 'referenceNumber', 'status'] },
  { key: 'ORDER_AWAITING_REVIEW', audience: 'STAFF', placeholders: ['customerName', 'orderNumber'] },
  { key: 'CASH_REQUEST_PENDING', audience: 'STAFF', placeholders: ['customerName', 'orderNumber', 'amount'] },
  { key: 'TICKET_ESCALATED', audience: 'STAFF', placeholders: ['ticketNumber'] },
  { key: 'GRIEVANCE_ESCALATED', audience: 'STAFF', placeholders: ['referenceNumber'] },
  { key: 'LOW_STOCK_ALERT', audience: 'STAFF', placeholders: ['productName', 'quantity'] },
  { key: 'STAFF_EMAIL_CORRECTED', audience: 'STAFF', placeholders: ['staffName'] },
];
