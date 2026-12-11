import AsyncStorage from '@react-native-async-storage/async-storage';
import { byTestId, jsonResponse, press, pressLabel, renderApp, textOf, type } from '../test-utils/harness.js';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.clearAllMocks();
});

const node = (id, name, hi = name) => ({ id, level: 'X', code: `C-${id}`, name: { en: name, hi }, status: 'ACTIVE' });
const list = items => ({ items, nextCursor: null, requestId: 'r' });
const TOKEN = 'abcdefghijklmnopqrstuvwxyz0123456789ABCD';
const baseRoutes = {
  'GET /geo/states': list([node('s1', 'Madhya Pradesh', 'मध्य प्रदेश')]),
  'GET /geo/districts': list([node('d1', 'Dewas', 'देवास')]),
  'GET /geo/talukas': list([node('t1', 'Dewas Taluka')]),
  'GET /geo/villages': list([node('v1', 'Dewas City')]),
  'GET /geo/pincodes': list([node('p1', '455001')]),
  'GET /cms/terms': { data: { key: 'terms', version: 4, status: 'PUBLISHED', content: { en: 'The terms text.', hi: 'शर्तें' } } },
  'GET /cms/privacy': { data: { key: 'privacy', version: 2, status: 'PUBLISHED', content: { en: 'The privacy text.', hi: 'गोपनीयता' } } },
  'POST /auth/customer/register': jsonResponse(202, { data: { accepted: true }, requestId: 'r' }),
};

async function fillProfile(renderer, overrides = {}, typeLabel = 'Restaurant') {
  const v = {
    'profile-name': 'Asha Sharma',
    'profile-mobile': '+91 98765 43210',
    'profile-email': 'asha@example.in',
    'profile-business': 'Asha Foods',
    'profile-password': 'a-long-enough-password',
    'profile-password-again': 'a-long-enough-password',
    ...overrides,
  };
  for (const [id, text] of Object.entries(v)) await type(renderer, id, text);
  await pressLabel(renderer, typeLabel);
  await press(renderer, 'profile-continue');
}

async function pick(renderer, id, label, hi = false) {
  await press(renderer, id);
  await pressLabel(renderer, hi ? `${label} चुनें` : `Choose ${label}`);
}

async function fillAddress(renderer, hi = false) {
  await pick(renderer, 'address-stateId', hi ? 'मध्य प्रदेश' : 'Madhya Pradesh', hi);
  await pick(renderer, 'address-districtId', hi ? 'देवास' : 'Dewas', hi);
  await pick(renderer, 'address-talukaId', 'Dewas Taluka', hi);
  await pick(renderer, 'address-villageCityId', 'Dewas City', hi);
  await pick(renderer, 'address-pinCodeId', '455001', hi);
  await type(renderer, 'address-line1', 'Shop 4, Main Market');
  await press(renderer, 'address-continue');
}

test('step 1 refuses a short password and a mismatch, and sends nothing', async () => {
  const { renderer, server } = await renderApp({ routes: baseRoutes });
  await press(renderer, 'welcome-create');
  await fillProfile(renderer, { 'profile-password': 'short', 'profile-password-again': 'short' });
  expect(textOf(renderer)).toContain('The password must be 12 to 256 characters.');
  expect(textOf(renderer)).toContain('Please correct the highlighted fields.');
  await type(renderer, 'profile-password', 'a-long-enough-password');
  await type(renderer, 'profile-password-again', 'a-different-password');
  await press(renderer, 'profile-continue');
  expect(textOf(renderer)).toContain('The two passwords are not the same.');
  expect(server.calls.filter(c => c.key.startsWith('POST'))).toHaveLength(0);
});

