import ReactTestRenderer from 'react-test-renderer';
import { AuthProvider } from '../src/app/AuthProvider.js';
import { createServices } from '../src/app/services.js';
import BusinessMark from '../src/components/BusinessMark.js';
import { PreferencesProvider } from '../src/i18n/LanguageProvider.js';
import { BASE, fakeServer, flush, memoryStore, textOf } from '../test-utils/harness.js';

const show = async answer => {
  const server = fakeServer({ 'GET /contact': answer });
  const services = createServices({ baseUrl: BASE, store: memoryStore(), fetchImpl: server.fetchImpl });
  let renderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(
      <PreferencesProvider initial={{ language: 'en', theme: 'light', loaded: true, chose: false }}>
        <AuthProvider services={services}>
          <BusinessMark />
        </AuthProvider>
      </PreferencesProvider>,
    );
  });
  await flush();
  return renderer;
};
const picture = r => r.root.findAll(n => n.props.testID === 'business-logo');

test('the logo set in the portal is shown, and the letters when there is none or it cannot be fetched', async () => {
  const id = 'a'.repeat(24);
  const withLogo = await show({ data: { whatsapp: null, logo: { id } } });
  expect(picture(withLogo)[0].props.source).toEqual({ uri: `${BASE}/brand/logo?v=${id}` });
  await ReactTestRenderer.act(async () => picture(withLogo)[0].props.onError());
  expect(picture(withLogo)).toHaveLength(0);
  expect(textOf(withLogo)).toContain('KPF');
  const without = await show({ data: { whatsapp: null } });
  expect(picture(without)).toHaveLength(0);
  expect(textOf(without)).toContain('KPF');
});
