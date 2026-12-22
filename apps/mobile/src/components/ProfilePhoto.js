import { useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { saveDetails } from '../account/api.js';
import { accountFailure } from '../account/rules.js';
import { useAuth } from '../app/AuthProvider.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { pickPhotos, uploadPhoto } from '../support/attachments.js';
import AppText from './AppText.js';
import Button from './Button.js';
import Notice from './Notice.js';

/**
 * The optional profile photograph (PRD 7.1; D-0294). It is saved on its own, as soon as it is picked or removed. The server removes
 * any location or camera data from the picture and shows it only to the person who owns it.
 */
export default function ProfilePhoto({ assetId, onSaved }) {
  const { t } = usePreferences();
  const { api } = useAuth();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);

  const keep = async id => {
    const res = await saveDetails(api, { profileImageAssetId: id });
    if (res.ok) onSaved(res.data);
    else setProblem(`acc_err_${accountFailure(res.status, res.code)}`);
  };
  const run = async work => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    await work();
    setBusy(false);
  };
  const choose = () =>
    run(async () => {
      const picked = await pickPhotos(1);
      if (picked.cancelled) return;
      if (picked.error) return setProblem(picked.error);
      const sent = await uploadPhoto(api, picked.photos[0], 'profile', 'PROFILE_IMAGE');
      if (!sent.ok) return setProblem(sent.key);
      await keep(sent.assetId);
    });

  return (
    <View style={styles.box}>
      <AppText variant="small" tone="muted">
        {t('acc_photo')}
      </AppText>
      {assetId ? (
        <Image testID="personal-photo" source={api.assetSource(assetId)} accessible accessibilityLabel={t('acc_photo')} style={styles.image} />
      ) : null}
      {problem ? (
        <Notice kind="danger" testID="personal-photo-problem">
          {t(problem)}
        </Notice>
      ) : null}
      <Button kind="secondary" label={t(assetId ? 'acc_photo_change' : 'acc_photo_choose')} onPress={choose} busy={busy} testID="personal-photo-choose" />
      {assetId ? <Button kind="text" label={t('acc_photo_remove')} onPress={() => run(() => keep(''))} testID="personal-photo-remove" /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { marginTop: 8, gap: 8 },
  image: { width: 96, height: 96, borderRadius: 48 },
});
