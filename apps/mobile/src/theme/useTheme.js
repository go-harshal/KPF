import { useColorScheme } from 'react-native';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { darkColors, layout, lightColors } from './tokens.js';

/** The colours and sizes for the current theme preference ('system' follows the device). */
export function resolveTheme(preference, deviceScheme) {
  const dark = preference === 'dark' || (preference !== 'light' && deviceScheme === 'dark');
  return { dark, colors: dark ? darkColors : lightColors, layout };
}

export function useTheme() {
  const { theme } = usePreferences();
  const device = useColorScheme();
  return resolveTheme(theme, device);
}

/**
 * Font family by script. Noto Sans and Noto Sans Devanagari are NOT bundled yet (font files cannot be checked here), so the
 * platform font is used: it draws Devanagari through the system fallback. Replace these two lines when the fonts are linked.
 */
export const fontFamily = { latin: undefined, devanagari: undefined };
