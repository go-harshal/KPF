import { ActivityIndicator, StyleSheet, View } from 'react-native';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import Notice from '../components/Notice.js';
import Screen from '../components/Screen.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { useAuth } from '../app/AuthProvider.js';
import { useTheme } from '../theme/useTheme.js';

/** M01. While the saved sign-in is being checked; also the honest screens for "no server address" and "no connection". */
export default function BootScreen() {
  const { t } = usePreferences();
  const { state, retryBoot } = useAuth();
  const { colors } = useTheme();
  return (
    <Screen>
      <Brand />
      <View style={styles.body}>
        {state.phase === 'notConfigured' ? (
          <Notice kind="warning" title={t('notConfiguredTitle')} testID="boot-not-configured">
            {t('notConfiguredBody')}
          </Notice>
        ) : null}
        {state.phase === 'offline' ? (
          <>
            <Notice kind="warning" title={t('offlineTitle')} testID="boot-offline">
              {t('offlineBody')}
            </Notice>
            <Button label={t('retry')} onPress={retryBoot} testID="boot-retry" />
          </>
        ) : null}
        {state.phase === 'booting' ? (
          <View style={styles.center} accessible accessibilityLiveRegion="polite" accessibilityLabel={t('bootChecking')}>
            <ActivityIndicator size="large" color={colors.primary} />
            <AppText tone="muted" style={styles.checking}>
              {t('bootChecking')}
            </AppText>
          </View>
        ) : null}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  body: { flex: 1, justifyContent: 'center' },
  center: { alignItems: 'center' },
  checking: { marginTop: 12 },
});