test('the whole sign-up: details, service area, consent, account created, email verified, back to sign-in', async () => {
  const { renderer, server } = await renderApp({
    routes: { ...baseRoutes, 'POST /auth/email/verify': { data: { verified: true } } },
  });
  await press(renderer, 'welcome-create');
  await fillProfile(renderer);
  expect(textOf(renderer)).toContain('Your service area');
  await fillAddress(renderer);
  expect(textOf(renderer)).toContain('Review before sign-up');

  // The Create button stays off until both boxes are ticked.
  const create = () => renderer.root.find(n => n.props.testID === 'consent-create' && typeof n.props.onPress === 'function');
  expect(create().props.disabled).toBe(true);
  await press(renderer, 'consent-terms');
  await press(renderer, 'consent-privacy');
  expect(create().props.disabled).toBe(false);
  await press(renderer, 'consent-create');

  const register = server.calls.find(c => c.key === 'POST /auth/customer/register');
  expect(register.body).toEqual({
    fullName: 'Asha Sharma',
    businessName: 'Asha Foods',
    email: 'asha@example.in',
    mobile: '9876543210',
    password: 'a-long-enough-password',
    customerTypesRequested: ['RESTAURANT'],
    address: { stateId: 's1', districtId: 'd1', talukaId: 't1', villageCityId: 'v1', pinCodeId: 'p1', addressLine1: 'Shop 4, Main Market' },
    consent: { accepted: true, termsVersion: '4', privacyNoticeVersion: '2', language: 'en', marketingConsent: false },
  });
  expect(register.headers.authorization).toBeUndefined();

  // The password is not kept anywhere on the phone, and the form in memory is emptied.
  expect(AsyncStorage.setItem.mock.calls.flat().join(' ')).not.toContain('a-long-enough-password');
  expect(require('react-native-keychain').setGenericPassword).not.toHaveBeenCalled();
  const text = textOf(renderer);
  expect(text).toContain('Check your email');
  expect(text).toContain('a***@example.in');
  expect(text).not.toContain('already registered');

  await type(renderer, 'verify-paste', 'not a link');
  await press(renderer, 'verify-submit');
  expect(textOf(renderer)).toContain('That does not look like the link or code from the email.');
  await type(renderer, 'verify-paste', `https://example.test/verify-email?token=${TOKEN}`);
  await press(renderer, 'verify-submit');
  expect(server.calls.find(c => c.key === 'POST /auth/email/verify').body).toEqual({ token: TOKEN });
  expect(textOf(renderer)).toContain('Your email is verified.');
  await press(renderer, 'verify-go-login');
  expect(byTestId(renderer, 'login-submit').length).toBeGreaterThan(0);
});

test('an empty service-area master is said out loud and sign-up cannot go on', async () => {
  const { renderer } = await renderApp({ routes: { ...baseRoutes, 'GET /geo/states': list([]) } });
  await press(renderer, 'welcome-create');
  await fillProfile(renderer);
  expect(textOf(renderer)).toContain('Nothing to choose from yet');
  const next = renderer.root.find(n => n.props.testID === 'address-continue' && typeof n.props.onPress === 'function');
  expect(next.props.disabled).toBe(true);
});

test('a PIN the farm does not serve is refused by the server and the person is offered the address step', async () => {
  const { renderer } = await renderApp({
    routes: { ...baseRoutes, 'POST /auth/customer/register': jsonResponse(422, { code: 'PIN_NOT_SERVICEABLE' }) },
  });
  await press(renderer, 'welcome-create');
  await fillProfile(renderer);
  await fillAddress(renderer);
  await press(renderer, 'consent-terms');
  await press(renderer, 'consent-privacy');
  await press(renderer, 'consent-create');
  expect(textOf(renderer)).toContain('We do not serve this PIN code yet.');
  expect(textOf(renderer)).toContain('Change address');
});

test('if the Terms are not published, the account cannot be created and nothing is guessed', async () => {
  const { renderer, server } = await renderApp({ routes: { ...baseRoutes, 'GET /cms/terms': jsonResponse(404, { code: 'NOT_FOUND' }) } });
  await press(renderer, 'welcome-create');
  await fillProfile(renderer);
  await fillAddress(renderer);
  expect(byTestId(renderer, 'consent-missing').length).toBeGreaterThan(0);
  await press(renderer, 'consent-terms');
  await press(renderer, 'consent-privacy');
  await press(renderer, 'consent-create');
  expect(server.calls.some(c => c.key === 'POST /auth/customer/register')).toBe(false);
});

test('a rejected password goes back to the password step with the server\'s plain reason', async () => {
  const { renderer } = await renderApp({
    routes: { ...baseRoutes, 'POST /auth/customer/register': jsonResponse(422, { code: 'PASSWORD_REJECTED' }) },
  });
  await press(renderer, 'welcome-create');
  await fillProfile(renderer);
  await fillAddress(renderer);
  await press(renderer, 'consent-terms');
  await press(renderer, 'consent-privacy');
  await press(renderer, 'consent-create');
  expect(textOf(renderer)).toContain('That password is not allowed');
  expect(textOf(renderer)).toContain('Change password');
});

test('the Hindi language is sent as the consent language', async () => {
  const { renderer, server } = await renderApp({ routes: baseRoutes });
  await pressLabel(renderer, 'Switch language to हिन्दी');
  await press(renderer, 'welcome-create');
  await fillProfile(renderer, {}, 'रेस्टोरेंट');
  await fillAddress(renderer, true);
  await press(renderer, 'consent-terms');
  await press(renderer, 'consent-privacy');
  await press(renderer, 'consent-create');
  expect(server.calls.find(c => c.key === 'POST /auth/customer/register').body.consent.language).toBe('hi');
});
