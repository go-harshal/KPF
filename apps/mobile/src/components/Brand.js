import { StyleSheet, View } from 'react-native';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { useHeaderShown } from '../navigation/ChromeContext.js';
import { useTheme } from '../theme/useTheme.js';
import AppText from './AppText.js';
import LanguageSwitch from './LanguageSwitch.js';
import WhatsAppButton from './WhatsAppButton.js';

/** The KPF mark with the farm name, the WhatsApp button, and the language switch on the right when `withLanguage` is set. */
export default function Brand({ withLanguage = true }) {
  const { colors, layout } = useTheme();
  const { t } = usePreferences();
  if (useHeaderShown()) return null; // the persistent header already carries the mark and the language switch
  return (
    <View style={styles.row}>
      <View style={styles.left}>
        <View style={[styles.mark, { backgroundColor: colors.primary, borderRadius: layout.radius }]} importantForAccessibility="no-hide-descendants">
          <AppText style={{ color: colors.onPrimary, fontWeight: '800' }}>KPF</AppText>
        </View>
        <View>
          <AppText style={styles.name} accessibilityRole="header">
            {t('appName')}
          </AppText>
          <AppText variant="caption" tone="muted">
            {t('place')}
          </AppText>
        </View>
      </View>
      <View style={styles.right}>
        <WhatsAppButton />
        {withLanguage ? <LanguageSwitch /> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 },
  left: { flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1 },
  right: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  mark: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  name: { fontWeight: '700' },
});
