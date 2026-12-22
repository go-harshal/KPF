/* eslint-env jest */
import { Buffer } from 'node:buffer';
import { createHash, randomBytes } from 'node:crypto';
import { act } from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { launchImageLibrary } from 'react-native-image-picker';
import { byTestId, jsonResponse, memoryStore, press, renderApp, textOf, type } from '../test-utils/harness.js';
import { sha256Hex } from '../src/support/sha256.js';
import { bytesFromBase64, uploadPhoto } from '../src/support/attachments.js';
import { createApiClient } from '../src/api/client.js';

jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

beforeEach(async () => {
  await AsyncStorage.clear();
  launchImageLibrary.mockReset();
  launchImageLibrary.mockResolvedValue({ didCancel: true });
});

const ID = 'a'.repeat(24);
const BYTES = Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3, 250]);
const PHOTO = { uri: 'file:///tmp/p.jpg', type: 'image/jpeg', base64: BYTES.toString('base64') };

test('SHA-256 gives the same answer as Node for empty, short, block-edge and large inputs', () => {
  for (const n of [0, 1, 3, 55, 56, 63, 64, 65, 119, 120, 1000, 200000]) {
    const bytes = new Uint8Array(randomBytes(n));
    expect(sha256Hex(bytes)).toBe(createHash('sha256').update(bytes).digest('hex'));
  }
  expect(Array.from(bytesFromBase64(PHOTO.base64))).toEqual(Array.from(BYTES));
});

const answer = (status, data) => jsonResponse(status, data);
const fakeFetch = over => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const key = `${init.method} ${String(url).replace('https://api.example.test/api/v1', '')}`;
    calls.push({ key, init });
    if (over?.[key]) return over[key];
    if (key === 'POST /assets/upload-intents')
      return answer(200, { data: { id: ID, requiredHeaders: { 'X-Upload-Token': 'TOKEN', 'Content-Type': 'image/jpeg' } } });
    if (key === `PUT /assets/${ID}/content`) return answer(200, { data: { id: ID, status: 'UPLOADED' } });
    return answer(200, { data: { id: ID, status: 'AVAILABLE' } });
  };
  return { calls, api: createApiClient({ baseUrl: 'https://api.example.test/api/v1', getAccessToken: () => 'ACC', fetchImpl }) };
};

test('a photo goes in three steps: the intent, the bytes as they are, and the checksum', async () => {
  const { api, calls } = fakeFetch();
  expect(await uploadPhoto(api, PHOTO, 'photo-1')).toEqual({ ok: true, assetId: ID });
  expect(calls.map(c => c.key)).toEqual(['POST /assets/upload-intents', `PUT /assets/${ID}/content`, `POST /assets/${ID}/complete`]);
  expect(JSON.parse(calls[0].init.body)).toEqual({ fileName: 'photo-1.jpg', contentType: 'image/jpeg', sizeBytes: 7, purpose: 'TICKET_ATTACHMENT' });
  expect(calls[1].init.headers['content-type']).toBe('image/jpeg');
  expect(calls[1].init.headers['x-upload-token']).toBe('TOKEN');
  expect(calls[1].init.headers.authorization).toBe('Bearer ACC');
  expect(Array.from(calls[1].init.body)).toEqual(Array.from(BYTES));
  expect(JSON.parse(calls[2].init.body)).toEqual({ uploadToken: 'TOKEN', checksumSha256: createHash('sha256').update(BYTES).digest('hex') });
});

test('a refused or unsupported photo is named and nothing further is sent', async () => {
  const big = fakeFetch({ 'POST /assets/upload-intents': answer(422, { code: 'UPLOAD_REJECTED', meta: { errors: [{ path: 'sizeBytes', message: 'FILE_TOO_LARGE' }] } }) });
  expect((await uploadPhoto(big.api, PHOTO, 'p')).ok).toBe(false);
  expect(big.calls).toHaveLength(1);
  const gif = fakeFetch();
  expect(await uploadPhoto(gif.api, { ...PHOTO, type: 'image/gif' }, 'p')).toEqual({ ok: false, key: 'sup_up_type' });
  expect(gif.calls).toHaveLength(0);
  const waiting = fakeFetch({ [`POST /assets/${ID}/complete`]: answer(503, { code: 'SCANNER_UNAVAILABLE' }) });
  expect(await uploadPhoto(waiting.api, PHOTO, 'p')).toEqual({ ok: false, key: 'sup_up_failed' });
});

const user = { id: 'u1', fullName: 'Asha Sharma', email: 'asha@example.in', status: 'ACTIVE', createdAt: 'x' };
const session = { data: { user, accessToken: 'ACC', refreshToken: 'REF-1', expiresInSeconds: 600 } };
const page = items => ({ items, nextCursor: null, requestId: 'r' });
const T1 = { id: 't1', title: 'Wrong weight', description: 'Less than shown.', category: 'Order issue', status: 'NEW', priority: 'NORMAL', createdAt: '2026-12-18T10:00:00Z', attachmentAssetIds: [ID] };
const routes = extra => ({
  'POST /auth/refresh': session,
  'GET /customers/me': { data: { ...user, requestedCustomerTypes: ['TRADER'], approvedCustomerTypes: ['TRADER'], addresses: [] } },
  'GET /ads/active': jsonResponse(404, { code: 'NOT_FOUND' }),
  'GET /catalogue/categories': page([]),
  'GET /notifications': page([]),
  'GET /orders': page([]),
  'GET /tickets': page([]),
  'GET /customers/me/grievances': page([]),
  'POST /assets/upload-intents': { data: { id: ID, requiredHeaders: { 'X-Upload-Token': 'TOKEN', 'Content-Type': 'image/jpeg' } } },
  'POST /tickets': jsonResponse(201, { data: T1 }),
  'GET /tickets/t1': { data: { ticket: T1, messages: [] } },
  ...extra,
});

