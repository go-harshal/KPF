import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useAuth } from '../app/AuthProvider.js';
import AppText from '../components/AppText.js';
import AccountPopup from '../components/AccountPopup.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import Notice from '../components/Notice.js';
import Screen from '../components/Screen.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { useTheme } from '../theme/useTheme.js';

const VARIANTS = {
  PENDING_APPROVAL: { head: 'pendingHeading', badge: 'pendingBadge', body: 'pendingBody', kind: 'warning' },
  REJECTED: { head: 'rejectedHeading', badge: 'rejectedBadge', body: 'rejectedBody', kind: 'danger' },
  SUSPENDED: { head: 'suspendedHeading', badge: 'suspendedBadge', body: 'suspendedBody', kind: 'danger' },
  ACTIVE: { head: 'statusActive', badge: null, body: 'activeBody', kind: 'success' },
};

/**
 * M07. The only screen a signed-in customer can reach until a manager approves the account (nothing of the catalogue, prices or
 * ordering is shown). Also the stop for rejected and suspended accounts. An ACTIVE account sees a plain note, because the ordering
 * screens are not built into this version of the app.
 */
export default function StatusScreen({ navigation }) {
  const { t, reason } = usePreferences();
  const { state, api, logout, refreshSession } = useAuth();
  const { colors } = useTheme();
  const [profile, setProfile] = useState(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);
  const status = state.user?.status;
  // A suspended customer is told in a popup each time this screen opens, and again if the status turns to suspended while it is open.
  const [popupFor, setPopupFor] = useState(null);
  const popupOpen = status === 'SUSPENDED' && popupFor !== 'SUSPENDED';
  const variant = VARIANTS[status] ?? VARIANTS.PENDING_APPROVAL;

  const load = useCallback(async () => {
    setBusy(true);
    setError(null);
    const res = await api.get('/customers/me', { auth: 'required' });
    setBusy(false);
    if (res.ok) setProfile(res.data);
    else setError(res.code ?? 'UNKNOWN_ERROR');
    return res;
  }, [api]);

  useEffect(() => {
    load();
  }, [load]);

  const refresh = async () => {
    setMessage(null);
    const before = status;
    const ok = await refreshSession(); // returns the session's newest status through the app state
    const res = await load();
    if (ok && res.ok && res.data.status === 'PENDING_APPROVAL' && before === 'PENDING_APPROVAL') setMessage(t('statusStillPending'));
  };

  const pin = profile?.addresses?.[0]?.pinCode;
  const types = (profile?.requestedCustomerTypes ?? []).map(x => t(`type_${x}`)).join(', ');
  const rows = [
    [t('detailName'), profile?.fullName ?? state.user?.fullName],
    [t('detailEmail'), profile?.email ?? state.user?.email],
    [t('detailType'), types],
    [t('detailPin'), pin],
  ].filter(([, v]) => v);

  return (
    <Screen
      footer={
        <View style={styles.actions}>
          {status === 'ACTIVE' ? <Button label={t('cat_open')} onPress={() => navigation.navigate('Catalogue')} testID="status-open-catalogue" /> : null}
          {status !== 'ACTIVE' ? <Button kind="secondary" label={t('pwc_title')} onPress={() => navigation.navigate('ChangePassword')} testID="status-change-password" /> : null}
          <Button kind="secondary" label={t('prv_title')} onPress={() => navigation.navigate('Privacy')} testID="status-privacy" />
          <Button kind="secondary" label={t('refreshStatus')} onPress={refresh} busy={busy} testID="status-refresh" />
          <Button kind="text" label={t('signOut')} onPress={logout} testID="status-sign-out" />
        </View>
      }>
      <AccountPopup
        visible={popupOpen}
        heading={t('suspendedHeading')}
        body={t('suspendedPopupBody')}
        closeLabel={t('popupClose')}
        onClose={() => setPopupFor('SUSPENDED')}
        testID="suspended-popup"
      />
      <Brand />
      <AppText variant="small" tone="muted">
        {t('statusTitle')}
      </AppText>
      <AppText variant="heading" style={styles.head} testID="status-heading">
        {t(variant.head)}
      </AppText>
      {variant.badge ? (
        <View style={[styles.badge, { borderColor: colors[variant.kind] }]}>
          <AppText variant="caption" style={{ color: colors[variant.kind], fontWeight: '700' }}>
            {t(variant.badge)}
          </AppText>
        </View>
      ) : null}
      <AppText style={styles.body}>{t(variant.body)}</AppText>
      {status === 'REJECTED' && profile?.rejectionReason ? (
        <Notice kind="danger" title={t('rejectionReasonLabel')}>
          {profile.rejectionReason}
        </Notice>
      ) : null}
      {message ? <Notice kind="info">{message}</Notice> : null}
      {error ? <Notice kind="danger">{reason(error)}</Notice> : null}

      <AppText variant="caption" tone="muted" style={styles.section}>
        {t('profileDetails')}
      </AppText>
      {busy && !profile ? <ActivityIndicator color={colors.primary} /> : null}
      {rows.map(([label, value]) => (
        <View key={label} style={[styles.row, { borderBottomColor: colors.line }]}>
          <AppText tone="muted" style={styles.label}>
            {label}
          </AppText>
          <AppText style={styles.value}>{value}</AppText>
        </View>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { marginTop: 4, marginBottom: 12 },
  badge: { alignSelf: 'flex-start', borderWidth: 1.5, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 2, marginBottom: 12 },
  body: { marginBottom: 16 },
  section: { marginTop: 16, marginBottom: 4, letterSpacing: 0.5 },
  row: { flexDirection: 'row', paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, gap: 12 },
  label: { width: 110 },
  value: { flex: 1, fontWeight: '600' },
  actions: { gap: 4 },
});
