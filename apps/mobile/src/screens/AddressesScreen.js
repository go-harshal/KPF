import { useCallback, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../app/AuthProvider.js';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import Notice from '../components/Notice.js';
import Screen from '../components/Screen.js';
import { editAddress, loadAddresses, removeAddress } from '../account/api.js';
import { accountFailure, addressText } from '../account/rules.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { useTheme } from '../theme/useTheme.js';

/**
 * M25, addresses. The customer's saved addresses (the server lists only their own, default first). Make default, edit, remove (asked
 * twice) and add. The server refuses removing the last address and adding past ten; the page says why. Orders can only be placed
 * for a saved address (PRD 7.5), so removing one here never changes an order already placed.
 */
export default function AddressesScreen({ navigation }) {
  const { t } = usePreferences();
  const { api } = useAuth();
  const { colors, layout } = useTheme();
  const [items, setItems] = useState(null);
  const [problem, setProblem] = useState(null);
  const [done, setDone] = useState(null);
  const [asking, setAsking] = useState(null); // id whose removal is being confirmed
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await loadAddresses(api);
    if (res.ok) {
      setItems((res.page ?? res.data).items ?? []);
      return true;
    }
    setProblem(accountFailure(res.status, res.code));
    return false;
  }, [api]);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const act = async (call, doneKey) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    setDone(null);
    const res = await call();
    if (res.ok) {
      setAsking(null);
      if (await load()) setDone(doneKey);
    } else {
      const key = accountFailure(res.status, res.code);
      setProblem(key);
      setAsking(null);
      if (key === 'gone') await load();
    }
    setBusy(false);
  };

  return (
    <Screen footer={<Button label={t('acc_add')} onPress={() => navigation.navigate('AddressForm')} testID="addresses-add" />}>
      <Brand />
      <Button kind="text" label={t('back')} onPress={() => navigation.goBack()} testID="addresses-back" />
      <AppText variant="heading">{t('acc_addrTitle')}</AppText>
      {!items && !problem ? <ActivityIndicator accessibilityLabel={t('loading')} /> : null}
      {problem ? (
        <Notice kind="danger" testID="addresses-problem">
          {t(`acc_err_${problem}`)}
        </Notice>
      ) : null}
      {done ? (
        <Notice kind="success" testID="addresses-done">
          {t(done)}
        </Notice>
      ) : null}
      {items && items.length === 0 ? <AppText testID="addresses-empty">{t('acc_addrEmpty')}</AppText> : null}
      {(items ?? []).map(a => (
        <View key={a.id} testID={`address-${a.id}`} style={[styles.card, { borderColor: colors.line, backgroundColor: colors.surface, borderRadius: layout.radius }]}>
          {a.isDefault ? (
            <AppText variant="caption" style={{ color: colors.primary, fontWeight: '700' }} testID={`address-default-${a.id}`}>
              {t('acc_default')}
            </AppText>
          ) : null}
          {addressText(a).map((line, i) => (
            <AppText key={i}>{line}</AppText>
          ))}
          {asking === a.id ? (
            <>
              <AppText style={styles.ask}>{t('acc_removeAsk')}</AppText>
              <Button label={t('acc_removeYes')} onPress={() => act(() => removeAddress(api, a.id), 'acc_removed')} busy={busy} testID={`address-remove-yes-${a.id}`} />
              <Button kind="text" label={t('cancel')} onPress={() => setAsking(null)} testID={`address-remove-no-${a.id}`} />
            </>
          ) : (
            <View style={styles.actions}>
              {!a.isDefault ? <Button kind="secondary" label={t('acc_makeDefault')} onPress={() => act(() => editAddress(api, a.id, { isDefault: true }), 'acc_defaulted')} testID={`address-default-set-${a.id}`} /> : null}
              <Button kind="secondary" label={t('acc_edit')} onPress={() => navigation.navigate('AddressForm', { address: a })} testID={`address-edit-${a.id}`} />
              <Button kind="text" label={t('acc_remove')} onPress={() => { setAsking(a.id); setProblem(null); setDone(null); }} testID={`address-remove-${a.id}`} />
            </View>
          )}
        </View>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, padding: 14, marginTop: 10, gap: 4 },
  actions: { marginTop: 8, gap: 4 },
  ask: { marginTop: 8, fontWeight: '700' },
});
