import AsyncStorage from '@react-native-async-storage/async-storage';
import { Linking } from 'react-native';
import { byTestId, memoryStore, press, renderApp } from '../test-utils/harness.js';
import { chatLink, loadContact } from '../src/data/contact.js';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

beforeEach(async () => {
  await AsyncStorage.clear();
});

const contact = { number: '+919876543210', message: { en: 'Hello farm', hi: 'नमस्ते' } };
const api = answer => {
  const calls = { n: 0 };
  const get = async () => {
    calls.n += 1;
    return answer();
  };
  return { calls, get };
};

test('the chat link carries the digits and the first message in the chosen language, English when there is none', () => {
  expect(chatLink(contact, 'en')).toBe('https://wa.me/919876543210?text=Hello%20farm');
  expect(chatLink(contact, 'hi')).toBe(`https://wa.me/919876543210?text=${encodeURIComponent('नमस्ते')}`);
  expect(chatLink({ number: contact.number, message: { en: 'Hi' } }, 'hi')).toBe('https://wa.me/919876543210?text=Hi');
});

test('the number is read once and kept; a failed read is tried again; a malformed number is ignored', async () => {
  const good = api(() => ({ ok: true, data: { whatsapp: contact } }));
  expect(await loadContact(good, 0)).toEqual(contact);
  expect(await loadContact(good, 60_000)).toEqual(contact);
  expect(good.calls.n).toBe(1);
  await loadContact(good, 11 * 60_000);
  expect(good.calls.n).toBe(2);
  const down = api(() => ({ ok: false }));
  expect(await loadContact(down, 0)).toBeNull();
  await loadContact(down, 1);
  expect(down.calls.n).toBe(2);
  expect(await loadContact(api(() => ({ ok: true, data: { whatsapp: { number: 'not-a-number', message: { en: 'a' } } } })), 0)).toBeNull();
});

test('the welcome screen shows the button only when a number is set, and it opens WhatsApp', async () => {
  const none = await renderApp({ store: memoryStore(), routes: { 'GET /contact': { data: { whatsapp: null } } } });
  expect(byTestId(none.renderer, 'whatsapp')).toHaveLength(0);
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  const set = await renderApp({ store: memoryStore(), routes: { 'GET /contact': { data: { whatsapp: contact } } } });
  await press(set.renderer, 'whatsapp');
  expect(open).toHaveBeenCalledWith('https://wa.me/919876543210?text=Hello%20farm');
  open.mockRestore();
});

test('the signed-in header carries the button too', async () => {
  const user = { id: 'u1', fullName: 'Asha Sharma', email: 'asha@example.in', status: 'ACTIVE', createdAt: 'x' };
  const { renderer } = await renderApp({
    store: memoryStore('REF-0'),
    enterCatalogue: false,
    routes: {
      'POST /auth/refresh': { data: { user, accessToken: 'ACC', refreshToken: 'REF-1', expiresInSeconds: 600 } },
      'GET /customers/me': { data: { ...user, requestedCustomerTypes: ['TRADER'], approvedCustomerTypes: ['TRADER'], addresses: [] } },
      'GET /contact': { data: { whatsapp: contact } },
    },
  });
  expect(byTestId(renderer, 'app-header')).toHaveLength(1);
  expect(byTestId(renderer, 'whatsapp')).toHaveLength(1);
});
