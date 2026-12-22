import { StyleSheet, View } from 'react-native';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import Notice from '../components/Notice.js';
import PickupInfo from '../components/PickupInfo.js';
import Screen from '../components/Screen.js';
import { statusKey } from '../cart/rules.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { useTheme } from '../theme/useTheme.js';

/**
 * M14. The order was placed and now waits for the farm's review. The words come from the order the server answered with; the screen says
 * plainly that nothing is paid yet and that payment opens after approval.
 */
export default function OrderPlacedScreen({ navigation, route }) {
  const { t } = usePreferences();
  const { colors, layout } = useTheme();
  const order = route.params?.order;
  if (!order) {
    // Opened without an order (not a path the app takes): offer the way back instead of an empty page.
    return (
      <Screen>
        <Brand />
        <Button kind="secondary" label={t('op_continue')} onPress={() => navigation.navigate('Catalogue')} testID="placed-continue" />
      </Screen>
    );
  }
  return (
    <Screen>
      <Brand />
      <Notice kind="success" title={t('op_title')} testID="placed-title">
        {t('op_body')}
      </Notice>
      <View style={[styles.card, { borderColor: colors.line, backgroundColor: colors.surface, borderRadius: layout.radius }]}>
        <AppText variant="small" tone="muted">
          {t('op_ref')}
        </AppText>
        <AppText variant="heading" testID="placed-number" selectable>
          {order.orderNumber}
        </AppText>
        <AppText testID="placed-status" style={styles.status}>
          {t(statusKey(order.status))}
        </AppText>
      </View>
      <AppText>{t('op_body2')}</AppText>
      <PickupInfo />
      <AppText variant="small" tone="muted">
        {t('op_track')}
      </AppText>
      <Button label={t('op_view')} onPress={() => navigation.navigate('Order', { id: order.id })} testID="placed-view" />
      <Button kind="secondary" label={t('op_continue')} onPress={() => navigation.navigate('Catalogue')} testID="placed-continue" />
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, padding: 16, marginVertical: 12, gap: 4 },
  status: { fontWeight: '700' },
});
