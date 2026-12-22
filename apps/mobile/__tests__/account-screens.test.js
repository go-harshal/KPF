import { act } from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { byTestId, jsonResponse, memoryStore, press, pressLabel, renderApp, textOf, type } from '../test-utils/harness.js';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

beforeEach(async () => {
  await AsyncStorage.clear();
});

const user = { id: 'u1', fullName: 'Asha Sharma', email: 'asha@example.in', status: 'ACTIVE', createdAt: 'x' };
const session = { data: { user, accessToken: 'ACC', refreshToken: 'REF-1', expiresInSeconds: 600 } };
const list = items => ({ items, nextCursor: null, requestId: 'r' });
const node = (id, name) => ({ id, level: 'X', code: `C-${id}`, name: { en: name, hi: name }, status: 'ACTIVE' });
const addr = (id, over = {}) => ({ id, businessName: 'Asha Foods', addressLine1: `Shop ${id}`, villageCity: 'Dewas', taluka: 'Dewas Taluka', district: 'Dewas', state: 'Madhya Pradesh', pinCode: '455001', isDefault: false, isActive: true, ...over });
const calls = (server, key) => server.calls.filter(c => c.key === key);

/** A stand-in server that keeps the customer's name and addresses. */
function world({ addresses = [addr('a1', { isDefault: true }), addr('a2')], types = ['TRADER', 'RESTAURANT'] } = {}) {
  const st = { name: 'Asha Sharma', addresses, refuse: null, nextId: 3 };
  const me = () => ({ data: { ...user, fullName: st.name, businessName: 'Asha Foods', mobileMasked: '+91 ••••• ••210', requestedCustomerTypes: types, approvedCustomerTypes: types, addresses: st.addresses } });
  const routes = {
    'POST /auth/refresh': session,
    'GET /customers/me': () => me(),
    'GET /catalogue/categories': list([]),
    'GET /catalogue/products': list([]),
    'GET /customers/me/addresses': () => ({ items: [...st.addresses].sort((a, b) => Number(b.isDefault) - Number(a.isDefault)), nextCursor: null, requestId: 'r' }),
    'PATCH /customers/me': ({ body }) => {
      if (st.refuse) return jsonResponse(403, { code: 'FORBIDDEN' });
      st.name = body.fullName;
      return me();
    },
    'POST /customers/me/addresses': ({ body }) => {
      if (st.refuse) return jsonResponse(st.refuse.status, { code: st.refuse.code });
      const a = addr(`a${st.nextId++}`, { addressLine1: body.addressLine1, pinCode: '455001' });
      st.addresses.push(a);
      return jsonResponse(201, { data: a });
    },
    'GET /geo/states': list([node('s1', 'Madhya Pradesh')]),
    'GET /geo/districts': list([node('d1', 'Dewas')]),
    'GET /geo/talukas': list([node('t1', 'Dewas Taluka')]),
    'GET /geo/villages': list([node('v1', 'Dewas City')]),
    'GET /geo/pincodes': list([node('p1', '455001')]),
    'GET /cms/privacy': { data: { key: 'privacy', version: 2, status: 'PUBLISHED', content: { en: 'The privacy text.', hi: 'गोपनीयता' } } },
  };
  for (const id of ['a1', 'a2', 'a3']) {
    routes[`PATCH /customers/me/addresses/${id}`] = ({ body }) => {
      if (st.refuse) return jsonResponse(st.refuse.status, { code: st.refuse.code });
      const a = st.addresses.find(x => x.id === id);
      if (!a) return jsonResponse(404, { code: 'NOT_FOUND' });
      if (body.isDefault) st.addresses.forEach(x => { x.isDefault = x.id === id; });
      Object.assign(a, Object.fromEntries(Object.entries(body).filter(([k]) => k !== 'isDefault')));
      return { data: a };
    };
    routes[`DELETE /customers/me/addresses/${id}`] = () => {
      if (st.refuse) return jsonResponse(st.refuse.status, { code: st.refuse.code });
      if (st.addresses.length <= 1) return jsonResponse(409, { code: 'LAST_ADDRESS' });
      st.addresses = st.addresses.filter(x => x.id !== id);
      if (!st.addresses.some(x => x.isDefault)) st.addresses[0].isDefault = true;
      return jsonResponse(204, null);
    };
  }
  return { st, routes };
}
const open = async routes => renderApp({ store: memoryStore('REF-0'), routes });
const pick = async (renderer, id, label) => {
  await press(renderer, id);
  await pressLabel(renderer, `Choose ${label}`);
};

