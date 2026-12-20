import { useCallback, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../app/AuthProvider.js';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import Notice from '../components/Notice.js';
import Screen from '../components/Screen.js';
import { cartFailure, couponReasonKey } from '../cart/rules.js';
import { offerReasons } from '../home/rules.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { useTheme } from '../theme/useTheme.js';

/**
 * M21. The offers the server says this customer may be eligible for, with the code to type in the cart. This page only informs:
 * whether a code takes anything off is decided by the server when the cart is priced (the quote is the authority).
 */
export default function OffersScreen({ navigation }) {
  const { t, language } = usePreferences();
  const { api } = useAuth();
  const { colors, layout } = useTheme();
  const [items, setItems] = useState(null);
  const [next, setNext] = useState(null);
  const [failure, setFailure] = useState(null);

  const load = useCallback(
    async cursor => {
      setFailure(null);
      const res = await api.get('/offers', {
        auth: 'required',
        query: { limit: 25, cursor: cursor || undefined },
        headers: { 'accept-language': language },
      });
      if (!res.ok) {
        setFailure(cartFailure(res.status, res.code, res.errors));
        return;
      }
      const page = res.page ?? res.data;
      setItems(prev => (cursor ? [...(prev ?? []), ...(page.items ?? [])] : (page.items ?? [])));
      setNext(page.nextCursor ?? null);
    },
    [api, language],
  );
  useFocusEffect(
    useCallback(() => {
      load(null);
    }, [load]),
  );

  return (
    <Screen>
      <Brand />
      <Button kind="text" label={t('back')} onPress={() => navigation.goBack()} testID="offers-back" />
      <AppText variant="heading" testID="offers-heading">
        {t('off_title')}
      </AppText>
      <AppText variant="small" tone="muted">
        {t('off_note')}
      </AppText>
      {!items && !failure ? <ActivityIndicator accessibilityLabel={t('loading')} /> : null}
      {failure ? (
        <>
          <Notice kind="danger" testID="offers-failed">
            {t(`cart_err_${failure}`)}
          </Notice>
          <Button kind="secondary" label={t('retry')} onPress={() => load(null)} testID="offers-retry" />
        </>
      ) : null}
      {items && items.length === 0 ? <AppText testID="offers-empty">{t('off_empty')}</AppText> : null}
      {(items ?? []).map(o => {
        const reasons = offerReasons(o);
        return (
          <View key={o.couponId} testID={`offer-${o.couponId}`} style={[styles.card, { borderColor: colors.line, backgroundColor: colors.surface, borderRadius: layout.radius }]}>
            <AppText variant="caption" style={{ color: o.eligibility.eligible ? colors.primary : colors.muted, fontWeight: '700' }}>
              {o.eligibility.eligible ? t('off_available') : t('off_notNow')}
            </AppText>
            <AppText variant="heading" style={styles.title}>
              {o.title}
            </AppText>
            {o.description ? <AppText>{o.description}</AppText> : null}
            {o.discountSummary ? <AppText>{o.discountSummary}</AppText> : null}
            {o.code ? <AppText style={styles.code} testID={`offer-code-${o.couponId}`}>{`${t('off_code')}: ${o.code}`}</AppText> : null}
            {reasons.length ? <AppText variant="small" tone="muted">{`${t('off_because')} ${reasons.map(r => t(couponReasonKey(r))).join('; ')}`}</AppText> : null}
            {o.assignedToMe ? <AppText variant="small">{t('off_forYou')}</AppText> : null}
          </View>
        );
      })}
      {next ? <Button kind="secondary" label={t('off_more')} onPress={() => load(next)} testID="offers-more" /> : null}
      {items && items.length > 0 ? <AppText variant="small" tone="muted">{t('off_howTo')}</AppText> : null}
      <Button label={t('cart_open')} onPress={() => navigation.navigate('Cart')} testID="offers-cart" />
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, padding: 14, marginTop: 10, gap: 4 },
  title: { fontSize: 17 },
  code: { fontWeight: '700' },
});
