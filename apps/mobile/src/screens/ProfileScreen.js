import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import ChoiceGroup from '../components/ChoiceGroup.js';
import Notice from '../components/Notice.js';
import Screen from '../components/Screen.js';
import TextField from '../components/TextField.js';
import { useRegistration } from '../auth/RegistrationContext.js';
import { CUSTOMER_TYPES, checkProfile, formatMobileInput } from '../auth/rules.js';
import { usePreferences } from '../i18n/LanguageProvider.js';

/** M03, step 1 of 3. Personal and business details, and the password. Nothing is sent yet. */
export default function ProfileScreen({ navigation }) {
  const { t } = usePreferences();
  const { profile, setProfile } = useRegistration();
  const [errors, setErrors] = useState({});
  const set = key => value => {
    setProfile(p => ({ ...p, [key]: value }));
    if (errors[key]) setErrors(e => ({ ...e, [key]: undefined }));
  };

  const next = () => {
    const found = checkProfile(profile);
    setErrors(found);
    if (Object.keys(found).length === 0) navigation.navigate('Address');
  };

  return (
    <Screen
      footer={<Button label={t('continue')} onPress={next} testID="profile-continue" />}>
      <Brand />
      <AppText variant="heading">{t('profileTitle')}</AppText>
      <AppText variant="small" tone="muted" style={styles.sub}>
        {t('profileSubtitle')} · {t('stepOf', { n: 1, total: 3 })}
      </AppText>
      {Object.keys(errors).some(k => errors[k]) ? <Notice kind="danger">{t('fixFields')}</Notice> : null}

      <TextField label={t('fullName')} value={profile.fullName} onChangeText={set('fullName')} error={errors.fullName} autoComplete="name" textContentType="name" autoCapitalize="words" maxLength={120} testID="profile-name" />
      <TextField label={t('mobileNumber')} prefix={t('mobilePrefix')} hint={t('mobileHint')} value={profile.mobile} onChangeText={v => set('mobile')(formatMobileInput(v))} error={errors.mobile} keyboardType="number-pad" autoComplete="tel" textContentType="telephoneNumber" maxLength={11} testID="profile-mobile" />
      <TextField label={t('emailAddress')} value={profile.email} onChangeText={set('email')} error={errors.email} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email" textContentType="emailAddress" maxLength={254} testID="profile-email" />
      <TextField label={t('businessName')} value={profile.businessName} onChangeText={set('businessName')} error={errors.businessName} autoCapitalize="words" maxLength={150} testID="profile-business" />
      <ChoiceGroup label={t('customerType')} hint={t('typeHelp')} options={CUSTOMER_TYPES.map(value => ({ value, label: t(`type_${value}`) }))} value={profile.customerType} onChange={set('customerType')} error={errors.customerType} />
      <TextField label={t('alternateMobile')} optional prefix={t('mobilePrefix')} value={profile.alternateMobile} onChangeText={v => set('alternateMobile')(formatMobileInput(v))} error={errors.alternateMobile} keyboardType="number-pad" maxLength={11} testID="profile-alt-mobile" />
      <TextField label={t('gstin')} optional value={profile.gstin} onChangeText={v => set('gstin')(v.toUpperCase())} error={errors.gstin} autoCapitalize="characters" autoCorrect={false} maxLength={15} testID="profile-gstin" />
      <View style={styles.gap} />
      <TextField label={t('password')} hint={t('passwordHint')} secret value={profile.password} onChangeText={set('password')} error={errors.password} autoCapitalize="none" autoCorrect={false} autoComplete="new-password" textContentType="newPassword" maxLength={256} testID="profile-password" />
      <TextField label={t('passwordAgain')} secret value={profile.passwordAgain} onChangeText={set('passwordAgain')} error={errors.passwordAgain} autoCapitalize="none" autoCorrect={false} autoComplete="off" maxLength={256} testID="profile-password-again" />
    </Screen>
  );
}

const styles = StyleSheet.create({
  sub: { marginBottom: 16 },
  gap: { height: 8 },
});
