import { useCallback, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../app/AuthProvider.js';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import Notice from '../components/Notice.js';
import ProfilePhoto from '../components/ProfilePhoto.js';
import Screen from '../components/Screen.js';
import TextField from '../components/TextField.js';
import { saveDetails } from '../account/api.js';
import { accountFailure, altMobileForForm, checkName, checkOwnDetails, ownDetailsBody } from '../account/rules.js';
import { loadMe } from '../cart/api.js';
import { usePreferences } from '../i18n/LanguageProvider.js';

/**
 * M25, personal details. A customer may change their own name here. The mobile number, e-mail and business name are shown but cannot
 * be changed in the app (PRD 7.5: those use the farm's controlled process). The alternate mobile and GSTIN are shown and can be
 * changed (D-0215); once given they cannot be emptied, because the server has no way to clear them. The optional additional
 * information can be written, changed and emptied (PRD 7.1, 7.5).
 */
export default function PersonalScreen({ navigation }) {
  const { t } = usePreferences();
  const { api } = useAuth();
  const [me, setMe] = useState(null);
  const [name, setName] = useState('');
  const [alt, setAlt] = useState('');
  const [gstin, setGstin] = useState('');
  const [note, setNote] = useState('');
  const [detailErrors, setDetailErrors] = useState({});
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
          setAlt(altMobileForForm(res.data.alternateMobile));
          setGstin(res.data.gstin ?? '');
          setNote(res.data.additionalInformation ?? '');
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
    const detailBad = checkOwnDetails({ alternateMobile: alt, gstin }, me ?? {});
    setError(bad);
    setDetailErrors(detailBad);
    setSaved(false);
    if (bad || Object.keys(detailBad).length > 0) return;
    setBusy(true);
    setProblem(null);
    const res = await saveDetails(api, ownDetailsBody({ fullName: name.trim().replace(/\s+/g, ' '), alternateMobile: alt, gstin, note }, me ?? {}));
    setBusy(false);
    if (res.ok) {
      setMe(res.data);
      setName(res.data.fullName);
      setAlt(altMobileForForm(res.data.alternateMobile));
      setGstin(res.data.gstin ?? '');
      setNote(res.data.additionalInformation ?? '');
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
          <TextField testID="personal-alt" label={t('alternateMobile')} optional prefix={t('mobilePrefix')} value={alt} onChangeText={v => { setAlt(v.replace(/[^0-9]/g, '')); setSaved(false); setDetailErrors(e => ({ ...e, alternateMobile: null })); }} error={detailErrors.alternateMobile ?? undefined} keyboardType="number-pad" maxLength={10} />
          <TextField testID="personal-gstin" label={t('gstin')} optional value={gstin} onChangeText={v => { setGstin(v.toUpperCase()); setSaved(false); setDetailErrors(e => ({ ...e, gstin: null })); }} error={detailErrors.gstin ?? undefined} autoCapitalize="characters" autoCorrect={false} maxLength={15} />
          <TextField testID="personal-note" label={t('acc_note')} optional value={note} onChangeText={v => { setNote(v); setSaved(false); }} multiline maxLength={1000} />
          <ProfilePhoto assetId={me.profileImageAssetId} onSaved={setMe} />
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
