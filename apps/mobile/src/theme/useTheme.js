import { Platform, useColorScheme } from 'react-native';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { useBrandPalettes } from './brand.js';
import { darkColors, layout, lightColors } from './tokens.js';

/** The colours and sizes for the current theme preference ('system' follows the device). */
export function resolveTheme(preference, deviceScheme, brand = null) {
  const dark = preference === 'dark' || (preference !== 'light' && deviceScheme === 'dark');
  const colors = brand ?? { light: lightColors, dark: darkColors };
  return { dark, colors: dark ? colors.dark : colors.light, layout };
}

export function useTheme() {
  const { theme } = usePreferences();
  const device = useColorScheme();
  return resolveTheme(theme, device, useBrandPalettes());
}

/**
 * Noto Sans and Noto Sans Devanagari (SIL Open Font License, files and licences in android/app/src/main/assets/fonts).
 * Android finds a family by file name: NotoSans.ttf is normal weight and NotoSans_bold.ttf is bold (weights from 700 up).
 * The SemiBold weight is not shipped, so a 600 weight draws as normal. iOS has no font files yet (see BUILD_STATUS).
 * Hindi text uses the Devanagari family; Latin words inside it fall back to the system font where that family has no glyph.
 */
// Android finds a font by its file name, iOS by the family name inside the file.
const FAMILIES = Platform.OS === 'ios' ? { hi: 'Noto Sans Devanagari', en: 'Noto Sans' } : { hi: 'NotoSansDevanagari', en: 'NotoSans' };
export const fontFamilyFor = language => (language === 'hi' ? FAMILIES.hi : FAMILIES.en);

/** The font family for the language the person has chosen. */
export function useFontFamily() {
  const { language } = usePreferences();
  return fontFamilyFor(language);
}
