import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../app/AuthProvider.js';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import ChoiceGroup from '../components/ChoiceGroup.js';
import Notice from '../components/Notice.js';
import Screen from '../components/Screen.js';
import { cartFailure, statusKey } from '../cart/rules.js';
import { formatPaise } from '../catalogue/rules.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { useTheme } from '../theme/useTheme.js';
import { whenText } from './OrderScreen.js';

/**
 * M20. The customer's own orders, newest first, 25 at a time. The server lists only this customer's orders; the list is read again
 * every time the screen comes back into view, so a cancelled or approved order shows its new status. Tapping a row opens the order page.
 * A filter row narrows the list to one status the server can filter by (it filters by one status only); "All" is the first choice.
 */
/** The statuses a customer most often looks for. The empty value means all orders. */
export const ORDER_FILTERS = Object.freeze(['', 'PENDING_APPROVAL', 'PAYMENT_PENDING', 'READY_FOR_PICKUP', 'COLLECTED']);

export default function OrdersScreen({ navigation }) {
  const { t } = usePreferences();
  const { api } = useAuth();
  const { colors, layout } = useTheme();
  const [items, setItems] = useState([]);
  const [next, setNext] = useState(null);
  const [phase, setPhase] = useState('loading'); // loading | ready | failed
  const [failure, setFailure] = useState(null);
  const [more, setMore] = useState(false);
  const [filter, setFilter] = useState('');
  const generation = useRef(0); // a slow answer to an older read must not overwrite a newer one

  const load = useCallback(
    async (cursor, quiet) => {
      const mine = ++generation.current;
      if (cursor) setMore(true);
      else if (!quiet) setPhase('loading');
      const res = await api.get('/orders', { auth: 'required', query: { limit: 25, cursor: cursor || undefined, status: filter || undefined } });
      if (mine !== generation.current) return;
      setMore(false);
      if (!res.ok) {
        setFailure(cartFailure(res.status, res.code, res.errors));
        setPhase('failed');
        return;
      }
      const page = res.page ?? res.data;
      setItems(prev => (cursor ? [...prev, ...(page.items ?? [])] : (page.items ?? [])));
      setNext(page.nextCursor ?? null);
      setFailure(null);
      setPhase('ready');
    },
    [api, filter],
  );
  useFocusEffect(
    useCallback(() => {
      load(null);
    }, [load]),
  );

  const refresh = useCallback(() => load(null, true), [load]);

  return (
    <Screen onRefresh={refresh}>
      <Brand />
      <AppText variant="heading" testID="orders-heading">
        {t('ord_title')}
      </AppText>
      <ChoiceGroup
        testID="orders-filter"
        label={t('ord_show')}
        required={false}
        value={filter}
        onChange={setFilter}
        options={ORDER_FILTERS.map(v => ({ value: v, label: v ? t(statusKey(v)) : t('ord_all') }))}
      />
      {phase === 'loading' ? <ActivityIndicator accessibilityLabel={t('loading')} /> : null}
      {phase === 'failed' ? (
        <>
          <Notice kind="danger" testID="orders-failed">
            {t(`cart_err_${failure ?? 'failed'}`)}
          </Notice>
          <Button kind="secondary" label={t('retry')} onPress={() => load(null)} testID="orders-retry" />
        </>
      ) : null}
      {phase === 'ready' && items.length === 0 ? <AppText testID="orders-empty">{t(filter ? 'ord_emptyFiltered' : 'ord_empty')}</AppText> : null}
      {phase === 'ready'
        ? items.map(o => {
            const status = t(statusKey(o.status));
            const total = formatPaise(o.totalPaise);
            return (
              <Pressable
                key={o.id}
                testID={`orders-row-${o.id}`}
                accessibilityRole="button"
                accessibilityLabel={`${o.orderNumber}. ${status}. ${total}`}
                onPress={() => navigation.navigate('Order', { id: o.id })}
                style={[styles.card, { borderColor: colors.line, backgroundColor: colors.surface, borderRadius: layout.radius }]}>
                <AppText variant="heading" style={styles.number}>
                  {o.orderNumber}
                </AppText>
                <AppText>{`${status} · ${total}`}</AppText>
                {o.createdAt ? <AppText variant="small">{`${t('ord_placed')}: ${whenText(o.createdAt)}`}</AppText> : null}
                <AppText style={{ color: colors.primary, fontWeight: '600' }}>{t('ord_open')} ›</AppText>
              </Pressable>
            );
          })
        : null}
      {phase === 'ready' && next ? <Button kind="secondary" label={t('ord_more')} onPress={() => load(next)} busy={more} testID="orders-more" /> : null}
      <Button kind="text" label={t('cat_title')} onPress={() => navigation.navigate('Catalogue')} testID="orders-catalogue" />
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, padding: 14, marginBottom: 10, gap: 4 },
  number: { fontSize: 17 },
});
