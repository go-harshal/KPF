import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../app/AuthProvider.js';
import AppText from '../components/AppText.js';
import AttachmentList from '../components/AttachmentList.js';
import AttachmentPicker from '../components/AttachmentPicker.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import Notice from '../components/Notice.js';
import Screen from '../components/Screen.js';
import TextField from '../components/TextField.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { isOpenTicket, supportFailure, ticketStatusKey } from '../support/rules.js';
import { loadThread, reopenTicket, sendMessage } from '../support/api.js';
import { useTheme } from '../theme/useTheme.js';
import { whenText } from './OrderScreen.js';

/**
 * One support ticket: what was asked, where it stands, and the messages between the customer and staff, oldest first. While the ticket
 * is not resolved the customer can reply. A resolved ticket cannot take replies (the server refuses them). When the farm's support
 * policy allows it, the customer can reopen the ticket until the date the server gives; otherwise they start a new one.
 * A reply has no idempotency key (owner ruling), so the send button is held while a send is in flight.
 */
export default function TicketScreen({ route, navigation }) {
  const { t, language } = usePreferences();
  const { api } = useAuth();
  const { colors, layout } = useTheme();
  const id = route.params.id;
  const [thread, setThread] = useState(null);
  const [failure, setFailure] = useState(null);
  const [text, setText] = useState('');
  const [reason, setReason] = useState(''); // why a resolved ticket is being reopened
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState([]); // photos to go with the reply
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState(null);
  const generation = useRef(0);

  const load = useCallback(async () => {
    const mine = ++generation.current;
    setFailure(null);
    const res = await loadThread(api, id);
    if (mine !== generation.current) return;
    if (!res.ok) return setFailure(supportFailure(res.status, res.code, res.errors));
    setThread(res.data);
  }, [api, id]);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const send = async () => {
    const message = text.trim();
    if (!message) return;
    setBusy(true);
    setProblem(null);
    const res = await sendMessage(
      api,
      id,
      message,
      files.map(f => f.id),
    );
    setBusy(false);
    if (!res.ok) {
      setProblem(supportFailure(res.status, res.code, res.errors));
      if (res.status === 409) load();
      return;
    }
    setText('');
    setFiles([]);
    load();
  };

  const reopen = async () => {
    setBusy(true);
    setProblem(null);
    const res = await reopenTicket(api, id, reason.trim());
    setBusy(false);
    if (!res.ok) {
      setProblem(supportFailure(res.status, res.code, res.errors));
      if (res.status === 409) load();
      return;
    }
    setReason('');
    load();
  };

  const ticket = thread?.ticket;
  const sk = ticket ? ticketStatusKey(ticket.status) : null;
  return (
    <Screen>
      <Brand />
      <Button kind="text" label={t('back')} onPress={() => navigation.goBack()} testID="ticket-back" />
      {!thread && !failure ? <ActivityIndicator accessibilityLabel={t('loading')} /> : null}
      {failure ? (
        <>
          <Notice kind="danger" testID="ticket-failed">
            {t(failure)}
          </Notice>
          <Button kind="secondary" label={t('retry')} onPress={load} testID="ticket-retry" />
        </>
      ) : null}
      {route.params.justFiled && ticket ? (
        <Notice kind="success" testID="ticket-filed">
          {t('sup_filed')}
        </Notice>
      ) : null}
      {ticket ? (
        <>
          <AppText variant="heading" testID="ticket-title">
            {ticket.title}
          </AppText>
          <AppText variant="small" tone="muted" testID="ticket-status">
            {[sk ? t(sk) : ticket.status, ticket.stage ? ticket.stage[language] || ticket.stage.en : null, whenText(ticket.createdAt)]
              .filter(Boolean)
              .join(' · ')}
          </AppText>
          {ticket.description ? <AppText>{ticket.description}</AppText> : null}
          <AttachmentList ids={ticket.attachmentAssetIds} />
          <AppText style={styles.section}>{t('sup_messages')}</AppText>
          {thread.messages.length === 0 ? <AppText testID="ticket-no-messages">{t('sup_noMessages')}</AppText> : null}
          {thread.messages.map(m => (
            <View
              key={m.id}
              testID={`ticket-message-${m.id}`}
              accessibilityLabel={`${m.authorType === 'STAFF' ? t('sup_fromStaff') : t('sup_fromYou')}. ${whenText(m.createdAt)}. ${m.body}`}
              style={[styles.message, { borderColor: colors.line, backgroundColor: colors.surface, borderRadius: layout.radius }]}>
              <AppText variant="small" tone="muted">{`${m.authorType === 'STAFF' ? t('sup_fromStaff') : t('sup_fromYou')} · ${whenText(m.createdAt)}`}</AppText>
              <AppText>{m.body}</AppText>
              <AttachmentList ids={m.attachmentAssetIds} />
            </View>
          ))}
          {isOpenTicket(ticket.status) ? (
            <>
              <TextField testID="ticket-reply" label={t('sup_reply')} value={text} onChangeText={setText} multiline maxLength={5000} optional />
              <AttachmentPicker files={files} onChange={setFiles} onBusy={setSending} testID="ticket-attach" />
              {problem ? (
                <Notice kind="danger" testID="ticket-problem">
                  {t(problem)}
                </Notice>
              ) : null}
              <Button label={t('sup_send')} onPress={send} busy={busy} disabled={!text.trim() || sending} testID="ticket-send" />
            </>
          ) : ticket.reopenableUntil ? (
            <>
              <Notice kind="info" testID="ticket-resolved">
                {t('sup_reopenNote', { date: whenText(ticket.reopenableUntil) })}
              </Notice>
              <TextField testID="ticket-reopen-reason" label={t('sup_reopenReason')} value={reason} onChangeText={setReason} multiline maxLength={1000} />
              {problem ? (
                <Notice kind="danger" testID="ticket-problem">
                  {t(problem)}
                </Notice>
              ) : null}
              <Button label={t('sup_reopen')} onPress={reopen} busy={busy} disabled={reason.trim().length < 3} testID="ticket-reopen" />
            </>
          ) : (
            <>
              {problem ? (
                <Notice kind="danger" testID="ticket-problem">
                  {t(problem)}
                </Notice>
              ) : null}
              <Notice kind="info" testID="ticket-resolved">
                {t('sup_resolvedNote')}
              </Notice>
            </>
          )}
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  section: { fontWeight: '800', marginTop: 16 },
  message: { borderWidth: 1, padding: 12, marginBottom: 8, gap: 2 },
});
