export const loadTickets = (api, cursor) => api.get('/tickets', { auth: 'required', query: { limit: 25, cursor: cursor || undefined } });
export const loadGrievances = (api, cursor) =>
  api.get('/customers/me/grievances', { auth: 'required', query: { limit: 25, cursor: cursor || undefined } });
export const loadThread = (api, id) => api.get(`/tickets/${encodeURIComponent(id)}`, { auth: 'required' });
export const loadGrievance = (api, id) => api.get(`/customers/me/grievances/${encodeURIComponent(id)}`, { auth: 'required' });
export const createTicket = (api, body, key) => api.post('/tickets', body, { auth: 'required', idempotencyKey: key });
export const createGrievance = (api, body, key) => api.post('/customers/me/grievances', body, { auth: 'required', idempotencyKey: key });
export const sendMessage = (api, id, message, attachmentAssetIds = []) =>
  api.post(
    `/tickets/${encodeURIComponent(id)}/messages`,
    { message, ...(attachmentAssetIds.length ? { attachmentAssetIds } : {}) },
    { auth: 'required' },
  );
export const reopenTicket = (api, id, reason) =>
  api.post(`/tickets/${encodeURIComponent(id)}/reopen`, { reason }, { auth: 'required' });
export const loadOrderChoices = api => api.get('/orders', { auth: 'required', query: { limit: 100 } });
