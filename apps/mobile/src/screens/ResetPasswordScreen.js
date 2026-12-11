import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useAuth } from '../app/AuthProvider.js';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import Notice from '../components/Notice.js';
import Screen from '../components/Screen.js';
import TextField from '../components/TextField.js';
import { checkNewPassword, tokenFromPaste } from '../auth/rules.js';
import { usePreferences } from '../i18n/LanguageProvider.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Password reset: ask for a link by email, then paste the link (or code) with the new password. The answer to "send link" never says if the email has an account. */
export default function ResetPasswordScreen({ navigation }) {
  const { t, reason } = usePreferences();
  const { api } = useAuth();
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState(null);
  const [sent, setSent] = useState(false);
  const [pasted, setPasted] = useState('');
  const [pasteError, setPasteError] = useState(null);
  const [newPassword, setNewPassword] = useState('');
  const [passwordError, setPasswordError] = useState(null);
  const [failure, setFailure] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const send = async () => {
    if (!EMAIL.test(email.trim())) {
      setEmailError('EMAIL_NOT_VALID');
      return;
    }
    setEmailError(null);
    setFailure(null);
    setBusy(true);
    const res = await api.post('/auth/password/forgot', { email: email.trim() });
    setBusy(false);
    if (res.ok) setSent(true);
    else setFailure(res.code ?? 'UNKNOWN_ERROR');
  };

  const reset = async () => {
    const token = tokenFromPaste(pasted);
    const pwError = checkNewPassword(newPassword);
    setPasteError(token ? null : 'verifyNotValidPaste');
    setPasswordError(pwError);
    setFailure(null);
    if (!token || pwError) return;
    setBusy(true);
    const res = await api.post('/auth/password/reset', { token, newPassword });
    setBusy(false);
    if (res.ok) setDone(true);
    else setFailure(res.code ?? 'UNKNOWN_ERROR');
  };

  if (done) {
    return (
      <Screen>
        <Brand />
        <Notice kind="success" title={t('resetTitle')} testID="reset-done">
          {t('resetDone')}
        </Notice>
        <Button label={t('resetBackToSignIn')} onPress={() => navigation.popTo('Login')} />
      </Screen>
    );
  }
  return (
    <Screen>
      <Brand />
      <Button kind="text" label={t('back')} onPress={() => navigation.goBack()} />
      <AppText variant="heading">{t('resetTitle')}</AppText>
      <AppText tone="muted" style={styles.sub}>
        {t('resetBody')}
      </AppText>
      {failure ? <Notice kind="danger">{reason(failure)}</Notice> : null}
      <TextField label={t('emailAddress')} value={email} onChangeText={v => { setEmail(v); setEmailError(null); }} error={emailError} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoComplete="email" testID="reset-email" />
      <Button kind={sent ? 'secondary' : 'primary'} label={t('resetSend')} onPress={send} busy={busy} testID="reset-send" />
      {sent ? (
        <View style={styles.sent}>
          <Notice kind="success">{t('resetSent')}</Notice>
        </View>
      ) : null}

      <View style={styles.have}>
        <AppText style={styles.bold}>{t('resetHaveLink')}</AppText>
        <TextField label={t('resetLinkLabel')} value={pasted} onChangeText={v => { setPasted(v); setPasteError(null); }} error={pasteError} autoCapitalize="none" autoCorrect={false} testID="reset-paste" />
        <TextField label={t('newPassword')} hint={t('passwordHint')} secret value={newPassword} onChangeText={v => { setNewPassword(v); setPasswordError(null); }} error={passwordError} autoCapitalize="none" autoCorrect={false} autoComplete="new-password" textContentType="newPassword" maxLength={256} testID="reset-password" />
        <Button kind="secondary" label={t('resetAction')} onPress={reset} busy={busy} testID="reset-submit" />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  sub: { marginVertical: 12 },
  sent: { marginTop: 12 },
  have: { marginTop: 24 },
  bold: { fontWeight: '700', marginBottom: 8 },
});
