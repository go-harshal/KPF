import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { useAuth } from '../app/AuthProvider.js';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import Notice from '../components/Notice.js';
import Screen from '../components/Screen.js';
import TextField from '../components/TextField.js';
import { checkNewPassword } from '../auth/rules.js';
import { usePreferences } from '../i18n/LanguageProvider.js';

/**
 * Change password (D-0210). The current password is asked for, the new one twice. On success this phone stays signed in and every other
 * signed-in device is signed out by the server. Nothing typed here is kept after the screen closes.
 */
export default function ChangePasswordScreen({ navigation }) {
  const { t, reason } = usePreferences();
  const { api } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [errors, setErrors] = useState({});
  const [failure, setFailure] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const submit = async () => {
    const found = {
      current: current.length === 0 ? 'PASSWORD_REQUIRED' : null,
      next: checkNewPassword(next),
      again: next !== again ? 'PASSWORD_MISMATCH' : null,
    };
    setErrors(found);
    setFailure(null);
    if (found.current || found.next || found.again) return;
    setBusy(true);
    const res = await api.post('/customers/me/password', { currentPassword: current, newPassword: next });
    setBusy(false);
    if (res.ok) {
      setCurrent('');
      setNext('');
      setAgain('');
      setDone(true);
    } else setFailure(res.code ?? 'UNKNOWN_ERROR');
  };

  return (
    <Screen>
      <Brand />
      <Button kind="text" label={t('back')} onPress={() => navigation.goBack()} testID="pwc-top-back" />
      <AppText variant="heading">{t('pwc_title')}</AppText>
      {done ? (
        <>
          <Notice kind="success" testID="pwc-done">
            {t('pwc_done')}
          </Notice>
          <Button label={t('back')} onPress={() => navigation.goBack()} testID="pwc-back" />
        </>
      ) : (
        <>
          <AppText tone="muted" style={styles.sub}>
            {t('pwc_body')}
          </AppText>
          {failure ? <Notice kind="danger" testID="pwc-failed">{reason(failure)}</Notice> : null}
          <TextField label={t('pwc_current')} secret value={current} onChangeText={v => { setCurrent(v); setErrors(e => ({ ...e, current: null })); }} error={errors.current} autoCapitalize="none" autoCorrect={false} autoComplete="current-password" textContentType="password" maxLength={256} testID="pwc-current" />
          <TextField label={t('newPassword')} hint={t('passwordHint')} secret value={next} onChangeText={v => { setNext(v); setErrors(e => ({ ...e, next: null })); }} error={errors.next} autoCapitalize="none" autoCorrect={false} autoComplete="new-password" textContentType="newPassword" maxLength={256} testID="pwc-new" />
          <TextField label={t('passwordAgain')} secret value={again} onChangeText={v => { setAgain(v); setErrors(e => ({ ...e, again: null })); }} error={errors.again} autoCapitalize="none" autoCorrect={false} autoComplete="new-password" textContentType="newPassword" maxLength={256} testID="pwc-again" />
          <Button label={t('pwc_action')} onPress={submit} busy={busy} testID="pwc-submit" />
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  sub: { marginVertical: 12 },
});
