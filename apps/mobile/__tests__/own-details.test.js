import AsyncStorage from '@react-native-async-storage/async-storage';
import { byTestId, memoryStore, press, renderApp, textOf, type } from '../test-utils/harness.js';
import { altMobileForForm, checkOwnDetails, ownDetailsBody } from '../src/account/rules.js';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

beforeEach(async () => {
  await AsyncStorage.clear();
});

const user = { id: 'u1', fullName: 'Asha Sharma', email: 'asha@example.in', status: 'ACTIVE', createdAt: 'x' };
const list = items => ({ items, nextCursor: null, requestId: 'r' });
const calls = (server, key) => server.calls.filter(c => c.key === key);
const me = extra => ({ data: { ...user, businessName: 'Asha Foods', requestedCustomerTypes: ['TRADER'], approvedCustomerTypes: ['TRADER'], addresses: [], ...extra } });
const open = async extra => {
  let state = { ...extra };
  const app = await renderApp({
    store: memoryStore('REF-0'),
    routes: {
      'POST /auth/refresh': { data: { user, accessToken: 'ACC', refreshToken: 'REF-1', expiresInSeconds: 600 } },
      'GET /customers/me': () => me(state),
      'PATCH /customers/me': ({ body }) => {
        state = { ...state, ...body, ...(body.alternateMobile ? { alternateMobile: `+91${body.alternateMobile.replace(/^\+91/, '')}` } : {}) };
        return me(state);
      },
      'GET /catalogue/categories': list([]),
      'GET /catalogue/products': list([]),
    },
  });
  await press(app.renderer, 'catalogue-account');
  await press(app.renderer, 'account-personal');
  return app;
};
const value = (renderer, id) => byTestId(renderer, id)[0].props.value;

test('the rules: ten digits and 15 capitals and digits, nothing emptied once given, only changes are sent', () => {
  expect(altMobileForForm('+919123456780')).toBe('9123456780');
  expect(checkOwnDetails({ alternateMobile: '', gstin: '' }, {})).toEqual({});
  expect(checkOwnDetails({ alternateMobile: '12345', gstin: 'abc' }, {})).toEqual({ alternateMobile: 'MOBILE_NOT_VALID', gstin: 'GSTIN_NOT_VALID' });
  expect(checkOwnDetails({ alternateMobile: '', gstin: '' }, { alternateMobile: '+919123456780', gstin: '27AAPFU0939F1ZV' })).toEqual({ alternateMobile: 'CANNOT_CLEAR', gstin: 'CANNOT_CLEAR' });
  expect(ownDetailsBody({ fullName: 'A B', alternateMobile: '9123456780', gstin: '27aapfu0939f1zv' }, { alternateMobile: '+919123456780', gstin: '27AAPFU0939F1ZV' })).toEqual({ fullName: 'A B' });
  expect(ownDetailsBody({ fullName: 'A B', alternateMobile: '9876500001', gstin: '' }, { alternateMobile: '+919123456780' })).toEqual({ fullName: 'A B', alternateMobile: '9876500001' });
});

test('the saved alternate mobile and GSTIN are shown, a change sends only what changed, and the new value is shown after saving', async () => {
  const { renderer, server } = await open({ alternateMobile: '+919123456780', gstin: '27AAPFU0939F1ZV' });
  expect(value(renderer, 'personal-alt')).toBe('9123456780');
  expect(value(renderer, 'personal-gstin')).toBe('27AAPFU0939F1ZV');
  await type(renderer, 'personal-alt', '9876500001');
  await press(renderer, 'personal-save');
  expect(calls(server, 'PATCH /customers/me')[0].body).toEqual({ fullName: 'Asha Sharma', alternateMobile: '9876500001' });
  expect(textOf(renderer)).toContain('Saved.');
  expect(value(renderer, 'personal-alt')).toBe('9876500001');
});

test('a wrong number or GSTIN, or emptying one that was given, is explained and nothing is sent', async () => {
  const { renderer, server } = await open({ alternateMobile: '+919123456780' });
  await type(renderer, 'personal-alt', '');
  await press(renderer, 'personal-save');
  expect(textOf(renderer)).toContain('This cannot be removed once given.');
  await type(renderer, 'personal-alt', '12345');
  await type(renderer, 'personal-gstin', 'abc');
  await press(renderer, 'personal-save');
  expect(textOf(renderer)).toContain('A GSTIN has 15 letters and digits.');
  expect(calls(server, 'PATCH /customers/me')).toHaveLength(0);
});

test('a customer who gave neither sees empty fields and can add a GSTIN', async () => {
  const { renderer, server } = await open({});
  expect(value(renderer, 'personal-alt')).toBe('');
  await type(renderer, 'personal-gstin', '27aapfu0939f1zv');
  await press(renderer, 'personal-save');
  expect(calls(server, 'PATCH /customers/me')[0].body).toEqual({ fullName: 'Asha Sharma', gstin: '27AAPFU0939F1ZV' });
});

test('P1-550 the additional information is shown, can be changed and emptied, and is sent only when changed (PRD 7.1, 7.5)', async () => {
  const { renderer, server } = await open({ additionalInformation: 'Weekly buyer for the Dewas market' });
  expect(value(renderer, 'personal-note')).toBe('Weekly buyer for the Dewas market');
  await press(renderer, 'personal-save');
  expect(calls(server, 'PATCH /customers/me')[0].body).toEqual({ fullName: 'Asha Sharma' });
  await type(renderer, 'personal-note', '');
  await press(renderer, 'personal-save');
  expect(calls(server, 'PATCH /customers/me')[1].body).toEqual({ fullName: 'Asha Sharma', additionalInformation: '' });
  const without = await open({});
  expect(value(without.renderer, 'personal-note')).toBe('');
});
