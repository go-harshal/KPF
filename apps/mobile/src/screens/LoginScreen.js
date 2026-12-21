import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useAuth } from '../app/AuthProvider.js';
import AppText from '../components/AppText.js';
import AccountPopup from '../components/AccountPopup.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import Notice from '../components/Notice.js';
import Screen from '../components/Screen.js';
import TextField from '../components/TextField.js';
import { checkLogin, normalizeIdentifier } from '../auth/rules.js';
import { usePreferences } from '../i18n/LanguageProvider.js';

/** M08. Email (or mobile number) and password. A wrong answer is always the same plain message: the server does not say which part was wrong. */
export default function LoginScreen({ navigation }) {
  const { t, reason } = usePreferences();
  const { login } = useAuth();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState({});
  const [failure, setFailure] = useState(null);
  const [busy, setBusy] = useState(false);
  const [popup, setPopup] = useState(false);

  const submit = async () => {
    const found = checkLogin({ identifier, password });
    setErrors(found);
    setFailure(null);
    if (Object.keys(found).length) return;
    setBusy(true);
    const res = await login({ identifier: normalizeIdentifier(identifier), password });
    setBusy(false);
    if (!res.ok) {
      setFailure(res.code ?? 'UNKNOWN_ERROR');
      if (res.code === 'ACCOUNT_DEACTIVATED') setPopup(true);
    }
    // On success the session changes and the navigator replaces this screen; nothing else to do here.
  };

  const typedEmail = identifier.includes('@') ? identifier.trim() : '';
  return (
    <Screen>
      <AccountPopup
        visible={popup}
        heading={t('deactivatedHeading')}
        body={t('deactivatedBody')}
        closeLabel={t('popupClose')}
        onClose={() => setPopup(false)}
        testID="deactivated-popup"
      />
      <Brand />
      <Button kind="text" label={t('back')} onPress={() => navigation.goBack()} />
      <AppText variant="heading">{t('signInTitle')}</AppText>
      <AppText variant="small" tone="muted" style={styles.sub}>
        {t('signInSubtitle')}
      </AppText>
      {failure ? (
        <Notice kind="danger" testID="login-error">
          {reason(failure)}
        </Notice>
      ) : null}
      <TextField label={t('identifier')} value={identifier} onChangeText={setIdentifier} error={errors.identifier} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="username" textContentType="username" testID="login-identifier" />
      <TextField label={t('password')} secret value={password} onChangeText={setPassword} error={errors.password} autoCapitalize="none" autoCorrect={false} autoComplete="current-password" textContentType="password" testID="login-password" />
      <Button label={busy ? t('signingIn') : t('signIn')} onPress={submit} busy={busy} testID="login-submit" />
      <Button kind="text" label={t('forgotPassword')} onPress={() => navigation.navigate('ResetPassword')} />
      {failure === 'INVALID_CREDENTIALS' ? (
        <View style={styles.hint}>
          <AppText variant="small" tone="muted">
            {t('loginUnverifiedHint')}
          </AppText>
          <Button kind="text" label={t('verifyEmailFirst')} onPress={() => navigation.navigate('VerifyEmail', { email: typedEmail })} />
        </View>
      ) : null}
      <View style={styles.footer}>
        <AppText tone="muted">{t('newHere')}</AppText>
        <Button kind="secondary" label={t('createAccount')} onPress={() => navigation.navigate('Profile')} />
        <AppText variant="caption" tone="muted" style={styles.note}>
          {t('emailPasswordNote')}
        </AppText>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  sub: { marginBottom: 16 },
  hint: { marginTop: 4 },
  footer: { marginTop: 24, gap: 8 },
  note: { textAlign: 'center' },
});
