import { useEffect, useState } from 'react';
import { ActivityIndicator } from 'react-native';
import { useAuth } from '../app/AuthProvider.js';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import Notice from '../components/Notice.js';
import Screen from '../components/Screen.js';
import { documentText, loadDocument } from '../data/cms.js';
import { usePreferences } from '../i18n/LanguageProvider.js';

/** The Privacy Notice or the Terms, as the server publishes them. Nothing is shown that the server did not publish. */
export default function DocumentScreen({ navigation, route }) {
  const { t, reason, language } = usePreferences();
  const { api } = useAuth();
  const key = route.params?.key === 'terms' ? 'terms' : 'privacy';
  const [doc, setDoc] = useState({ status: 'loading' });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    setDoc({ status: 'loading' });
    loadDocument(api, key).then(d => alive && setDoc(d));
    return () => {
      alive = false;
    };
  }, [api, key, tick]);

  const title = key === 'terms' ? t('termsAndConditions') : t('privacyNotice');
  return (
    <Screen>
      <Brand />
      <Button kind="text" label={t('back')} onPress={() => navigation.goBack()} />
      <AppText variant="heading">{title}</AppText>
      {doc.status === 'loading' ? <ActivityIndicator accessibilityLabel={t('loading')} /> : null}
      {doc.status === 'missing' ? (
        <Notice kind="warning" title={t('documentUnavailableTitle')}>
          {t('documentUnavailableBody')}
        </Notice>
      ) : null}
      {doc.status === 'failed' ? (
        <>
          <Notice kind="danger" title={t('documentLoadFailed')}>
            {reason(doc.code)}
          </Notice>
          <Button label={t('retry')} onPress={() => setTick(n => n + 1)} />
        </>
      ) : null}
      {doc.status === 'ok' ? (
        <>
          <AppText variant="caption" tone="muted">
            {t('documentVersion', { version: doc.version })}
          </AppText>
          <AppText selectable>{documentText(doc.content, language)}</AppText>
        </>
      ) : null}
    </Screen>
  );
}
