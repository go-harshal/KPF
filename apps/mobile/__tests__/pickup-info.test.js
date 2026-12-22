import ReactTestRenderer from 'react-test-renderer';
import PickupInfo from '../src/components/PickupInfo.js';
import { AuthProvider } from '../src/app/AuthProvider.js';
import { createServices } from '../src/app/services.js';
import { PreferencesProvider } from '../src/i18n/LanguageProvider.js';
import {
  BASE,
  fakeServer,
  flush,
  memoryStore,
  textOf,
} from '../test-utils/harness.js';

const show = async (answer, language = 'en') => {
  const server = fakeServer({ 'GET /contact': answer });
  const services = createServices({
    baseUrl: BASE,
    store: memoryStore(),
    fetchImpl: server.fetchImpl,
  });
  let renderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(
      <PreferencesProvider
        initial={{ language, theme: 'light', loaded: true, chose: false }}>
        <AuthProvider services={services}>
          <PickupInfo />
        </AuthProvider>
      </PreferencesProvider>,
    );
  });
  await flush();
  return textOf(renderer);
};

const hours = { opens: '10:00', closes: '18:00' };

test('the farm and the hours are shown; without a confirmed address only "the farm"; nothing when not answered', async () => {
  const full = await show({
    data: {
      whatsapp: null,
      pickup: { hours, place: { name: 'Test farm', address: 'Test road' } },
    },
  });
  expect(full).toContain('Test farm');
  expect(full).toContain('Test road');
  expect(full).toContain('Collection hours: 10:00 to 18:00');
  const bare = await show({ data: { whatsapp: null, pickup: { hours } } });
  expect(bare).toContain('The farm');
  expect(bare).not.toContain('same day');
  const cut = { data: { whatsapp: null, pickup: { hours, sameDayCutoff: '15:00' } } };
  expect(await show(cut)).toContain('after 15:00 will not be ready the same day');
  const hindi = await show(
    { data: { whatsapp: null, pickup: { hours } } },
    'hi',
  );
  expect(hindi).toContain('10:00 से 18:00');
  expect(await show({ data: { whatsapp: null } })).toBe('');
  const closed = {
    data: {
      whatsapp: null,
      pickup: {
        hours,
        closedOn: ['2027-01-26', '2027-03-04'],
        notice: { en: 'Closed for the holiday' },
      },
    },
  };
  const shut = await show(closed);
  expect(shut).toContain('26-01-2027, 04-03-2027');
  expect(shut).toContain('Closed for the holiday');
  // no Hindi note was written: the English one is shown
  expect(await show(closed, 'hi')).toContain('Closed for the holiday');
});
