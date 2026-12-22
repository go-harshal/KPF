import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { newKey } from '../api/client.js';
import { useAuth } from '../app/AuthProvider.js';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import Notice from '../components/Notice.js';
import Screen from '../components/Screen.js';
import TextField from '../components/TextField.js';
import { cartFailure } from '../cart/rules.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { REQUEST_KINDS, fileRequest, loadPrivacyRequests } from '../privacy/api.js';
import { useTheme } from '../theme/useTheme.js';
import { whenText } from './OrderScreen.js';

/**
 * "Privacy and my data": ask for the account to be deleted, for a copy of the data, or for a correction, and follow the requests already
 * sent. Nothing is deleted by the app: a request goes to the business, which checks who is asking and records the outcome.
 */
export default function PrivacyScreen({ navigation }) {
  const { t } = usePreferences();
  const { api } = useAuth();
  const { colors, layout } = useTheme();
  const [items, setItems] = useState(null);
  const [failure, setFailure] = useState(null);
  const [asking, setAsking] = useState(null); // the kind being confirmed
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const retry = useRef(null); // { kind, details, key }: the same request is sent again with the same key
  const generation = useRef(0);

  const load = useCallback(async () => {
    const mine = ++generation.current;
    setFailure(null);
    const res = await loadPrivacyRequests(api);
    if (mine !== generation.current) return;
    if (!res.ok) return setFailure(`cart_err_${cartFailure(res.status, res.code, res.errors)}`);
    const page = res.page ?? res.data;
    setItems(page.items ?? []);
  }, [api]);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const choose = kind => {
    setAsking(kind);
    setDetails('');
    setNotice(null);
  };

  async function send() {
    if (busy || !asking) return;
    const text = details.trim();
    if (!retry.current || retry.current.kind !== asking || retry.current.details !== text) retry.current = { kind: asking, details: text, key: newKey() };
    setBusy(true);
    setNotice(null);
    const res = await fileRequest(api, { requestType: asking, ...(text ? { details: text } : {}) }, retry.current.key);
    setBusy(false);
    if (res.ok) {
      retry.current = null;
      setAsking(null);
      setNotice({ kind: 'success', text: t('prv_sent') });
      return load();
    }
    if (res.code === 'PRIVACY_REQUEST_ALREADY_OPEN') {
      setAsking(null);
      return setNotice({ kind: 'warning', text: t('prv_already') });
    }
    setNotice({ kind: 'danger', text: t(`cart_err_${cartFailure(res.status, res.code, res.errors)}`) });
  }

  return (
    <Screen onRefresh={load}>
      <Brand />
      <Button kind="text" label={t('back')} onPress={() => navigation.goBack()} testID="privacy-back" />
      <AppText variant="heading" testID="privacy-heading">
        {t('prv_title')}
      </AppText>
      <AppText style={styles.gap}>{t('prv_intro')}</AppText>
      {notice ? (
        <Notice kind={notice.kind} testID="privacy-notice">
          {notice.text}
        </Notice>
      ) : null}
      {asking ? (
        <View testID="privacy-ask" style={[styles.card, { borderColor: colors.line, borderRadius: layout.radius }]}>
          <AppText variant="heading">{t(`prv_kind_${asking}`)}</AppText>
          <AppText style={styles.gap}>{t(`prv_ask_${asking}`)}</AppText>
          <TextField label={t('prv_details')} value={details} onChangeText={setDetails} optional multiline maxLength={2000} testID="privacy-details" />
          <Button label={t('prv_send')} onPress={send} busy={busy} testID="privacy-send" />
          <Button kind="text" label={t('prv_cancel')} onPress={() => setAsking(null)} testID="privacy-cancel" />
        </View>
      ) : (
        REQUEST_KINDS.map(kind => (
          <Button key={kind} kind="secondary" label={t(`prv_kind_${kind}`)} onPress={() => choose(kind)} testID={`privacy-kind-${kind}`} />
        ))
      )}
      <AppText variant="heading" style={styles.section}>
        {t('prv_mine')}
      </AppText>
      {failure ? (
        <>
          <Notice kind="danger" testID="privacy-failed">
            {t(failure)}
          </Notice>
          <Button kind="secondary" label={t('retry')} onPress={load} testID="privacy-retry" />
        </>
      ) : items === null ? (
        <ActivityIndicator accessibilityLabel={t('loading')} />
      ) : items.length === 0 ? (
        <AppText testID="privacy-none">{t('prv_none')}</AppText>
      ) : (
        items.map(r => (
          <View key={r.id} testID={`privacy-row-${r.id}`} style={[styles.card, { borderColor: colors.line, borderRadius: layout.radius }]}>
            <AppText>{t(`prv_kind_${r.requestType}`)}</AppText>
            <AppText>{t(`prv_status_${r.status}`)}</AppText>
            <AppText variant="small" tone="muted">
              {whenText(r.receivedAt)}
            </AppText>
            {r.outcomeSummary ? <AppText variant="small">{r.outcomeSummary}</AppText> : null}
            {r.reason ? <AppText variant="small">{r.reason}</AppText> : null}
          </View>
        ))
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, padding: 12, marginBottom: 12 },
  gap: { marginBottom: 12 },
  section: { marginTop: 16, marginBottom: 8 },
});
