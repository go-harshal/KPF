import { useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet } from 'react-native';
import { useAuth } from '../app/AuthProvider.js';
import { chatLink, loadContact } from '../data/contact.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { useTheme } from '../theme/useTheme.js';
import AppText from './AppText.js';

/**
 * The WhatsApp click-to-chat button at the top of the screens (PRD 17.4). The farm sets the number in the management portal; until
 * then there is no button. It says "WhatsApp" in words: the WhatsApp logo is not included in the app.
 */
export default function WhatsAppButton() {
  const { t, language } = usePreferences();
  const { api } = useAuth();
  const { colors, layout } = useTheme();
  const [contact, setContact] = useState(null);

  useEffect(() => {
    let alive = true;
    loadContact(api).then(c => alive && setContact(c));
    return () => {
      alive = false;
    };
  }, [api]);

  if (!contact) return null;
  return (
    <Pressable
      testID="whatsapp"
      accessibilityRole="button"
      accessibilityLabel={t('whatsappLabel')}
      onPress={() => Linking.openURL(chatLink(contact, language)).catch(() => {})}
      style={[styles.button, { minHeight: layout.minTouchTarget, borderColor: colors.line, borderRadius: layout.radius }]}>
      <AppText variant="small" style={{ color: colors.primary, fontWeight: '600' }}>
        WhatsApp
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { justifyContent: 'center', borderWidth: 1.5, paddingHorizontal: 10 },
});
