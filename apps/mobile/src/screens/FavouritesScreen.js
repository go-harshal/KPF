import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../app/AuthProvider.js';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import Notice from '../components/Notice.js';
import Screen from '../components/Screen.js';
import { pickText } from '../catalogue/rules.js';
import { favouriteFailure, loadFavourites, removeFavourite } from '../favourites/api.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { useTheme } from '../theme/useTheme.js';

/**
 * The customer's saved products, newest first. A favourite holds only the product id and the date it was added, so each name is read from
 * the catalogue, trying the account's approved types in turn: a product that no type can see any more (unpublished, or no longer served
 * to the customer's PIN) shows as "no longer available" with a Remove button, never a blank. Opening one goes to the product page, which
 * gives the price for the chosen type. There is no price on this list.
 */
export default function FavouritesScreen({ navigation }) {
  const { t, language } = usePreferences();
  const { api } = useAuth();
  const { colors, layout } = useTheme();
  const [rows, setRows] = useState(null); // [{ productId, name, customerType }]
  const [next, setNext] = useState(null);
  const [failure, setFailure] = useState(null);
  const [problem, setProblem] = useState(null);
  const types = useRef(null);
  const generation = useRef(0);

  const describe = useCallback(
    async items => {
      if (!types.current) {
        const me = await api.get('/customers/me', { auth: 'required' });
        types.current = me.ok ? (me.data.approvedCustomerTypes ?? []) : [];
      }
      return Promise.all(
        items.map(async f => {
          for (const customerType of types.current) {
            const res = await api.get(`/catalogue/products/${encodeURIComponent(f.productId)}`, { auth: 'required', query: { customerType } });
            if (res.ok) return { productId: f.productId, name: res.data.name, customerType };
          }
          return { productId: f.productId, name: null, customerType: null };
        }),
      );
    },
    [api],
  );

  const load = useCallback(
    async cursor => {
      const mine = ++generation.current;
      setFailure(null);
      const res = await loadFavourites(api, cursor);
      if (mine !== generation.current) return;
      if (!res.ok) return setFailure(favouriteFailure(res.status, res.code, res.errors));
      const page = res.page ?? res.data;
      const described = await describe(page.items ?? []);
      if (mine !== generation.current) return;
      setRows(prev => (cursor ? [...(prev ?? []), ...described] : described));
      setNext(page.nextCursor ?? null);
    },
    [api, describe],
  );
  useFocusEffect(
    useCallback(() => {
      load(null);
    }, [load]),
  );

  const remove = async productId => {
    setProblem(null);
    const res = await removeFavourite(api, productId);
    if (res.ok) setRows(prev => (prev ?? []).filter(r => r.productId !== productId));
    else setProblem(favouriteFailure(res.status, res.code, res.errors));
  };

  return (
    <Screen>
      <Brand />
      <Button kind="text" label={t('back')} onPress={() => navigation.goBack()} testID="favourites-back" />
      <AppText variant="heading" testID="favourites-heading">
        {t('fav_title')}
      </AppText>
      <AppText variant="small" tone="muted">
        {t('fav_sub')}
      </AppText>
      {!rows && !failure ? <ActivityIndicator accessibilityLabel={t('loading')} /> : null}
      {failure ? (
        <>
          <Notice kind="danger" testID="favourites-failed">
            {t(failure)}
          </Notice>
          <Button kind="secondary" label={t('retry')} onPress={() => load(null)} testID="favourites-retry" />
        </>
      ) : null}
      {problem ? (
        <Notice kind="danger" testID="favourites-problem">
          {t(problem)}
        </Notice>
      ) : null}
      {rows && rows.length === 0 ? <AppText testID="favourites-empty">{t('fav_empty')}</AppText> : null}
      {(rows ?? []).map(r => {
        const name = r.name ? pickText(r.name, language) : t('fav_gone');
        return (
          <View key={r.productId} style={[styles.card, { borderColor: colors.line, backgroundColor: colors.surface, borderRadius: layout.radius }]}>
            <AppText style={styles.name} testID={`favourite-name-${r.productId}`}>
              {name}
            </AppText>
            {r.customerType ? (
              <Button
                kind="secondary"
                label={`${t('fav_open')}: ${name}`}
                onPress={() => navigation.navigate('Product', { id: r.productId, customerType: r.customerType })}
                testID={`favourite-open-${r.productId}`}
              />
            ) : (
              <AppText variant="small" tone="muted">
                {t('fav_goneNote')}
              </AppText>
            )}
            <Button kind="text" label={`${t('fav_remove')}: ${name}`} onPress={() => remove(r.productId)} testID={`favourite-remove-${r.productId}`} />
          </View>
        );
      })}
      {next ? <Button kind="secondary" label={t('fav_more')} onPress={() => load(next)} testID="favourites-more" /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, padding: 12, marginBottom: 8, gap: 6 },
  name: { fontWeight: '700' },
});
