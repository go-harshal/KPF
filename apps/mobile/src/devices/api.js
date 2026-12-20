export const loadSessions = (api, cursor) => api.get('/me/sessions', { auth: 'required', query: { limit: 50, cursor: cursor || undefined } });
export const revokeSession = (api, id) => api.del(`/me/sessions/${encodeURIComponent(id)}`, { auth: 'required' });
export const logoutAll = api => api.post('/auth/logout-all', undefined, { auth: 'required' });