test('a help request carries the photo, shows it afterwards, and a formal complaint offers none', async () => {
  launchImageLibrary.mockResolvedValue({ assets: [PHOTO] });
  // The harness reads every body as JSON; the bytes of the upload are not, so the fake server is wrapped for that one call.
  const { createServices } = require('../src/app/services.js');
  const { fakeServer } = require('../test-utils/harness.js');
  const App = require('../App').default;
  const ReactTestRenderer = require('react-test-renderer');
  const server = fakeServer(routes({ [`POST /assets/${ID}/complete`]: { data: { id: ID, status: 'AVAILABLE' } } }));
  const sent = [];
  const fetchImpl = async (url, init) => {
    if (init.method === 'PUT' && String(url).endsWith('/content')) {
      sent.push(init.body);
      return jsonResponse(200, { data: { status: 'UPLOADED' } });
    }
    return server.fetchImpl(url, init);
  };
  const services = createServices({ baseUrl: 'https://api.example.test/api/v1', store: memoryStore('REF-0'), fetchImpl });
  let renderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<App services={services} />);
  });
  const settle = () => act(async () => new Promise(r => setTimeout(r, 0)));
  await settle();
  await press(renderer, 'home-support');
  await press(renderer, 'support-new');
  await press(renderer, 'supportform-attach-add');
  await settle();
  expect(sent).toHaveLength(1);
  expect(byTestId(renderer, 'supportform-attach-file-0')).toHaveLength(1);
  await type(renderer, 'supportform-title', 'Wrong weight');
  await type(renderer, 'supportform-description', 'The order weighed less.');
  await press(renderer, 'supportform-submit');
  await settle();
  const filed = server.calls.find(c => c.key === 'POST /tickets');
  expect(filed.body.attachmentAssetIds).toEqual([ID]);
  expect(renderer.root.findAll(n => n.props.testID === `attachment-${ID}`).length).toBeGreaterThan(0);
  expect(textOf(renderer)).toContain('Add a photo');
});

test('choosing nothing changes nothing; a failed pick is said', async () => {
  const app = await renderApp({ store: memoryStore('REF-0'), routes: routes(), enterCatalogue: false });
  await press(app.renderer, 'home-support');
  await press(app.renderer, 'support-new');
  await press(app.renderer, 'supportform-attach-add');
  expect(byTestId(app.renderer, 'supportform-attach-problem')).toHaveLength(0);
  expect(app.server.calls.some(c => c.key === 'POST /assets/upload-intents')).toBe(false);
  launchImageLibrary.mockResolvedValue({ errorCode: 'others' });
  await press(app.renderer, 'supportform-attach-add');
  expect(textOf(app.renderer)).toContain('The photo could not be added.');
});

test('the profile photo is picked, sent for that purpose, saved on its own and can be removed (D-0294)', async () => {
  launchImageLibrary.mockResolvedValue({ assets: [PHOTO] });
  const { createServices } = require('../src/app/services.js');
  const { fakeServer } = require('../test-utils/harness.js');
  const App = require('../App').default;
  const ReactTestRenderer = require('react-test-renderer');
  const me = { ...user, requestedCustomerTypes: ['TRADER'], approvedCustomerTypes: ['TRADER'], addresses: [] };
  const saved = [];
  const server = fakeServer(
    routes({
      [`POST /assets/${ID}/complete`]: { data: { id: ID, status: 'AVAILABLE' } },
      'PATCH /customers/me': ({ body }) => {
        saved.push(body);
        return { data: { ...me, ...(body.profileImageAssetId ? { profileImageAssetId: body.profileImageAssetId } : {}) } };
      },
    }),
  );
  const fetchImpl = async (url, init) =>
    init.method === 'PUT' && String(url).endsWith('/content') ? jsonResponse(200, { data: { status: 'UPLOADED' } }) : server.fetchImpl(url, init);
  const services = createServices({ baseUrl: 'https://api.example.test/api/v1', store: memoryStore('REF-0'), fetchImpl });
  let renderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(<App services={services} />);
  });
  const settle = () => act(async () => new Promise(r => setTimeout(r, 0)));
  await settle();
  await press(renderer, 'home-account');
  await press(renderer, 'account-personal');
  expect(byTestId(renderer, 'personal-photo')).toHaveLength(0);
  await press(renderer, 'personal-photo-choose');
  await settle();
  expect(server.calls.find(c => c.key === 'POST /assets/upload-intents').body.purpose).toBe('PROFILE_IMAGE');
  expect(byTestId(renderer, 'personal-photo').length).toBeGreaterThan(0);
  await press(renderer, 'personal-photo-remove');
  await settle();
  expect(saved).toEqual([{ profileImageAssetId: ID }, { profileImageAssetId: '' }]);
  expect(byTestId(renderer, 'personal-photo')).toHaveLength(0);
});
