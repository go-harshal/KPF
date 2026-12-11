import { LANGUAGES, messages } from '../src/i18n/strings.js';
import { pickLanguage, reasonText, translate } from '../src/i18n/translate.js';
import { resolveTheme } from '../src/theme/useTheme.js';
import { darkColors, lightColors } from '../src/theme/tokens.js';

test('English and Hindi have exactly the same keys, and no value is empty', () => {
  expect(Object.keys(messages.hi).sort()).toEqual(Object.keys(messages.en).sort());
  for (const lang of LANGUAGES)
    for (const [k, v] of Object.entries(messages[lang])) expect([lang, k, typeof v === 'string' && v.trim().length > 0]).toEqual([lang, k, true]);
});

test('both languages use the same {placeholders} in each text', () => {
  const names = text => (text.match(/\{\w+\}/g) ?? []).sort();
  for (const k of Object.keys(messages.en)) expect([k, names(messages.hi[k])]).toEqual([k, names(messages.en[k])]);
});

test('translate fills placeholders, falls back to English, then to the key', () => {
  expect(translate('en', 'stepOf', { n: 2, total: 3 })).toBe('Step 2 of 3');
  expect(translate('hi', 'stepOf', { n: 2, total: 3 })).toBe('चरण 2 / 3');
  expect(translate('fr', 'signIn')).toBe('Sign in');
  expect(translate('en', 'no_such_key')).toBe('no_such_key');
  expect(translate('en', 'stepOf', { n: 1 })).toBe('Step 1 of {total}');
});

test('unknown reason codes get the general message in the chosen language', () => {
  expect(reasonText('en', 'PIN_NOT_SERVICEABLE')).toMatch(/PIN code/);
  expect(reasonText('hi', 'SOMETHING_NEW')).toBe(messages.hi.UNKNOWN_ERROR);
  expect(reasonText('en', undefined)).toBe(messages.en.UNKNOWN_ERROR);
  expect(reasonText('en', 'constructor')).toBe(messages.en.UNKNOWN_ERROR);
});

test('the first device language the app has is used, else English', () => {
  expect(pickLanguage(['hi-IN', 'en-US'])).toBe('hi');
  expect(pickLanguage([{ languageCode: 'fr' }, { languageCode: 'en' }])).toBe('en');
  expect(pickLanguage(['ta-IN'])).toBe('en');
  expect(pickLanguage(undefined)).toBe('en');
});

test('the theme follows the device unless the person chose light or dark', () => {
  expect(resolveTheme('system', 'dark').colors).toBe(darkColors);
  expect(resolveTheme('system', 'light').colors).toBe(lightColors);
  expect(resolveTheme('system', null).dark).toBe(false);
  expect(resolveTheme('light', 'dark').dark).toBe(false);
  expect(resolveTheme('dark', 'light').dark).toBe(true);
});
