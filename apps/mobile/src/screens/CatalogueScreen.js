import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { useAuth } from '../app/AuthProvider.js';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import ChoiceGroup from '../components/ChoiceGroup.js';
import Notice from '../components/Notice.js';
import Screen from '../components/Screen.js';
import StockLabel from '../components/StockLabel.js';
import { catalogueFailure, filterProducts, pickText, shoppingType } from '../catalogue/rules.js';
import { reasonsOf } from '../api/client.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { useFontFamily, useTheme } from '../theme/useTheme.js';

/**
 * M10. The products this account may buy, as the server lists them for the selected customer type and address. Search narrows the
 * products already loaded. No price is shown here (the price depends on the quantity and variant; the product page asks the server).
 */
export default function CatalogueScreen({ navigation, route }) {
  const { t, language } = usePreferences();
  const { api, state } = useAuth();
  const { colors, layout } = useTheme();
  const fontFamily = useFontFamily();
  const [approved, setApproved] = useState(null); // customer types this account may shop as
  const [chosenType, setChosenType] = useState(undefined);
  const [categories, setCategories] = useState([]);
  const [categoryId, setCategoryId] = useState(route?.params?.categoryId ?? '');
  const [items, setItems] = useState([]);
  const [next, setNext] = useState(null);
  const [search, setSearch] = useState('');
  const [phase, setPhase] = useState('loading'); // loading | ready | failed
  const [failure, setFailure] = useState(null);
  const customerType = shoppingType(approved, chosenType);

  // Who this person may shop as: from the account, not from anything typed.
  useEffect(() => {
    let alive = true;
    api.get('/customers/me', { auth: 'required' }).then(res => {
      if (!alive) return;
      if (res.ok) setApproved(res.data.approvedCustomerTypes ?? []);
      else {
        setFailure(catalogueFailure(res.status, res.code, reasonsOf(res)));
        setPhase('failed');
      }
    });
    api.get('/catalogue/categories', { auth: 'required', query: { limit: 100 } }).then(res => {
      if (alive && res.ok) setCategories(res.page?.items ?? res.data?.items ?? []);
    });
    return () => {
      alive = false;
    };
  }, [api]);

  const load = useCallback(
    async cursor => {
      if (!customerType) return;
      if (!cursor) setPhase('loading');
      const res = await api.get('/catalogue/products', {
        auth: 'required',
        query: { customerType, categoryId: categoryId || undefined, cursor: cursor || undefined, limit: 25 },
      });
      if (!res.ok) {
        setFailure(catalogueFailure(res.status, res.code, reasonsOf(res)));
        setPhase('failed');
        return;
      }
      const page = res.page ?? res.data;
      setItems(prev => (cursor ? [...prev, ...(page.items ?? [])] : (page.items ?? [])));
      setNext(page.nextCursor ?? null);
      setFailure(null);
      setPhase('ready');
    },
    [api, customerType, categoryId],
  );
  useEffect(() => {
    load(null);
  }, [load]);

  const shown = useMemo(() => filterProducts(items, search), [items, search]);
  const types = approved ?? [];

  return (
    <Screen>
      <Brand />
      <AppText variant="heading" testID="catalogue-heading">
        {t('cat_title')}
      </AppText>
      <AppText variant="small">{t('cat_priceNote')}</AppText>
      <Button kind="secondary" label={t('cart_open')} onPress={() => navigation.navigate('Cart')} testID="catalogue-cart" />
      <Button kind="secondary" label={t('ord_title')} onPress={() => navigation.navigate('Orders')} testID="catalogue-orders" />

      {types.length > 1 ? (
        <ChoiceGroup
          label={t('cat_shopAs')}
          options={types.map(x => ({ value: x, label: t(`type_${x}`) }))}
          value={customerType ?? undefined}
          onChange={setChosenType}
        />
      ) : null}
      {approved && types.length === 0 ? (
        <Notice kind="warning" title={t('cat_noTypeTitle')}>
          {t('cat_noTypeBody')}
        </Notice>
      ) : null}
      {approved && types.length > 1 && !customerType ? <AppText>{t('cat_chooseType')}</AppText> : null}

      {customerType ? (
        <>
          <TextInput
            testID="catalogue-search"
            accessibilityLabel={t('cat_search')}
            placeholder={t('cat_search')}
            placeholderTextColor={colors.muted}
            value={search}
            onChangeText={setSearch}
            style={[styles.search, { fontFamily, borderColor: colors.controlBorder, color: colors.ink, borderRadius: layout.radius, minHeight: layout.controlHeight }]}
          />
          {categories.length > 0 ? (
            <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel={t('cat_categories')}>
              {[{ id: '', name: { en: t('cat_all'), hi: t('cat_all') } }, ...categories].map(c => {
                const on = categoryId === c.id;
                return (
                  <Pressable
                    key={c.id || 'all'}
                    testID={`category-${c.id || 'all'}`}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={pickText(c.name, language)}
                    onPress={() => setCategoryId(c.id)}
                    style={[styles.chip, { borderColor: on ? colors.primary : colors.controlBorder, backgroundColor: on ? colors.primary2 : colors.surface, minHeight: layout.controlHeight }]}>
                    <AppText style={{ fontWeight: on ? '700' : '400' }}>
                      {on ? '✓ ' : ''}
                      {pickText(c.name, language)}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          {phase === 'loading' ? <ActivityIndicator accessibilityLabel={t('loading')} /> : null}
          {phase === 'failed' ? (
            <Notice kind="danger" title={t('cat_failedTitle')}>
              {t(`cat_err_${failure ?? 'failed'}`)}
            </Notice>
          ) : null}
          {phase === 'failed' ? <Button kind="secondary" label={t('retry')} onPress={() => load(null)} testID="catalogue-retry" /> : null}
          {phase === 'ready' && shown.length === 0 ? <AppText testID="catalogue-empty">{items.length === 0 ? t('cat_empty') : t('cat_noMatch')}</AppText> : null}
          {phase === 'ready'
            ? shown.map(p => (
                <Pressable
                  key={p.id}
                  testID={`product-${p.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={[pickText(p.name, language), p.availability ? t(`cat_stock_${p.availability}`) : null, t('cat_viewDetails')].filter(Boolean).join('. ')}
                  onPress={() => navigation.navigate('Product', { id: p.id, customerType })}
                  style={[styles.card, { borderColor: colors.line, backgroundColor: colors.surface, borderRadius: layout.radius }]}>
                  {p.imageAssetIds?.length > 0 ? (
                    <Image testID={`product-picture-${p.id}`} source={api.assetSource(p.imageAssetIds[0])} style={styles.picture} resizeMode="cover" accessible={false} />
                  ) : null}
                  <AppText variant="heading" style={{ fontSize: 17 }}>{pickText(p.name, language)}</AppText>
                  <StockLabel availability={p.availability} testID={`stock-${p.id}`} />
                  {pickText(p.description, language) ? <AppText variant="small">{pickText(p.description, language)}</AppText> : null}
                  <AppText style={{ color: colors.primary, fontWeight: '600' }}>{t('cat_viewDetails')} ›</AppText>
                </Pressable>
              ))
            : null}
          {phase === 'ready' && next ? <Button kind="secondary" label={t('cat_more')} onPress={() => load(next)} testID="catalogue-more" /> : null}
        </>
      ) : null}

      <View style={styles.footer}>
        <Button kind="text" label={t('cat_account')} onPress={() => navigation.navigate('Account')} testID="catalogue-account" />
        {state.user?.fullName ? <AppText variant="small">{state.user.fullName}</AppText> : null}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  search: { borderWidth: 1, paddingHorizontal: 12, marginTop: 12, marginBottom: 8, fontSize: 16 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 },
  chip: { borderWidth: 1, borderRadius: 20, paddingHorizontal: 14, justifyContent: 'center' },
  card: { borderWidth: 1, padding: 14, marginBottom: 10, gap: 4 },
  picture: { width: '100%', height: 140, borderRadius: 8 },
  footer: { marginTop: 16, gap: 4 },
});
