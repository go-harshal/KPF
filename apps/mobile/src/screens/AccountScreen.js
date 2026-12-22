import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../app/AuthProvider.js';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import LanguageSwitch from '../components/LanguageSwitch.js';
import Notice from '../components/Notice.js';
import Screen from '../components/Screen.js';
import { accountFailure, placeText } from '../account/rules.js';
import { loadMe } from '../cart/api.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { useTheme } from '../theme/useTheme.js';

/**
 * M25. The account page of an approved customer: who they are, their addresses, the types they may order as, language, the two
 * legal documents and sign out. Everything shown is read from the server each time the page comes into view.
 */
export default function AccountScreen({ navigation }) {
  const { t } = usePreferences();
  const { api, logout } = useAuth();
  const { colors, layout } = useTheme();
  const [me, setMe] = useState(null);
  const [failure, setFailure] = useState(null);

  const load = useCallback(async () => {
    setFailure(null);
    const res = await loadMe(api);
    if (res.ok) setMe(res.data);
    else setFailure(accountFailure(res.status, res.code));
  }, [api]);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const first = me?.addresses?.find(a => a.isDefault) ?? me?.addresses?.[0];
  const types = (me?.approvedCustomerTypes ?? []).map(x => t(`type_${x}`)).join(' · ');
  const row = (testID, title, sub, onPress) => (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={sub ? `${title}. ${sub}` : title}
      onPress={onPress}
      style={[styles.row, { borderColor: colors.line, backgroundColor: colors.surface, borderRadius: layout.radius, minHeight: layout.minTouchTarget }]}>
      <View style={styles.rowText}>
        <AppText style={styles.rowTitle}>{title}</AppText>
        {sub ? <AppText variant="small" tone="muted">{sub}</AppText> : null}
      </View>
      <AppText>›</AppText>
    </Pressable>
  );

  return (
    <Screen>
      <Brand />
      <AppText variant="heading" testID="account-heading">
        {t('acc_title')}
      </AppText>
      {!me && !failure ? <ActivityIndicator accessibilityLabel={t('loading')} /> : null}
      {failure ? (
        <>
          <Notice kind="danger" testID="account-failed">
            {t(`acc_err_${failure}`)}
          </Notice>
          <Button kind="secondary" label={t('retry')} onPress={load} testID="account-retry" />
        </>
      ) : null}
      {me ? (
        <>
          <AppText variant="heading" style={styles.name} testID="account-name">
            {me.fullName}
          </AppText>
          <AppText tone="muted" testID="account-email">
            {me.email}
          </AppText>
          {row('account-personal', t('acc_personal'), me.businessName, () => navigation.navigate('Personal'))}
          {row('account-addresses', t('acc_addresses'), first ? placeText(first) : t('acc_addrEmpty'), () => navigation.navigate('Addresses'))}
          <View style={[styles.box, { borderColor: colors.line, borderRadius: layout.radius }]}>
            <AppText style={styles.rowTitle}>{t('acc_types')}</AppText>
            <AppText testID="account-types">{types || '—'}</AppText>
            <AppText variant="small" tone="muted">
              {t('acc_typesNote')}
            </AppText>
          </View>
          <View style={[styles.box, { borderColor: colors.line, borderRadius: layout.radius }]}>
            <AppText style={styles.rowTitle}>{t('acc_language')}</AppText>
            <LanguageSwitch />
          </View>
          {row('account-statements', t('st_title'), t('st_sub'), () => navigation.navigate('Statements'))}
          {row('account-password', t('pwc_title'), t('pwc_sub'), () => navigation.navigate('ChangePassword'))}
          {row('account-devices', t('acc_devices'), t('acc_devicesSub'), () => navigation.navigate('Devices'))}
          {row('account-privacy', t('privacyNotice'), null, () => navigation.navigate('Document', { key: 'privacy' }))}
          {row('account-mydata', t('prv_title'), t('prv_sub'), () => navigation.navigate('Privacy'))}
          {row('account-terms', t('termsAndConditions'), null, () => navigation.navigate('Document', { key: 'terms' }))}
          {row('account-contact', t('contactTitle'), null, () => navigation.navigate('Document', { key: 'contact' }))}
        </>
      ) : null}
      <Button kind="text" label={t('signOut')} onPress={logout} testID="account-signout" />
    </Screen>
  );
}

const styles = StyleSheet.create({
  name: { marginTop: 8 },
  row: { borderWidth: 1, padding: 14, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 8 },
  rowText: { flex: 1, gap: 2 },
  rowTitle: { fontWeight: '700' },
  box: { borderWidth: 1, padding: 14, marginTop: 10, gap: 6 },
});
