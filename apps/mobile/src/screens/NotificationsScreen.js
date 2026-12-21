import { basketChanged } from '../header/events.js';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../app/AuthProvider.js';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import Notice from '../components/Notice.js';
import Screen from '../components/Screen.js';
import { cartFailure } from '../cart/rules.js';
import { pickText } from '../catalogue/rules.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { groupByDay, routeFor, timeText } from '../notifications/rules.js';
import { useTheme } from '../theme/useTheme.js';

/**
 * M23. The customer's own in-app notifications, newest first, grouped by day. Unread ones say "New" in words. Opening one marks it read
 * on the server (reading twice is harmless) and, when it carries a link the contract lists (D-0202), goes to its subject. The list can be narrowed to unread. Only in-app notices are shown here: push and e-mail
 * are delivered outside the app. Nothing on this page is a price or a payment state; those are read from their own pages.
 */
export default function NotificationsScreen({ navigation }) {
  const { t, language } = usePreferences();
  const { api } = useAuth();
  const { colors, layout } = useTheme();
  const [items, setItems] = useState(null);
  const [next, setNext] = useState(null);
  const [failure, setFailure] = useState(null);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [open, setOpen] = useState(null); // id of the notification whose text is expanded
  const [problem, setProblem] = useState(null);
  const generation = useRef(0);

  const load = useCallback(
    async (cursor, only) => {
      const mine = ++generation.current;
      setFailure(null);
      const res = await api.get('/notifications', { auth: 'required', query: { limit: 25, cursor: cursor || undefined, unreadOnly: only ? 'true' : undefined } });
      if (mine !== generation.current) return;
      if (!res.ok) {
        setFailure(cartFailure(res.status, res.code, res.errors));
        return;
      }
      const page = res.page ?? res.data;
      setItems(prev => (cursor ? [...(prev ?? []), ...(page.items ?? [])] : (page.items ?? [])));
      setNext(page.nextCursor ?? null);
    },
    [api],
  );
  useFocusEffect(
    useCallback(() => {
      load(null, unreadOnly);
    }, [load, unreadOnly]),
  );

  const toggle = only => {
    setUnreadOnly(only);
    setItems(null);
    setOpen(null);
  };

  const read = async n => {
    const target = routeFor(n.actionUrl);
    if (target) navigation.navigate(target.name, target.params);
    else setOpen(prev => (prev === n.id ? null : n.id));
    if (n.read) return;
    setProblem(null);
    const res = await api.post(`/notifications/${encodeURIComponent(n.id)}/read`, undefined, { auth: 'required' });
    if (res.ok) {
      setItems(prev => (prev ?? []).map(x => (x.id === n.id ? { ...x, read: true } : x)));
      basketChanged(); // the header's unread count reads again
    }
    else setProblem(cartFailure(res.status, res.code, res.errors));
  };

  const groups = groupByDay(items ?? []);
  const refresh = useCallback(() => load(null, unreadOnly), [load, unreadOnly]);

  return (
    <Screen onRefresh={refresh}>
      <Brand />
      <Button kind="text" label={t('back')} onPress={() => navigation.goBack()} testID="notifications-back" />
      <AppText variant="heading" testID="notifications-heading">
        {t('ntf_title')}
      </AppText>
      <AppText variant="small" tone="muted">
        {t('ntf_sub')}
      </AppText>
      <View style={styles.filters}>
        <Button kind={unreadOnly ? 'secondary' : 'primary'} label={t('ntf_all')} onPress={() => toggle(false)} testID="notifications-all" />
        <Button kind={unreadOnly ? 'primary' : 'secondary'} label={t('ntf_unread')} onPress={() => toggle(true)} testID="notifications-unread" />
      </View>
      {!items && !failure ? <ActivityIndicator accessibilityLabel={t('loading')} /> : null}
      {failure ? (
        <>
          <Notice kind="danger" testID="notifications-failed">
            {t(`cart_err_${failure}`)}
          </Notice>
          <Button kind="secondary" label={t('retry')} onPress={() => load(null, unreadOnly)} testID="notifications-retry" />
        </>
      ) : null}
      {problem ? (
        <Notice kind="danger" testID="notifications-problem">
          {t(`cart_err_${problem}`)}
        </Notice>
      ) : null}
      {items && items.length === 0 ? <AppText testID="notifications-empty">{t(unreadOnly ? 'ntf_emptyUnread' : 'ntf_empty')}</AppText> : null}
      {groups.map(g => (
        <View key={g.label}>
          <AppText variant="caption" tone="muted" style={styles.day}>
            {g.label === 'today' ? t('ntf_today') : g.label === 'yesterday' ? t('ntf_yesterday') : g.label}
          </AppText>
          {g.items.map(n => {
            const title = pickText(n.title, language);
            const body = pickText(n.body, language);
            const expanded = open === n.id;
            return (
              <Pressable
                key={n.id}
                testID={`notification-${n.id}`}
                accessibilityRole="button"
                accessibilityLabel={`${n.read ? '' : `${t('ntf_new')}. `}${title}. ${timeText(n.createdAt)}`}
                accessibilityHint={routeFor(n.actionUrl) ? t('ntf_opens') : undefined}
                accessibilityState={{ expanded }}
                onPress={() => read(n)}
                style={[styles.card, { borderColor: n.read ? colors.line : colors.primary, backgroundColor: colors.surface, borderRadius: layout.radius, minHeight: layout.minTouchTarget }]}>
                <View style={styles.head}>
                  <AppText style={[styles.title, n.read ? null : styles.unread]}>{title}</AppText>
                  <AppText variant="small" tone="muted">
                    {timeText(n.createdAt)}
                  </AppText>
                </View>
                {!n.read ? (
                  <AppText variant="caption" style={{ color: colors.primary, fontWeight: '700' }}>
                    {t('ntf_new')}
                  </AppText>
                ) : null}
                {body ? <AppText numberOfLines={expanded ? undefined : 2}>{body}</AppText> : null}
              </Pressable>
            );
          })}
        </View>
      ))}
      {next ? <Button kind="secondary" label={t('ntf_more')} onPress={() => load(next, unreadOnly)} testID="notifications-more" /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  filters: { flexDirection: 'row', gap: 8, marginTop: 8 },
  day: { marginTop: 14, marginBottom: 4 },
  card: { borderWidth: 1, padding: 12, marginBottom: 8, gap: 4 },
  head: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  title: { flex: 1, fontWeight: '600' },
  unread: { fontWeight: '800' },
});
