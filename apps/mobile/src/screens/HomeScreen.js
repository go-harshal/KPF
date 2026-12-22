import { useCallback, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../app/AuthProvider.js';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import Notice from '../components/Notice.js';
import Screen from '../components/Screen.js';
import { placeText } from '../account/rules.js';
import { pickText } from '../catalogue/rules.js';
import { bannerTarget, firstName, greetingKey } from '../home/rules.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { useTheme } from '../theme/useTheme.js';

/**
 * M09. The first page of an approved customer: a greeting, the one banner the server chose for them, their address, a way to the
 * offers and the product categories. The banner and the categories are optional: if either cannot be read the page simply has none.
 */
export default function HomeScreen({ navigation }) {
  const { t, language } = usePreferences();
  const { api } = useAuth();
  const { colors, layout } = useTheme();
  const [me, setMe] = useState(null);
  const [ad, setAd] = useState(null);
  const [categories, setCategories] = useState([]);
  const [failed, setFailed] = useState(false);
  const [unread, setUnread] = useState({ count: 0, more: false });

  const load = useCallback(async () => {
    setFailed(false);
    const [mine, banner, cats, news] = await Promise.all([
      api.get('/customers/me', { auth: 'required' }),
      api.get('/ads/active', { auth: 'required' }),
      api.get('/catalogue/categories', { auth: 'required', query: { limit: 100 } }),
      api.get('/notifications', { auth: 'required', query: { unreadOnly: 'true', limit: 100 } }),
    ]);
    const newsPage = news.ok ? (news.page ?? news.data) : null;
    setUnread({ count: newsPage?.items?.length ?? 0, more: Boolean(newsPage?.nextCursor) });
    if (mine.ok) setMe(mine.data);
    else setFailed(true);
    setAd(banner.ok ? banner.data : null);
    setCategories(cats.ok ? (cats.page?.items ?? cats.data?.items ?? []) : []);
  }, [api]);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const types = me?.approvedCustomerTypes ?? [];
  const here = me?.addresses?.find(a => a.isDefault) ?? me?.addresses?.[0];
  const target = ad ? bannerTarget(ad.cta, types) : null;
  const go = to => navigation.navigate(to.name, to.params);

  return (
    <Screen>
      <Brand />
      {!me && !failed ? <ActivityIndicator accessibilityLabel={t('loading')} /> : null}
      {failed ? (
        <>
          <Notice kind="danger" testID="home-failed">
            {t('cart_err_failed')}
          </Notice>
          <Button kind="secondary" label={t('retry')} onPress={load} testID="home-retry" />
        </>
      ) : null}
      {me ? (
        <>
          <AppText variant="heading" testID="home-greeting">
            {`${t(greetingKey(new Date().getHours()))}, ${firstName(me.fullName)}`}
          </AppText>
          <AppText tone="muted">{t('home_question')}</AppText>
        </>
      ) : null}

      {ad ? (
        <View testID="home-banner" style={[styles.card, { borderColor: colors.line, backgroundColor: colors.surface, borderRadius: layout.radius }]}>
          {ad.imageAssetId ? (
            <Image testID="home-banner-image" source={api.assetSource(ad.imageAssetId)} accessible accessibilityLabel={pickText(ad.title, language)} style={styles.image} resizeMode="cover" />
          ) : null}
          <AppText variant="heading" style={styles.small}>
            {pickText(ad.title, language)}
          </AppText>
          {pickText(ad.description, language) ? <AppText>{pickText(ad.description, language)}</AppText> : null}
          {target && ad.cta?.label ? <Button kind="secondary" label={pickText(ad.cta.label, language)} onPress={() => go(target)} testID="home-banner-cta" /> : null}
        </View>
      ) : null}

      {here ? (
        <View style={[styles.card, { borderColor: colors.line, backgroundColor: colors.surface, borderRadius: layout.radius }]}>
          <AppText variant="caption" tone="muted">
            {t('home_yourAddress')}
          </AppText>
          <AppText style={styles.bold} testID="home-address">
            {placeText(here)}
          </AppText>
          <AppText variant="small" tone="muted">
            {t('pickupNote')}
          </AppText>
          <Button kind="text" label={t('home_manageAddresses')} onPress={() => navigation.navigate('Addresses')} testID="home-addresses" />
        </View>
      ) : null}

      {me ? (
        <>
          <View style={[styles.card, { borderColor: colors.line, backgroundColor: colors.surface, borderRadius: layout.radius }]}>
            <AppText style={styles.bold}>{t('home_offersTitle')}</AppText>
            <AppText variant="small" tone="muted">
              {t('home_offersBody')}
            </AppText>
            <Button kind="secondary" label={t('home_viewOffers')} onPress={() => navigation.navigate('Offers')} testID="home-offers" />
          </View>
          <Button label={t('cat_title')} onPress={() => navigation.navigate('Catalogue')} testID="home-catalogue" />
          <View style={styles.pair}>
            <Button kind="secondary" label={t('ord_title')} onPress={() => navigation.navigate('Orders')} testID="home-orders" />
            <Button kind="secondary" label={t('cart_open')} onPress={() => navigation.navigate('Cart')} testID="home-cart" />
            <Button
              kind="secondary"
              label={unread.count > 0 ? `${t('home_notifications')} (${t(unread.more ? 'home_unreadMore' : 'home_unread', { count: unread.count })})` : t('home_notifications')}
              onPress={() => navigation.navigate('Notifications')}
              testID="home-notifications"
            />
            <Button kind="secondary" label={t('home_favourites')} onPress={() => navigation.navigate('Favourites')} testID="home-favourites" />
            <Button kind="secondary" label={t('home_support')} onPress={() => navigation.navigate('Support')} testID="home-support" />
            <Button kind="secondary" label={t('acc_title')} onPress={() => navigation.navigate('Account')} testID="home-account" />
          </View>
        </>
      ) : null}

      {categories.length > 0 ? (
        <>
          <AppText variant="heading" style={styles.small}>
            {t('home_categories')}
          </AppText>
          {categories.map(c => (
            <Pressable
              key={c.id}
              testID={`home-category-${c.id}`}
              accessibilityRole="button"
              accessibilityLabel={pickText(c.name, language)}
              onPress={() => navigation.navigate('Catalogue', { categoryId: c.id })}
              style={[styles.row, { borderColor: colors.line, backgroundColor: colors.surface, borderRadius: layout.radius, minHeight: layout.minTouchTarget }]}>
              <AppText style={styles.bold}>{pickText(c.name, language)}</AppText>
              <AppText>›</AppText>
            </Pressable>
          ))}
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, padding: 14, marginTop: 12, gap: 6 },
  image: { width: '100%', height: 140, borderRadius: 8 },
  small: { fontSize: 17 },
  bold: { fontWeight: '700' },
  pair: { gap: 4, marginTop: 4 },
  row: { borderWidth: 1, padding: 14, marginTop: 8, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
});
