import { Pressable, StyleSheet, View } from 'react-native';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { useTheme } from '../theme/useTheme.js';
import AppText from './AppText.js';

const OPTIONS = [
  { code: 'en', short: 'EN', name: 'English' },
  { code: 'hi', short: 'हिं', name: 'हिन्दी' },
];

/** Two buttons, EN and हिं. The chosen one is filled and marked as selected for screen readers. */
export default function LanguageSwitch() {
  const { language, setLanguage, t } = usePreferences();
  const { colors, layout } = useTheme();
  return (
    <View style={styles.row} accessibilityRole="radiogroup" accessibilityLabel={t('languageLabel')}>
      {OPTIONS.map(o => {
        const on = language === o.code;
        return (
          <Pressable
            key={o.code}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            accessibilityLabel={t('languageSwitchTo', { name: o.name })}
            onPress={() => setLanguage(o.code)}
            style={[
              styles.pill,
              { minHeight: layout.minTouchTarget, borderColor: colors.primary, backgroundColor: on ? colors.primary : 'transparent' },
            ]}>
            <AppText variant="small" style={{ color: on ? colors.onPrimary : colors.primary, fontWeight: '700' }}>
              {o.short}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8 },
  pill: { minWidth: 56, alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderRadius: 22, paddingHorizontal: 12 },
});
