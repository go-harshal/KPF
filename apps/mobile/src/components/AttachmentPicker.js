import { useRef, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { useAuth } from '../app/AuthProvider.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { MAX_FILES, pickPhotos, uploadPhoto } from '../support/attachments.js';
import AppText from './AppText.js';
import Button from './Button.js';
import Notice from './Notice.js';

/** `files` is [{ id, uri }]; `onChange` gets the new list. `onBusy` tells the form to wait while a photo is being sent. */
export default function AttachmentPicker({ files, onChange, onBusy, testID = 'attach' }) {
  const { t } = usePreferences();
  const { api } = useAuth();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const running = useRef(false);

  const add = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    onBusy(true);
    setProblem(null);
    const picked = await pickPhotos(MAX_FILES - files.length);
    if (picked.error) setProblem(picked.error);
    let list = files;
    for (const photo of picked.photos ?? []) {
      const out = await uploadPhoto(api, photo, `photo-${list.length + 1}`);
      if (!out.ok) {
        setProblem(out.key);
        break;
      }
      list = [...list, { id: out.assetId, uri: photo.uri }];
      onChange(list);
    }
    running.current = false;
    setBusy(false);
    onBusy(false);
  };

  return (
    <View style={styles.box}>
      {files.map((f, i) => (
        <View key={f.id} style={styles.row} testID={`${testID}-file-${i}`}>
          <Image source={{ uri: f.uri }} style={styles.thumb} accessible accessibilityLabel={`${t('sup_photo')} ${i + 1}`} />
          <Button
            kind="text"
            label={`${t('sup_removePhoto')} ${i + 1}`}
            disabled={busy}
            onPress={() => onChange(files.filter(x => x.id !== f.id))}
            testID={`${testID}-remove-${i}`}
          />
        </View>
      ))}
      {files.length < MAX_FILES ? <Button kind="secondary" label={t('sup_addPhoto')} onPress={add} busy={busy} testID={`${testID}-add`} /> : null}
      <AppText variant="small" tone="muted">
        {t('sup_photoHelp')}
      </AppText>
      {problem ? (
        <Notice kind="danger" testID={`${testID}-problem`}>
          {t(problem)}
        </Notice>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: 8, marginVertical: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  thumb: { width: 64, height: 64, borderRadius: 6 },
});
