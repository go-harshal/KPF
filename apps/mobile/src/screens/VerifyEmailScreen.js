import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useAuth } from '../app/AuthProvider.js';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import Notice from '../components/Notice.js';
import Screen from '../components/Screen.js';
import TextField from '../components/TextField.js';
import { useRegistration } from '../auth/RegistrationContext.js';
import { maskEmail, tokenFromPaste } from '../auth/rules.js';
import { usePreferences } from '../i18n/LanguageProvider.js';

const RESEND_WAIT_MS = 30000;

/**
 * M06. "Check your email". The link in the email points to a web address, and the app cannot open it yet (no domain exists), so the
 * person can paste the link, or just its code, here. The wording never says whether an account exists for the address.
 */
export default function VerifyEmailScreen({ navigation, route }) {
  const { t, reason } = usePreferences();
  const { api } = useAuth();
  const { registeredEmail } = useRegistration();
  const email = route.params?.email || registeredEmail;
  const [pasted, setPasted] = useState('');
  const [pasteError, setPasteError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null); // { kind, text }
  const [verified, setVerified] = useState(false);
  const [waiting, setWaiting] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);

  const resend = async () => {
    if (!email || waiting) return;
    setBusy(true);
    const res = await api.post('/auth/email/resend', { email });
    setBusy(false);
    if (res.ok) setNotice({ kind: 'success', text: t('resendDone') });
    else setNotice({ kind: 'danger', text: res.status === 429 ? t('resendWait') : reason(res.code) });
    setWaiting(true);
    timer.current = setTimeout(() => setWaiting(false), RESEND_WAIT_MS);
  };

  const verify = async () => {
    const token = tokenFromPaste(pasted);
    if (!token) {
      setPasteError('verifyNotValidPaste');
      return;
    }
    setPasteError(null);
    setBusy(true);
    const res = await api.post('/auth/email/verify', { token });
    setBusy(false);
    if (res.ok) {
      setVerified(true);
      setNotice(null);
    } else setNotice({ kind: 'danger', text: reason(res.code) });
  };

  return (
    <Screen>
      <Brand />
      {verified ? (
        <View>
          <Notice kind="success" title={t('verifyTitle')} testID="verify-done">
            {t('verifyDone')}
          </Notice>
          <Button label={t('verifyGoSignIn')} onPress={() => navigation.reset({ index: 0, routes: [{ name: 'Login' }] })} testID="verify-go-login" />
        </View>
      ) : (
        <>
          <AppText variant="heading">{t('verifyTitle')}</AppText>
          {email ? (
            <View style={styles.block}>
              <AppText tone="muted">{t('verifyBody')}</AppText>
              <AppText style={styles.email}>{maskEmail(email)}</AppText>
            </View>
          ) : null}
          <AppText variant="small" tone="muted" style={styles.block}>
            {t('verifyExpire')}
          </AppText>
          {notice ? <Notice kind={notice.kind}>{notice.text}</Notice> : null}
          {email ? <Button kind="secondary" label={t('resendLink')} onPress={resend} busy={busy} disabled={waiting} testID="verify-resend" /> : null}

          <View style={styles.paste}>
            <AppText style={styles.heading}>{t('verifyPasteTitle')}</AppText>
            <AppText variant="small" tone="muted" style={styles.block}>
              {t('verifyPasteBody')}
            </AppText>
            <TextField label={t('verifyPasteLabel')} value={pasted} onChangeText={v => { setPasted(v); setPasteError(null); }} error={pasteError} autoCapitalize="none" autoCorrect={false} testID="verify-paste" />
            <Button label={t('verifyAction')} onPress={verify} busy={busy} testID="verify-submit" />
          </View>
          <Button kind="text" label={t('verifyGoSignIn')} onPress={() => navigation.reset({ index: 0, routes: [{ name: 'Login' }] })} />
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  block: { marginVertical: 8 },
  email: { fontWeight: '700' },
  paste: { marginTop: 24 },
  heading: { fontWeight: '700' },
});
