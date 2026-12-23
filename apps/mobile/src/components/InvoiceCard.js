import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useAuth } from '../app/AuthProvider.js';
import { openInvoice } from '../files/invoice.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { useTheme } from '../theme/useTheme.js';
import AppText from './AppText.js';
import Button from './Button.js';
import Notice from './Notice.js';

const PROBLEMS = { NETWORK: 'cart_err_network', FAILED: 'cart_err_failed', NO_VIEWER: 'inv_noViewer' };

/** M22. The order's GST invoice, in English or Hindi, once the farm has issued it. */
export default function InvoiceCard({ order }) {
  const { t } = usePreferences();
  const { api } = useAuth();
  const { colors, layout } = useTheme();
  const [busy, setBusy] = useState(null); // the language being fetched
  const [problem, setProblem] = useState(null);
  if (!order.invoiceId) return null;

  const open = async language => {
    setBusy(language);
    setProblem(null);
    const outcome = await openInvoice(api, { invoiceId: order.invoiceId, invoiceNumber: order.invoiceNumber, language });
    setBusy(null);
    if (outcome !== 'OPENED') setProblem(PROBLEMS[outcome] ?? 'cart_err_failed');
  };

  return (
    <View style={[styles.card, { borderColor: colors.line, backgroundColor: colors.surface, borderRadius: layout.radius }]} testID="order-invoice">
      <AppText variant="heading">{t('inv_title')}</AppText>
      <AppText selectable>{order.invoiceNumber}</AppText>
      <Button kind="secondary" label={t('inv_openEn')} onPress={() => open('en')} busy={busy === 'en'} disabled={busy !== null} testID="invoice-en" />
      <Button kind="secondary" label={t('inv_openHi')} onPress={() => open('hi')} busy={busy === 'hi'} disabled={busy !== null} testID="invoice-hi" />
      {problem ? (
        <Notice kind="danger" testID="invoice-problem">
          {t(problem)}
        </Notice>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, padding: 16, marginVertical: 12, gap: 8 },
});
