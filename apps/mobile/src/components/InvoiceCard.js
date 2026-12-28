import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useAuth } from '../app/AuthProvider.js';
import { openCreditNote, openInvoice } from '../files/invoice.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { useTheme } from '../theme/useTheme.js';
import AppText from './AppText.js';
import Button from './Button.js';
import Notice from './Notice.js';

const PROBLEMS = { NETWORK: 'cart_err_network', FAILED: 'cart_err_failed', NO_VIEWER: 'inv_noViewer' };

const RETURNED = ['PARTIALLY_REFUNDED', 'REFUNDED'];

/** M22. The order's GST invoice, in English or Hindi, once the farm has issued it, and any credit note against it. */
export default function InvoiceCard({ order }) {
  const { t } = usePreferences();
  const { api } = useAuth();
  const { colors, layout } = useTheme();
  const [busy, setBusy] = useState(null); // what is being fetched
  const [problem, setProblem] = useState(null);
  const [notes, setNotes] = useState([]);
  // Only money that has come back can have a credit note, so only then is it worth asking.
  const ask = order.invoiceId && RETURNED.includes(order.paymentStatus) ? order.invoiceId : null;
  useEffect(() => {
    if (!ask) return undefined;
    let here = true;
    api.get(`/invoices/${encodeURIComponent(ask)}`, { auth: 'required' }).then(res => {
      if (here && res.ok) setNotes(res.data?.creditNotes ?? []);
    });
    return () => {
      here = false;
    };
  }, [api, ask]);
  if (!order.invoiceId) return null;

  const open = async (key, language, note) => {
    setBusy(key);
    setProblem(null);
    const outcome = note
      ? await openCreditNote(api, {
          invoiceId: order.invoiceId,
          creditNoteId: note.id,
          creditNoteNumber: note.creditNoteNumber,
          language,
        })
      : await openInvoice(api, { invoiceId: order.invoiceId, invoiceNumber: order.invoiceNumber, language });
    setBusy(null);
    if (outcome !== 'OPENED') setProblem(PROBLEMS[outcome] ?? 'cart_err_failed');
  };

  return (
    <View style={[styles.card, { borderColor: colors.line, backgroundColor: colors.surface, borderRadius: layout.radius }]} testID="order-invoice">
      <AppText variant="heading">{t('inv_title')}</AppText>
      <AppText selectable>{order.invoiceNumber}</AppText>
      <Button kind="secondary" label={t('inv_openEn')} onPress={() => open('en', 'en')} busy={busy === 'en'} disabled={busy !== null} testID="invoice-en" />
      <Button kind="secondary" label={t('inv_openHi')} onPress={() => open('hi', 'hi')} busy={busy === 'hi'} disabled={busy !== null} testID="invoice-hi" />
      {notes.map(note => (
        <View key={note.id} style={styles.note}>
          <AppText variant="heading">{t('inv_creditNote')}</AppText>
          <AppText selectable>{note.creditNoteNumber}</AppText>
          <Button
            kind="secondary"
            label={t('inv_noteEn')}
            onPress={() => open(`${note.id}-en`, 'en', note)}
            busy={busy === `${note.id}-en`}
            disabled={busy !== null}
            testID={`note-en-${note.id}`}
          />
          <Button
            kind="secondary"
            label={t('inv_noteHi')}
            onPress={() => open(`${note.id}-hi`, 'hi', note)}
            busy={busy === `${note.id}-hi`}
            disabled={busy !== null}
            testID={`note-hi-${note.id}`}
          />
        </View>
      ))}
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
  note: { gap: 8, marginTop: 8 },
});
