import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import Screen from '../components/Screen.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { useRegistration } from '../auth/RegistrationContext.js';

/** M02. Sign in or create an account. Whatever was typed into a sign-up form earlier is thrown away when this screen shows. */
export default function WelcomeScreen({ navigation }) {
  const { t } = usePreferences();
  const { clear } = useRegistration();
  useEffect(() => {
    clear();
  }, [clear]);
  return (
    <Screen>
      <Brand />
      <View style={styles.hero}>
        <AppText variant="title" style={styles.gap}>
          {t('welcomeTitle')}
        </AppText>
        <AppText tone="muted">{t('welcomeBody')}</AppText>
      </View>
      <View style={styles.actions}>
        <Button label={t('signIn')} onPress={() => navigation.navigate('Login')} testID="welcome-sign-in" />
        <Button kind="secondary" label={t('createAccount')} onPress={() => navigation.navigate('Profile')} testID="welcome-create" />
      </View>
      <View style={styles.links}>
        <Button kind="text" label={t('privacyNotice')} onPress={() => navigation.navigate('Document', { key: 'privacy' })} />
        <Button kind="text" label={t('termsAndConditions')} onPress={() => navigation.navigate('Document', { key: 'terms' })} />
        <Button kind="text" label={t('contactTitle')} onPress={() => navigation.navigate('Document', { key: 'contact' })} testID="welcome-contact" />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hero: { flex: 1, justifyContent: 'center', paddingVertical: 24 },
  gap: { marginBottom: 12 },
  actions: { gap: 12 },
  links: { flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', marginTop: 12 },
});
