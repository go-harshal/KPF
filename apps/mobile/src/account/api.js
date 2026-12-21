import { basketChanged } from '../header/events.js';

// A saved address that changed is told to the header, which shows the address in use.
const told = async promise => {
  const res = await promise;
  if (res.ok) basketChanged();
  return res;
};

export const loadAddresses = api => api.get('/customers/me/addresses', { auth: 'required' });
export const addAddress = (api, body) => told(api.post('/customers/me/addresses', body, { auth: 'required' }));
export const editAddress = (api, id, body) => told(api.patch(`/customers/me/addresses/${encodeURIComponent(id)}`, body, { auth: 'required' }));
export const removeAddress = (api, id) => told(api.del(`/customers/me/addresses/${encodeURIComponent(id)}`, { auth: 'required' }));
export const saveName = (api, fullName) => api.patch('/customers/me', { fullName }, { auth: 'required' });
export const saveDetails = (api, body) => api.patch('/customers/me', body, { auth: 'required' });
