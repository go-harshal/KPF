import { useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { useAuth } from '../app/AuthProvider.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import AppText from './AppText.js';

/** One stored file of a ticket. A PDF (only the portal can add one) cannot be drawn here; the app says so. */
function Attachment({ id, number }) {
  const { t } = usePreferences();
  const { api } = useAuth();
  const [unreadable, setUnreadable] = useState(false);
  if (unreadable)
    return (
      <AppText variant="small" tone="muted" testID={`attachment-unreadable-${id}`}>
        {`${t('sup_photo')} ${number}: ${t('sup_fileNotShown')}`}
      </AppText>
    );
  return (
    <Image
      testID={`attachment-${id}`}
      source={api.assetSource(id)}
      onError={() => setUnreadable(true)}
      accessible
      accessibilityLabel={`${t('sup_photo')} ${number}`}
      style={styles.picture}
      resizeMode="contain"
    />
  );
}

export default function AttachmentList({ ids }) {
  if (!ids?.length) return null;
  return (
    <View style={styles.box}>
      {ids.map((id, i) => (
        <Attachment key={id} id={id} number={i + 1} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: 8, marginVertical: 4 },
  picture: { width: '100%', height: 200 },
});
