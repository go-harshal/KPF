// The brand colours chosen in the portal reach the app's theme (D-0319).
import { brandPalette } from '../../../packages/shared/src/design/brand-colours.js';
import { loadContact } from '../src/data/contact.js';
import { setBrandTheme } from '../src/theme/brand.js';
import { darkColors, lightColors } from '../src/theme/tokens.js';
import { resolveTheme } from '../src/theme/useTheme.js';

const theme = brandPalette({ primary: '#1E3A8A', accent: '#DC2626' }).value;
const api = data => ({ get: async () => ({ ok: true, data }) });
const palettes = async info => {
  let seen = null;
  await loadContact(api(info));
  // the store is read the way the hook reads it
  const React = require('react');
  const Renderer = require('react-test-renderer');
  const { useBrandPalettes } = require('../src/theme/brand.js');
  const Probe = () => {
    seen = useBrandPalettes();
    return null;
  };
  await Renderer.act(async () => {
    Renderer.create(React.createElement(Probe));
  });
  return seen;
};

afterEach(() => setBrandTheme(null));

test('colours read with the business facts replace the built-in ones, light and dark', async () => {
  const brand = await palettes({ theme });
  expect(resolveTheme('light', 'light', brand).colors.primary).toBe('#1E3A8A');
  expect(resolveTheme('dark', 'light', brand).colors.primary).toBe(theme.dark.primary);
  expect(resolveTheme('light', 'light', brand).colors.canvas).toBe(lightColors.canvas);
});

test('with none chosen, or a value that is not a colour, the built-in ones stay', async () => {
  expect(await palettes({})).toBe(null);
  const brand = await palettes({ theme: { light: { primary: 'javascript:1' }, dark: {} } });
  expect(resolveTheme('light', 'light', brand).colors.primary).toBe(lightColors.primary);
  expect(resolveTheme('system', 'dark', null).colors).toBe(darkColors);
});
