import { StyleSheet, View } from 'react-native';
import AppText from '../components/AppText.js';
import { formatPaise, pickText } from '../catalogue/rules.js';
import { usePreferences } from '../i18n/LanguageProvider.js';

/**
 * One line of a cart, a quote or an order: its name, its selling option, the quantity at the unit price, and the line total. Every
 * figure was worked out by the server; a line with no price says only its quantity.
 */
export default function LineSummary({ line, children, testID }) {
  const { t, language } = usePreferences();
  const name = pickText(line.productName, language) || t('cart_unknownItem');
  const option = pickText(line.variantName, language);
  const priced = Number.isInteger(line.unitPricePaise);
  const quantity = `${line.quantity} ${line.unitCode}`;
  return (
    <View testID={testID} style={styles.wrap}>
      <AppText style={styles.name}>{name}</AppText>
      {option ? (
        <AppText variant="small" tone="muted">
          {`${t('cat_option')}: ${option}`}
        </AppText>
      ) : null}
      <AppText variant="small">
        {priced ? `${quantity} × ${formatPaise(line.unitPricePaise)} = ${formatPaise(line.lineTotalPaise)}` : quantity}
      </AppText>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 2 },
  name: { fontWeight: '600' },
});
