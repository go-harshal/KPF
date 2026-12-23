import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../app/AuthProvider.js';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import Notice from '../components/Notice.js';
import Screen from '../components/Screen.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { grievanceStatusKey, supportFailure, ticketStatusKey } from '../support/rules.js';
import { loadGrievances, loadTickets } from '../support/api.js';
import { useTheme } from '../theme/useTheme.js';
import { whenText } from './OrderScreen.js';

/**
 * M24. The customer's own help requests: support tickets and formal complaints (statutory grievances), each in its own list, with a
 * button to start a new one. Read again each time the screen comes into view. The two lists are read separately, so one failing does
 * not hide the other. A grievance shows the date it is due in words ("Reply due"); the periods are the server's settings.
 */
export default function SupportScreen({ navigation }) {
  const { t, language } = usePreferences();
  const { api } = useAuth();
  const { colors, layout } = useTheme();
  const [tickets, setTickets] = useState(null);
  const [ticketNext, setTicketNext] = useState(null);
  const [grievances, setGrievances] = useState(null);
  const [grievanceNext, setGrievanceNext] = useState(null);
  const [failure, setFailure] = useState(null);
  const generation = useRef(0);

  const load = useCallback(async () => {
    const mine = ++generation.current;
    setFailure(null);
    const [a, b] = await Promise.all([loadTickets(api), loadGrievances(api)]);
    if (mine !== generation.current) return;
    const bad = !a.ok ? a : !b.ok ? b : null;
    if (bad) setFailure(supportFailure(bad.status, bad.code, bad.errors));
    if (a.ok) {
      const p = a.page ?? a.data;
      setTickets(p.items ?? []);
      setTicketNext(p.nextCursor ?? null);
    }
    if (b.ok) {
      const p = b.page ?? b.data;
      setGrievances(p.items ?? []);
      setGrievanceNext(p.nextCursor ?? null);
    }
  }, [api]);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const more = async (kind, cursor) => {
    const res = await (kind === 'ticket' ? loadTickets(api, cursor) : loadGrievances(api, cursor));
    if (!res.ok) return setFailure(supportFailure(res.status, res.code, res.errors));
    const p = res.page ?? res.data;
    if (kind === 'ticket') {
      setTickets(prev => [...(prev ?? []), ...(p.items ?? [])]);
      setTicketNext(p.nextCursor ?? null);
    } else {
      setGrievances(prev => [...(prev ?? []), ...(p.items ?? [])]);
      setGrievanceNext(p.nextCursor ?? null);
    }
  };

  const card = { borderColor: colors.line, backgroundColor: colors.surface, borderRadius: layout.radius, minHeight: layout.minTouchTarget };
  const loading = !tickets && !grievances && !failure;
  return (
    <Screen onRefresh={load}>
      <Brand />
      <Button kind="text" label={t('back')} onPress={() => navigation.goBack()} testID="support-back" />
      <AppText variant="heading" testID="support-heading">
        {t('sup_title')}
      </AppText>
      <AppText variant="small" tone="muted">
        {t('sup_sub')}
      </AppText>
      <Button label={t('sup_new')} onPress={() => navigation.navigate('SupportForm')} testID="support-new" />
      {loading ? <ActivityIndicator accessibilityLabel={t('loading')} /> : null}
      {failure ? (
        <>
          <Notice kind="danger" testID="support-failed">
            {t(failure)}
          </Notice>
          <Button kind="secondary" label={t('retry')} onPress={load} testID="support-retry" />
        </>
      ) : null}

      {tickets ? (
        <View>
          <AppText style={styles.section}>{t('sup_tickets')}</AppText>
          {tickets.length === 0 ? <AppText testID="support-no-tickets">{t('sup_noTickets')}</AppText> : null}
          {tickets.map(x => {
            const sk = ticketStatusKey(x.status);
            const status = [sk ? t(sk) : x.status, x.stage ? x.stage[language] || x.stage.en : null].filter(Boolean).join(' · ');
            return (
              <Pressable
                key={x.id}
                testID={`ticket-${x.id}`}
                accessibilityRole="button"
                accessibilityLabel={`${x.title}. ${status}. ${whenText(x.updatedAt ?? x.createdAt)}`}
                onPress={() => navigation.navigate('Ticket', { id: x.id })}
                style={[styles.card, card]}>
                <AppText style={styles.bold}>{x.title}</AppText>
                <AppText variant="small" tone="muted">{`${status} · ${whenText(x.updatedAt ?? x.createdAt)}`}</AppText>
              </Pressable>
            );
          })}
          {ticketNext ? <Button kind="secondary" label={t('sup_more')} onPress={() => more('ticket', ticketNext)} testID="support-more-tickets" /> : null}
        </View>
      ) : null}

      {grievances ? (
        <View>
          <AppText style={styles.section}>{t('sup_grievances')}</AppText>
          {grievances.length === 0 ? <AppText testID="support-no-grievances">{t('sup_noGrievances')}</AppText> : null}
          {grievances.map(g => {
            const status = t(grievanceStatusKey(g.status));
            const due = g.dueAt ? `${t('sup_due')} ${whenText(g.dueAt)}` : '';
            return (
              <Pressable
                key={g.id}
                testID={`grievance-${g.id}`}
                accessibilityRole="button"
                accessibilityLabel={`${g.referenceNumber}. ${g.title ?? ''}. ${status}. ${due}`}
                onPress={() => navigation.navigate('Grievance', { id: g.id })}
                style={[styles.card, card]}>
                <AppText style={styles.bold}>{`${g.referenceNumber}${g.title ? ` · ${g.title}` : ''}`}</AppText>
                <AppText variant="small" tone="muted">{[status, due].filter(Boolean).join(' · ')}</AppText>
              </Pressable>
            );
          })}
          {grievanceNext ? (
            <Button kind="secondary" label={t('sup_more')} onPress={() => more('grievance', grievanceNext)} testID="support-more-grievances" />
          ) : null}
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  section: { fontWeight: '800', marginTop: 16, marginBottom: 6 },
  card: { borderWidth: 1, padding: 12, marginBottom: 8, gap: 2 },
  bold: { fontWeight: '700' },
});
