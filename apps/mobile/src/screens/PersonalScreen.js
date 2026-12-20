import { useCallback, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../app/AuthProvider.js';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import Notice from '../components/Notice.js';
import Screen from '../components/Screen.js';
import TextField from '../components/TextField.js';
import { saveName } from '../account/api.js';
import { accountFailure, checkName } from '../account/rules.js';
import { loadMe } from '../cart/api.js';
import { usePreferences } from '../i18n/LanguageProvider.js';

/**
 * M25, personal details. A customer may change their own name here. The mobile number, e-mail and business name are shown but cannot
 * be changed in the app (PRD 7.5: those use the farm's controlled process). Alternate mobile, GSTIN and the extra note are not shown
 * because the server does not send them back, so they are left out rather than shown blank.
 */
export default function PersonalScreen({ navigation }) {
  const { t } = usePreferences();
  const { api } = useAuth();
  const [me, setMe] = useState(null);
  const [name, setName] = useState('');
  const [error, setError] = useState(null);
  const [problem, setProblem] = useState(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      loadMe(api).then(res => {
        if (!alive) return;
        if (res.ok) {
          setMe(res.data);
          setName(res.data.fullName);
        } else setProblem(accountFailure(res.status, res.code));
      });
      return () => {
        alive = false;
      };
    }, [api]),
  );

  const save = async () => {
    if (busy) return;
    const bad = checkName(name);
    setError(bad);
    setSaved(false);
    if (bad) return;
    setBusy(true);
    setProblem(null);
    const res = await saveName(api, name.trim().replace(/\s+/g, ' '));
    setBusy(false);
    if (res.ok) {
      setMe(res.data);
      setName(res.data.fullName);
      setSaved(true);
    } else setProblem(accountFailure(res.status, res.code));
  };

  const fixed = [
    [t('mobileNumber'), me?.mobileMasked],
    [t('emailAddress'), me?.email],
    [t('businessName'), me?.businessName],
  ].filter(([, v]) => v);

  return (
    <Screen footer={<Button label={t('acc_save')} onPress={save} busy={busy} disabled={!me} testID="personal-save" />}>
      <Brand />
      <Button kind="text" label={t('back')} onPress={() => navigation.goBack()} testID="personal-back" />
      <AppText variant="heading">{t('acc_personal')}</AppText>
      {!me && !problem ? <ActivityIndicator accessibilityLabel={t('loading')} /> : null}
      {problem ? (
        <Notice kind="danger" testID="personal-problem">
          {t(`acc_err_${problem}`)}
        </Notice>
      ) : null}
      {saved ? (
        <Notice kind="success" testID="personal-saved">
          {t('acc_saved')}
        </Notice>
      ) : null}
      {me ? (
        <>
          <TextField testID="personal-name" label={t('fullName')} value={name} onChangeText={v => { setName(v); setSaved(false); setError(null); }} error={error ?? undefined} maxLength={120} autoComplete="name" />
          {fixed.map(([label, value]) => (
            <View key={label} style={styles.fixed}>
              <AppText variant="small" tone="muted">
                {label}
              </AppText>
              <AppText>{value}</AppText>
            </View>
          ))}
          <AppText variant="small" tone="muted" testID="personal-locked">
            {t('acc_lockedNote')}
          </AppText>
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({ fixed: { marginTop: 8 } });
