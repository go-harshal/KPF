import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useAuth } from '../app/AuthProvider.js';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import CheckRow from '../components/CheckRow.js';
import Notice from '../components/Notice.js';
import Screen from '../components/Screen.js';
import { useRegistration } from '../auth/RegistrationContext.js';
import { DOCUMENT_KEYS, loadDocument } from '../data/cms.js';
import { usePreferences } from '../i18n/LanguageProvider.js';

/** M05, step 3 of 3. Read the two documents, accept both, and create the account (the only call that sends the form). */
export default function ConsentScreen({ navigation }) {
  const { t, reason, language } = usePreferences();
  const { api } = useAuth();
  const { submit } = useRegistration();
  const [docs, setDocs] = useState({ terms: { status: 'loading' }, privacy: { status: 'loading' } });
  const [tick, setTick] = useState(0);
  const [terms, setTerms] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(null);

  useEffect(() => {
    let alive = true;
    setDocs({ terms: { status: 'loading' }, privacy: { status: 'loading' } });
    Promise.all([loadDocument(api, DOCUMENT_KEYS.terms), loadDocument(api, DOCUMENT_KEYS.privacy)]).then(([a, b]) => {
      if (alive) setDocs({ terms: a, privacy: b });
    });
    return () => {
      alive = false;
    };
  }, [api, tick]);

  const loading = docs.terms.status === 'loading' || docs.privacy.status === 'loading';
  const ready = docs.terms.status === 'ok' && docs.privacy.status === 'ok';
  const missing = docs.terms.status === 'missing' || docs.privacy.status === 'missing';
  const failed = docs.terms.status === 'failed' || docs.privacy.status === 'failed';
  const canCreate = ready && terms && privacy && !busy;

  const create = async () => {
    if (!canCreate) return;
    setBusy(true);
    setFailure(null);
    const res = await submit({
      termsVersion: docs.terms.version,
      privacyNoticeVersion: docs.privacy.version,
      language,
      marketingConsent: marketing,
    });
    setBusy(false);
    if (res.ok) navigation.reset({ index: 0, routes: [{ name: 'VerifyEmail' }] });
    else setFailure(res.code ?? 'UNKNOWN_ERROR');
  };

  return (
    <Screen
      footer={
        <>
          {ready && !(terms && privacy) ? (
            <AppText variant="small" tone="muted" style={styles.need}>
              {t('consentBothRequired')}
            </AppText>
          ) : null}
          <Button label={busy ? t('creatingAccount') : t('createAccount')} onPress={create} busy={busy} disabled={!canCreate} testID="consent-create" />
        </>
      }>
      <Brand />
      <Button kind="text" label={t('back')} onPress={() => navigation.goBack()} />
      <AppText variant="heading">{t('consentTitle')}</AppText>
      <AppText variant="small" tone="muted" style={styles.sub}>
        {t('consentSubtitle')} · {t('stepOf', { n: 3, total: 3 })}
      </AppText>

      {loading ? <ActivityIndicator accessibilityLabel={t('loading')} /> : null}
      {missing ? (
        <Notice kind="warning" title={t('documentUnavailableTitle')} testID="consent-missing">
          {t('documentUnavailableBody')}
        </Notice>
      ) : null}
      {failed ? (
        <>
          <Notice kind="danger" title={t('documentLoadFailed')}>
            {reason((docs.terms.code ?? docs.privacy.code) || 'UNKNOWN_ERROR')}
          </Notice>
          <Button kind="secondary" label={t('retry')} onPress={() => setTick(n => n + 1)} />
        </>
      ) : null}

      {[
        ['privacy', t('privacyNotice'), t('privacyBlurb')],
        ['terms', t('termsAndConditions'), t('termsBlurb')],
      ].map(([key, title, blurb]) => (
        <View key={key} style={styles.docRow}>
          <View style={styles.docText}>
            <AppText style={styles.docTitle}>{title}</AppText>
            <AppText variant="small" tone="muted">
              {blurb}
            </AppText>
          </View>
          <Button kind="text" label={`${t('view')} ›`} accessibilityHint={title} onPress={() => navigation.navigate('Document', { key })} />
        </View>
      ))}

      <CheckRow label={t('acceptTerms')} checked={terms} onChange={setTerms} testID="consent-terms" />
      <CheckRow label={t('acceptPrivacy')} checked={privacy} onChange={setPrivacy} testID="consent-privacy" />
      <CheckRow label={t('marketingConsent')} checked={marketing} onChange={setMarketing} />
      <AppText variant="small" tone="muted" style={styles.sub}>
        {t('consentRecorded')}
      </AppText>

      {failure ? (
        <Notice kind="danger" testID="consent-error">
          {reason(failure)}
        </Notice>
      ) : null}
      {failure === 'PIN_NOT_SERVICEABLE' ? <Button kind="secondary" label={t('consentChangeAddress')} onPress={() => navigation.goBack()} /> : null}
      {failure === 'PASSWORD_REJECTED' || failure === 'VALIDATION_ERROR' ? (
        <Button kind="secondary" label={failure === 'PASSWORD_REJECTED' ? t('consentChangePassword') : t('consentStartOver')} onPress={() => navigation.popTo('Profile')} />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  sub: { marginVertical: 8 },
  need: { marginBottom: 8, textAlign: 'center' },
  docRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, gap: 8 },
  docText: { flex: 1 },
  docTitle: { fontWeight: '600' },
});
