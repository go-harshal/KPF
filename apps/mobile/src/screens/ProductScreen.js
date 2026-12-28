import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Image, StyleSheet, View } from 'react-native';
import { useAuth } from '../app/AuthProvider.js';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import ChoiceGroup from '../components/ChoiceGroup.js';
import Notice from '../components/Notice.js';
import Screen from '../components/Screen.js';
import StockLabel from '../components/StockLabel.js';
import TextField from '../components/TextField.js';
import { reasonsOf } from '../api/client.js';
import { addFavourite, favouriteFailure, isFavourite, removeFavourite } from '../favourites/api.js';
import { addToCart } from '../cart/add.js';
import { refusal } from '../cart/messages.js';
import { canonicalQuantity } from '../cart/rules.js';
import { catalogueFailure, cleanQuantity, formatPaise, pickText, priceQuery } from '../catalogue/rules.js';
import { usePreferences } from '../i18n/LanguageProvider.js';

/**
 * M11. One product: its text, the selling options (variants), a price check for a chosen quantity, and "Add to cart". The price always
 * comes from the server for this account's type and address; there is no price on the phone to fall back to. The cart is the server's:
 * adding reads it, adds the line and saves it back, and the cart screen shows what the server priced.
 */
const attributeLines = (variant, language) =>
  Object.entries(variant?.attributes ?? {}).map(([name, value]) => {
    const hindi = language === 'hi' ? variant.attributesHi?.[name] : null;
    return hindi ? `${hindi.name}: ${hindi.value}` : `${name}: ${value}`;
  });

