// The customer's own data-protection requests (PRD 19). Open to every signed-in customer, whatever the approval state.
export const loadPrivacyRequests = api => api.get('/customers/me/privacy-requests', { auth: 'required', query: { limit: 25 } });
export const fileRequest = (api, body, idempotencyKey) => api.post('/customers/me/privacy-requests', body, { auth: 'required', idempotencyKey });

/** The kinds offered in the app, in the order shown. */
export const REQUEST_KINDS = Object.freeze(['ERASURE', 'ACCESS', 'CORRECTION']);