test('the account page shows who the customer is, the default address place, the types, and reaches the documents', async () => {
  const { routes } = world();
  const { renderer } = await open(routes);
  await press(renderer, 'catalogue-account');
  const text = textOf(renderer);
  expect(text).toContain('Asha Sharma');
  expect(text).toContain('asha@example.in');
  expect(text).toContain('Dewas · 455001');
  expect(text).toContain('Trader · Restaurant');
  expect(text).toContain('Only the farm can change the types your account may order as.');
  await press(renderer, 'account-privacy');
  expect(textOf(renderer)).toContain('The privacy text.');
});

test('contact and complaints opens from the account page and says so when nothing is published', async () => {
  const { routes } = world();
  const { renderer } = await open(routes);
  await press(renderer, 'catalogue-account');
  await press(renderer, 'account-contact');
  const text = textOf(renderer);
  expect(text).toContain('Contact and complaints');
  expect(text).toContain('The contact details have not been published yet.');
  expect(text).not.toContain('the account cannot be created');
});

test('the language chosen on the account page changes the page at once', async () => {
  const { routes } = world();
  const { renderer } = await open(routes);
  await press(renderer, 'catalogue-account');
  await act(() => renderer.root.findAll(n => n.props.accessibilityLabel === 'Switch language to हिन्दी' && typeof n.props.onPress === 'function').pop().props.onPress());
  expect(textOf(renderer)).toContain('व्यक्तिगत विवरण');
  expect(textOf(renderer)).toContain('पते');
});

test('signing out from the account page ends the session', async () => {
  const { routes } = world();
  const { renderer, store } = await open(routes);
  await press(renderer, 'catalogue-account');
  await press(renderer, 'account-signout');
  expect(store.peek()).toBeNull();
});

test('personal details: the name can be changed; mobile, e-mail and business name are shown but locked; a short name sends nothing', async () => {
  const { st, routes } = world();
  const { renderer, server } = await open(routes);
  await press(renderer, 'catalogue-account');
  await press(renderer, 'account-personal');
  const text = textOf(renderer);
  expect(text).toContain('+91 ••••• ••210');
  expect(text).toContain('Asha Foods');
  expect(text).toContain('cannot be changed here');
  await type(renderer, 'personal-name', 'A');
  await press(renderer, 'personal-save');
  expect(textOf(renderer)).toContain('Enter your name (2 to 120 characters).');
  expect(calls(server, 'PATCH /customers/me')).toHaveLength(0);
  await type(renderer, 'personal-name', '  Asha   Devi Sharma ');
  await press(renderer, 'personal-save');
  expect(calls(server, 'PATCH /customers/me')[0].body).toEqual({ fullName: 'Asha Devi Sharma' });
  expect(st.name).toBe('Asha Devi Sharma');
  expect(textOf(renderer)).toContain('Saved.');
});

test('a refusal while saving the name is explained', async () => {
  const { st, routes } = world();
  st.refuse = true;
  const { renderer } = await open(routes);
  await press(renderer, 'catalogue-account');
  await press(renderer, 'account-personal');
  await type(renderer, 'personal-name', 'Asha Devi');
  await press(renderer, 'personal-save');
  expect(textOf(renderer)).toContain('Your account cannot do this now.');
});

test('the address list shows each address with the default marked first', async () => {
  const { routes } = world();
  const { renderer } = await open(routes);
  await press(renderer, 'catalogue-account');
  await press(renderer, 'account-addresses');
  const text = textOf(renderer);
  expect(text).toContain('Asha Foods, Shop a1');
  expect(text).toContain('Asha Foods, Shop a2');
  expect(byTestId(renderer, 'address-default-a1').length).toBeGreaterThan(0);
  expect(byTestId(renderer, 'address-default-a2')).toHaveLength(0);
  expect(byTestId(renderer, 'address-default-set-a1')).toHaveLength(0);
});

test('making another address the default changes the marker after a fresh read', async () => {
  const { routes } = world();
  const { renderer, server } = await open(routes);
  await press(renderer, 'catalogue-account');
  await press(renderer, 'account-addresses');
  await press(renderer, 'address-default-set-a2');
  expect(calls(server, 'PATCH /customers/me/addresses/a2')[0].body).toEqual({ isDefault: true });
  expect(textOf(renderer)).toContain('Default address changed.');
  expect(byTestId(renderer, 'address-default-a2').length).toBeGreaterThan(0);
  expect(byTestId(renderer, 'address-default-a1')).toHaveLength(0);
});

