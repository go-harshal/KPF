import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../app/AuthProvider.js';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import Notice from '../components/Notice.js';
import Screen from '../components/Screen.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { grievanceStatusKey, supportFailure } from '../support/rules.js';
import { loadGrievance } from '../support/api.js';
import { whenText } from './OrderScreen.js';

/**
 * One formal complaint (statutory grievance): its reference number, status, when it was acknowledged, the date the next step is due, the
 * date the complaint copy was issued and the resolution once there is one. It is read only: the customer cannot edit or reply to a
 * grievance (the contract has no such operation). The periods and the complaint-copy rule are the server's settings, which counsel confirms.
 */
export default function GrievanceScreen({ route, navigation }) {
  const { t } = usePreferences();
  const { api } = useAuth();
  const id = route.params.id;
  const [g, setG] = useState(null);
  const [failure, setFailure] = useState(null);
  const generation = useRef(0);

  const load = useCallback(async () => {
    const mine = ++generation.current;
    setFailure(null);
    const res = await loadGrievance(api, id);
    if (mine !== generation.current) return;
    if (!res.ok) return setFailure(supportFailure(res.status, res.code, res.errors));
    setG(res.data);
  }, [api, id]);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const row = (label, value, testID) =>
    value ? (
      <AppText testID={testID} accessibilityLabel={`${label}: ${value}`}>{`${label}: ${value}`}</AppText>
    ) : null;
  return (
    <Screen>
      <Brand />
      <Button kind="text" label={t('back')} onPress={() => navigation.goBack()} testID="grievance-back" />
      {!g && !failure ? <ActivityIndicator accessibilityLabel={t('loading')} /> : null}
      {failure ? (
        <>
          <Notice kind="danger" testID="grievance-failed">
            {t(failure)}
          </Notice>
          <Button kind="secondary" label={t('retry')} onPress={load} testID="grievance-retry" />
        </>
      ) : null}
      {route.params.justFiled && g ? (
        <Notice kind="success" testID="grievance-filed">
          {t('sup_grievanceFiled', { ref: g.referenceNumber })}
        </Notice>
      ) : null}
      {g ? (
        <>
          <AppText variant="heading" testID="grievance-ref">
            {g.referenceNumber}
          </AppText>
          {g.title ? <AppText>{g.title}</AppText> : null}
          {row(t('sup_status'), t(grievanceStatusKey(g.status)), 'grievance-status')}
          {row(t('sup_filedOn'), g.createdAt ? whenText(g.createdAt) : '', 'grievance-created')}
          {row(t('sup_acknowledgedOn'), g.acknowledgedAt ? whenText(g.acknowledgedAt) : '', 'grievance-acknowledged')}
          {row(t('sup_due'), g.dueAt ? whenText(g.dueAt) : '', 'grievance-due')}
          {row(t('sup_copyOn'), g.complaintCopyIssuedAt ? whenText(g.complaintCopyIssuedAt) : '', 'grievance-copy')}
          {row(t('sup_resolvedOn'), g.resolvedAt ? whenText(g.resolvedAt) : '', 'grievance-resolved')}
          {g.description ? <AppText>{g.description}</AppText> : null}
          {g.resolution ? (
            <Notice kind="success" testID="grievance-resolution">
              {`${t('sup_resolution')}: ${g.resolution}`}
            </Notice>
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}
