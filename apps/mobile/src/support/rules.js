import { cartFailure } from '../cart/rules.js';

/** The kinds of help a customer can ask for. The English text is what staff see in the `category` field. */
export const CATEGORIES = [
  { value: 'Order issue', key: 'order' },
  { value: 'Product question', key: 'product' },
  { value: 'Account help', key: 'account' },
  { value: 'Other', key: 'other' },
];

export const TITLE_MIN = 5;
export const TITLE_MAX = 160;
export const TEXT_MIN = 10;
export const TEXT_MAX = 5000;

/** Reason codes for the subject and description, checked here before sending (the server checks again). */
export function checkRequest({ title, description }) {
  const errors = {};
  const ti = (title ?? '').trim();
  const de = (description ?? '').trim();
  if (ti.length < TITLE_MIN) errors.title = 'SUBJECT_TOO_SHORT';
  else if (ti.length > TITLE_MAX) errors.title = 'SUBJECT_TOO_LONG';
  if (de.length < TEXT_MIN) errors.description = 'DETAILS_TOO_SHORT';
  else if (de.length > TEXT_MAX) errors.description = 'DETAILS_TOO_LONG';
  return errors;
}

/** The body for a new ticket or grievance. Priority is not asked of a customer: every request goes in as NORMAL. */
export function requestBody({ title, description, category, orderId, attachmentAssetIds }) {
  return {
    title: title.trim(),
    description: description.trim(),
    category,
    priority: 'NORMAL',
    ...(orderId ? { orderId } : {}),
    ...(attachmentAssetIds?.length ? { attachmentAssetIds } : {}),
  };
}

/** The full text key for a refused support call: a `sup_err_` key for the cases below, otherwise the shared `cart_err_` key. */
export function supportFailure(status, code, errors = []) {
  if (status === 409) {
    if (code === 'TOO_MANY_OPEN_TICKETS' || code === 'TOO_MANY_OPEN_GRIEVANCES') return 'sup_err_tooMany';
    if (code === 'TICKET_RESOLVED') return 'sup_err_resolved';
    if (code === 'TICKET_THREAD_FULL') return 'sup_err_full';
    if (code === 'REOPEN_NOT_AVAILABLE') return 'sup_err_reopen';
    if (code === 'TICKET_NOT_RESOLVED') return 'sup_err_openAgain';
  }
  if ((status === 422 || status === 400) && errors.some(e => e && e.path === 'orderId')) return 'sup_err_order';
  if ((status === 422 || status === 400) && errors.some(e => e && e.message === 'ATTACHMENTS_NOT_SUPPORTED_YET')) return 'cart_err_failed';
  return `cart_err_${cartFailure(status, code, errors)}`;
}

const TICKET_STATUSES = ['NEW', 'ASSIGNED', 'ESCALATED', 'RESOLVED', 'REOPENED'];
/** Ticket statuses are a policy list that may change, so an unknown one is shown as sent (see the contract note on TicketResource). */
export const ticketStatusKey = status => (TICKET_STATUSES.includes(status) ? `sup_ts_${status}` : null);
export const grievanceStatusKey = status => `sup_gs_${status}`;
export const isOpenTicket = status => status !== 'RESOLVED';