test('removing asks first; saying no sends nothing; yes removes; the last address is refused with the reason', async () => {
  const { st, routes } = world();
  const { renderer, server } = await open(routes);
  await press(renderer, 'catalogue-account');
  await press(renderer, 'account-addresses');
  await press(renderer, 'address-remove-a2');
  expect(textOf(renderer)).toContain('Remove this address?');
  await press(renderer, 'address-remove-no-a2');
  expect(calls(server, 'DELETE /customers/me/addresses/a2')).toHaveLength(0);
  await press(renderer, 'address-remove-a2');
  await press(renderer, 'address-remove-yes-a2');
  expect(calls(server, 'DELETE /customers/me/addresses/a2')).toHaveLength(1);
  expect(textOf(renderer)).toContain('Address removed.');
  expect(textOf(renderer)).not.toContain('Shop a2');
  expect(st.addresses).toHaveLength(1);
  await press(renderer, 'address-remove-a1');
  await press(renderer, 'address-remove-yes-a1');
  expect(textOf(renderer)).toContain('Add another address before removing this one.');
});

test('editing changes the lines only: the place is shown fixed, the contact mobile is sent only when typed', async () => {
  const { routes } = world();
  const { renderer, server } = await open(routes);
  await press(renderer, 'catalogue-account');
  await press(renderer, 'account-addresses');
  await press(renderer, 'address-edit-a2');
  expect(byTestId(renderer, 'form-stateId')).toHaveLength(0);
  expect(textOf(renderer)).toContain('The place cannot be changed');
  await type(renderer, 'form-addressLine1', 'Godown 9, Main Road');
  await type(renderer, 'form-landmark', 'Near the school');
  await press(renderer, 'form-save');
  const body = calls(server, 'PATCH /customers/me/addresses/a2')[0].body;
  expect(body).toEqual({ addressLine1: 'Godown 9, Main Road', addressLine2: '', landmark: 'Near the school', businessName: 'Asha Foods', contactPerson: undefined });
  expect('contactMobile' in body).toBe(false);
  expect(textOf(renderer)).toContain('Godown 9, Main Road');
});

test('adding an address needs the five place choices and a line; it is sent with the chosen ids and shown in the list', async () => {
  const { routes } = world();
  const { renderer, server } = await open(routes);
  await press(renderer, 'catalogue-account');
  await press(renderer, 'account-addresses');
  await press(renderer, 'addresses-add');
  await press(renderer, 'form-save');
  expect(textOf(renderer)).toContain('Choose one.');
  expect(calls(server, 'POST /customers/me/addresses')).toHaveLength(0);
  await pick(renderer, 'form-stateId', 'Madhya Pradesh');
  await pick(renderer, 'form-districtId', 'Dewas');
  await pick(renderer, 'form-talukaId', 'Dewas Taluka');
  await pick(renderer, 'form-villageCityId', 'Dewas City');
  await pick(renderer, 'form-pinCodeId', '455001');
  await type(renderer, 'form-addressLine1', 'Plot 12, Industrial Area');
  await type(renderer, 'form-contactMobile', '98765 43210');
  await press(renderer, 'form-save');
  const body = calls(server, 'POST /customers/me/addresses')[0].body;
  expect(body).toEqual({ stateId: 's1', districtId: 'd1', talukaId: 't1', villageCityId: 'v1', pinCodeId: 'p1', addressLine1: 'Plot 12, Industrial Area', contactMobile: '9876543210' });
  expect(textOf(renderer)).toContain('Plot 12, Industrial Area');
});

test('refusals to add are explained: a place not served, too many, already saved; a bad mobile is stopped before sending', async () => {
  const { st, routes } = world();
  const { renderer, server } = await open(routes);
  await press(renderer, 'catalogue-account');
  await press(renderer, 'account-addresses');
  await press(renderer, 'addresses-add');
  await pick(renderer, 'form-stateId', 'Madhya Pradesh');
  await pick(renderer, 'form-districtId', 'Dewas');
  await pick(renderer, 'form-talukaId', 'Dewas Taluka');
  await pick(renderer, 'form-villageCityId', 'Dewas City');
  await pick(renderer, 'form-pinCodeId', '455001');
  await type(renderer, 'form-addressLine1', 'Plot 12');
  await type(renderer, 'form-contactMobile', '12345');
  await press(renderer, 'form-save');
  expect(textOf(renderer)).toContain('Enter a 10-digit Indian mobile number.');
  expect(calls(server, 'POST /customers/me/addresses')).toHaveLength(0);
  await type(renderer, 'form-contactMobile', '');
  for (const [status, code, words] of [
    [422, 'ADDRESS_NOT_SERVICEABLE', 'This place is not in an area we serve yet.'],
    [409, 'ADDRESS_LIMIT', 'You can keep at most 10 saved addresses.'],
    [409, 'ADDRESS_EXISTS', 'This address is already saved.'],
  ]) {
    st.refuse = { status, code };
    await press(renderer, 'form-save');
    expect(textOf(renderer)).toContain(words);
  }
  expect(st.addresses).toHaveLength(2);
});
