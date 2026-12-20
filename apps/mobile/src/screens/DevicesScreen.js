import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../app/AuthProvider.js';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import Notice from '../components/Notice.js';
import Screen from '../components/Screen.js';
import { cartFailure } from '../cart/rules.js';
import { loadSessions, logoutAll, revokeSession } from '../devices/api.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { useTheme } from '../theme/useTheme.js';
import { whenText } from './OrderScreen.js';

/**
 * Where the customer is signed in: each active session with its device name, platform, masked network address and last use. The one in
 * use says "This device" and has no sign-out button (Account's Sign out ends it). Any other can be signed out. "Sign out of all devices"
 * asks once, then ends every session including this one and returns to the sign-in page. Nothing here shows a token or a full address.
 */
export default function DevicesScreen({ navigation }) {
  const { t } = usePreferences();
  const { api, logout } = useAuth();
  const { colors, layout } = useTheme();
  const [items, setItems] = useState(null);
  const [next, setNext] = useState(null);
  const [failure, setFailure] = useState(null);
  const [problem, setProblem] = useState(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);

  const load = useCallback(
    async cursor => {
      const mine = ++generation.current;
      setFailure(null);
      const res = await loadSessions(api, cursor);
      if (mine !== generation.current) return;
      if (!res.ok) return setFailure(`cart_err_${cartFailure(res.status, res.code, res.errors)}`);
      const page = res.page ?? res.data;
      setItems(prev => (cursor ? [...(prev ?? []), ...(page.items ?? [])] : (page.items ?? [])));
      setNext(page.nextCursor ?? null);
    },
    [api],
  );
  useFocusEffect(
    useCallback(() => {
      load(null);
    }, [load]),
  );

  const signOutOne = async id => {
    setProblem(null);
    const res = await revokeSession(api, id);
    if (res.ok) setItems(prev => (prev ?? []).filter(s => s.id !== id));
    else setProblem(`cart_err_${cartFailure(res.status, res.code, res.errors)}`);
  };
  const signOutAll = async () => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    const res = await logoutAll(api);
    if (!res.ok) {
      setBusy(false);
      return setProblem(`cart_err_${cartFailure(res.status, res.code, res.errors)}`);
    }
    await logout();
  };

  return (
    <Screen>
      <Brand />
      <Button kind="text" label={t('back')} onPress={() => navigation.goBack()} testID="devices-back" />
      <AppText variant="heading" testID="devices-heading">
        {t('dev_title')}
      </AppText>
      <AppText variant="small" tone="muted">
        {t('dev_sub')}
      </AppText>
      {!items && !failure ? <ActivityIndicator accessibilityLabel={t('loading')} /> : null}
      {failure ? (
        <>
          <Notice kind="danger" testID="devices-failed">
            {t(failure)}
          </Notice>
          <Button kind="secondary" label={t('retry')} onPress={() => load(null)} testID="devices-retry" />
        </>
      ) : null}
      {problem ? (
        <Notice kind="danger" testID="devices-problem">
          {t(problem)}
        </Notice>
      ) : null}
      {(items ?? []).map(s => {
        const name = s.deviceName || t('dev_unknown');
        const parts = [s.platform, s.ipMasked, s.lastSeenAt ? `${t('dev_lastUsed')} ${whenText(s.lastSeenAt)}` : `${t('dev_signedIn')} ${whenText(s.createdAt)}`].filter(Boolean);
        return (
          <View
            key={s.id}
            testID={`device-${s.id}`}
            accessibilityLabel={`${s.current ? `${t('dev_thisDevice')}. ` : ''}${name}. ${parts.join('. ')}`}
            style={[styles.card, { borderColor: s.current ? colors.primary : colors.line, backgroundColor: colors.surface, borderRadius: layout.radius }]}>
            <AppText style={styles.name}>{s.current ? `${name} · ${t('dev_thisDevice')}` : name}</AppText>
            <AppText variant="small" tone="muted">
              {parts.join(' · ')}
            </AppText>
            {!s.current ? <Button kind="text" label={`${t('dev_signOut')}: ${name}`} onPress={() => signOutOne(s.id)} testID={`device-signout-${s.id}`} /> : null}
          </View>
        );
      })}
      {next ? <Button kind="secondary" label={t('dev_more')} onPress={() => load(next)} testID="devices-more" /> : null}
      {items ? (
        asking ? (
          <View style={styles.ask}>
            <AppText testID="devices-ask">{t('dev_allAsk')}</AppText>
            <Button label={t('dev_allConfirm')} onPress={signOutAll} busy={busy} testID="devices-all-confirm" />
            <Button kind="text" label={t('dev_allNot')} onPress={() => setAsking(false)} testID="devices-all-not" />
          </View>
        ) : (
          <Button kind="secondary" label={t('dev_all')} onPress={() => setAsking(true)} testID="devices-all" />
        )
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, padding: 12, marginBottom: 8, gap: 4 },
  name: { fontWeight: '700' },
  ask: { gap: 8, marginTop: 8 },
});
