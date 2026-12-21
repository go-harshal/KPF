export const loadAddresses = api => api.get('/customers/me/addresses', { auth: 'required' });
export const addAddress = (api, body) => api.post('/customers/me/addresses', body, { auth: 'required' });
export const editAddress = (api, id, body) => api.patch(`/customers/me/addresses/${encodeURIComponent(id)}`, body, { auth: 'required' });
export const removeAddress = (api, id) => api.del(`/customers/me/addresses/${encodeURIComponent(id)}`, { auth: 'required' });
export const saveName = (api, fullName) => api.patch('/customers/me', { fullName }, { auth: 'required' });
export const saveDetails = (api, body) => api.patch('/customers/me', body, { auth: 'required' });