export default function ProductScreen({ navigation, route }) {
  const { t, language } = usePreferences();
  const { api } = useAuth();
  const { id, customerType } = route.params ?? {};
  const [product, setProduct] = useState(null);
  const [phase, setPhase] = useState('loading'); // loading | ready | failed
  const [failure, setFailure] = useState(null);
  const [variantId, setVariantId] = useState(undefined);
  const [quantity, setQuantity] = useState('1');
  const [quote, setQuote] = useState(null);
  const [quoteFailure, setQuoteFailure] = useState(null);
  const [quoting, setQuoting] = useState(false);
  const [qError, setQError] = useState(null);
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState(null); // { quantity, unit, name } of the last line put in the cart
  const [addProblem, setAddProblem] = useState(null);
  const [favourite, setFavourite] = useState(null); // null = not known yet
  const [favProblem, setFavProblem] = useState(null);

  const load = useCallback(async () => {
    setPhase('loading');
    const res = await api.get(`/catalogue/products/${encodeURIComponent(id)}`, { auth: 'required', query: { customerType } });
    if (!res.ok) {
      setFailure(catalogueFailure(res.status, res.code, reasonsOf(res)));
      setPhase('failed');
      return;
    }
    setProduct(res.data);
    setVariantId(res.data.variants?.length === 1 ? res.data.variants[0].id : undefined);
    setPhase('ready');
  }, [api, id, customerType]);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    let live = true;
    isFavourite(api, id).then(r => {
      if (live && r.ok) setFavourite(r.favourite);
    });
    return () => {
      live = false;
    };
  }, [api, id]);

  async function toggleFavourite() {
    setFavProblem(null);
    const res = await (favourite ? removeFavourite(api, id) : addFavourite(api, id));
    if (res.ok) setFavourite(!favourite);
    else setFavProblem(favouriteFailure(res.status, res.code, res.errors));
  }

  // A changed choice makes an earlier price stale: it is dropped, never shown beside the new choice.
  const pickVariant = v => {
    setVariantId(v);
    setQuote(null);
    setQuoteFailure(null);
    setAdded(null);
    setAddProblem(null);
  };
  const typeQuantity = q => {
    setQuantity(q);
    setQuote(null);
    setQuoteFailure(null);
    setQError(null);
    setAdded(null);
    setAddProblem(null);
  };

  async function add() {
    const clean = canonicalQuantity(quantity);
    if (!clean) return setQError('QUANTITY_INVALID');
    if (product.variants?.length > 0 && !variantId) return setAddProblem(t('cat_err_chooseOption'));
    setAdding(true);
    setAdded(null);
    setAddProblem(null);
    const out = await addToCart(api, { productId: id, variantId, quantity: clean, unitCode: product.unitCode, customerType });
    setAdding(false);
    if (out.ok) return setAdded({ quantity: clean, unit: product.unitCode, name: pickText(product.name, language) });
    if (out.reason === 'typeDiffers') return setAddProblem(t('cart_err_typeDiffers', { type: t(`type_${out.cartType}`) }));
    if (out.reason) return setAddProblem(t(`cart_err_${out.reason}`));
    return setAddProblem(refusal(t, out.res).text);
  }

  async function checkPrice() {
    const clean = cleanQuantity(quantity);
    if (!clean) return setQError('QUANTITY_INVALID');
    if (product.variants?.length > 0 && !variantId) return setQuoteFailure('chooseOption');
    setQuoting(true);
    setQuote(null);
    setQuoteFailure(null);
    const res = await api.get(`/catalogue/products/${encodeURIComponent(id)}/price`, {
      auth: 'required',
      query: priceQuery({ variantId, quantity: clean, unitCode: product.unitCode, customerType }),
    });
    setQuoting(false);
    if (res.ok) setQuote(res.data);
    else setQuoteFailure(catalogueFailure(res.status, res.code, reasonsOf(res)));
  }

  const variants = product?.variants ?? [];
  return (
    <Screen>
      <Brand />
      <Button kind="text" label={t('back')} onPress={() => navigation.goBack()} testID="product-back" />
      {phase === 'loading' ? <ActivityIndicator accessibilityLabel={t('loading')} /> : null}
      {phase === 'failed' ? (
        <>
          <Notice kind="danger" title={t('cat_failedTitle')}>
            {t(`cat_err_${failure ?? 'failed'}`)}
          </Notice>
          <Button kind="secondary" label={t('retry')} onPress={load} testID="product-retry" />
        </>
      ) : null}
      {phase === 'ready' ? (
        <>
          <AppText variant="heading" testID="product-heading">
            {pickText(product.name, language)}
          </AppText>
          <StockLabel availability={product.availability} testID="product-stock" />
          {(product.imageAssetIds ?? []).map((assetId, i) => (
            <Image
              key={assetId}
              testID={`product-picture-${i}`}
              source={api.assetSource(assetId)}
              accessible
              accessibilityLabel={pickText(product.name, language)}
              style={styles.picture}
              resizeMode="contain"
            />
          ))}
          {favourite !== null ? (
            <Button
              kind="secondary"
              label={favourite ? t('fav_saved') : t('fav_add')}
              onPress={toggleFavourite}
              testID="product-favourite"
            />
          ) : null}
          {favProblem ? (
            <Notice kind="danger" testID="product-favourite-problem">
              {t(favProblem)}
            </Notice>
          ) : null}
          <AppText variant="small">{`${t('cat_sku')}: ${product.sku} · ${t('cat_unit')}: ${product.unitCode}`}</AppText>
          {pickText(product.description, language) ? <AppText>{pickText(product.description, language)}</AppText> : null}
          {pickText(product.storageInstructions, language) ? (
            <View>
              <AppText variant="small">{t('cat_storage')}</AppText>
              <AppText>{pickText(product.storageInstructions, language)}</AppText>
            </View>
          ) : null}
          {pickText(product.qualityInformation, language) ? (
            <View>
              <AppText variant="small">{t('cat_quality')}</AppText>
              <AppText>{pickText(product.qualityInformation, language)}</AppText>
            </View>
          ) : null}

          {variants.length > 1 ? (
            <ChoiceGroup
              label={t('cat_option')}
              options={variants.map(v => ({ value: v.id, label: pickText(v.name, language) }))}
              value={variantId}
              onChange={pickVariant}
            />
          ) : null}
          {variants.length === 1 ? <AppText>{`${t('cat_option')}: ${pickText(variants[0].name, language)}`}</AppText> : null}
          {/* The chosen option's attributes, as the farm typed them in each language (PRD 9.2). */}
          {attributeLines(variants.find(v => v.id === variantId), language).map(line => (
            <AppText key={line} variant="small">
              {line}
            </AppText>
          ))}

          <TextField
            testID="product-quantity"
            label={`${t('cat_quantity')} (${product.unitCode})`}
            value={quantity}
            onChangeText={typeQuantity}
            keyboardType="decimal-pad"
            // the field starts with a number in it: tapping it selects that number, so typing replaces it (2 does not become 12)
            selectTextOnFocus
            error={qError ?? undefined}
            hint={t('cat_quantityHint')}
          />
          <Button label={t('cat_checkPrice')} onPress={checkPrice} busy={quoting} testID="product-check-price" />

          {quote ? (
            <Notice kind="success" title={t('cat_priceTitle')} testID="product-quote">
              {`${t('cat_unitPrice')}: ${formatPaise(quote.unitPricePaise)}\n${t('cat_lineTotal')}: ${formatPaise(quote.lineTotalPaise)}${quote.gstIncluded === false ? '' : `\n${t('cat_gstIncluded')}`}`}
            </Notice>
          ) : null}
          {quoteFailure ? (
            <Notice kind={quoteFailure === 'noPrice' ? 'warning' : 'danger'} title={t('cat_priceTitle')} testID="product-quote-error">
              {t(`cat_err_${quoteFailure}`)}
            </Notice>
          ) : null}
          {product.orderable === false ? (
            <Notice kind="warning" testID="product-not-orderable">
              {t('cat_notOrderable')}
            </Notice>
          ) : (
            <Button label={t('cart_add')} onPress={add} busy={adding} testID="product-add" />
          )}
          {added ? (
            <>
              <Notice kind="success" title={t('cart_addedTitle')} testID="product-added">
                {t('cart_addedBody', { quantity: added.quantity, unit: added.unit, name: added.name })}
              </Notice>
              <Button kind="secondary" label={t('cart_view')} onPress={() => navigation.navigate('Cart')} testID="product-view-cart" />
            </>
          ) : null}
          {addProblem ? (
            <Notice kind="danger" testID="product-add-problem">
              {addProblem}
            </Notice>
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  picture: { width: '100%', height: 220, borderRadius: 8, marginBottom: 8 },
});
