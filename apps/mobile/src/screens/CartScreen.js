import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../app/AuthProvider.js';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import MoneyRow from '../components/MoneyRow.js';
import Notice from '../components/Notice.js';
import Screen from '../components/Screen.js';
import TextField from '../components/TextField.js';
import { emptyCart } from '../cart/add.js';
import { loadCart, saveCart } from '../cart/api.js';
import LineSummary from '../cart/LineSummary.js';
import { refusal } from '../cart/messages.js';
import {
  MAX_CODES,
  cartBody,
  cartFailure,
  checkoutBlock,
  cleanCode,
  lineKey,
  stepQuantity,
  unappliedCodes,
  withQuantity,
  withoutLine,
} from '../cart/rules.js';
import { formatPaise, pickText } from '../catalogue/rules.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { useTheme } from '../theme/useTheme.js';

/**
 * M12. The cart the server holds for this account. Every change (a step up or down, a removed line, a coupon) is saved at once and the
 * server's answer, with its own prices, replaces what is on screen; the phone never adds up money. A cart that was changed somewhere
 * else (412) is reloaded. Stock is shown as a note only: the farm checks it when it reviews the order.
 */
export default function CartScreen({ navigation }) {
  const { t, language } = usePreferences();
  const { api } = useAuth();
  const { colors, layout } = useTheme();
  const [cart, setCart] = useState(null);
  const [phase, setPhase] = useState('loading'); // loading | ready | failed
  const [failure, setFailure] = useState(null);
  const [emptying, setEmptying] = useState(false); // asking before the whole cart is emptied
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState(null); // { kind, text }
  const [code, setCode] = useState('');
  const [codeProblem, setCodeProblem] = useState(null);

  const load = useCallback(async () => {
    const got = await loadCart(api);
    if (!got.ok) {
      setFailure(cartFailure(got.res.status, got.res.code, got.res.errors));
      setPhase('failed');
      return;
    }
    setCart(got.cart);
    setFailure(null);
    setPhase('ready');
  }, [api]);
  // The server is the only truth: the cart is read again every time the screen comes into view.
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  // Save a changed cart; the answer replaces the screen. A refusal is explained and leaves the cart as it was.
  async function change({ lines, couponCodes }) {
    if (saving || !cart) return null;
    setSaving(true);
    setNotice(null);
    setCodeProblem(null);
    const sent = couponCodes ?? cart.couponCodes ?? [];
    const res = await saveCart(
      api,
      cartBody({ cart, addressId: cart.addressId, customerType: cart.selectedCustomerType, lines, couponCodes: sent }),
    );
    setSaving(false);
    if (res.ok) {
      setCart(res.data);
      return { cart: res.data, sent };
    }
    const { key, text } = refusal(t, res, sent);
    if (key === 'coupon') setCodeProblem(text);
    else {
      setNotice({ kind: key === 'changed' ? 'warning' : 'danger', text });
      if (key === 'changed') await load();
    }
    return null;
  }

  const lines = cart?.lines ?? [];
  const step = (line, direction) => {
    const next = stepQuantity(line.quantity, direction);
    if (next) change({ lines: withQuantity(lines, lineKey(line), next) });
  };
  const remove = line => change({ lines: withoutLine(lines, lineKey(line)) });

  async function emptyAll() {
    if (saving || !cart) return;
    setSaving(true);
    setNotice(null);
    setCodeProblem(null);
    const out = await emptyCart(api, cart);
    setSaving(false);
    setEmptying(false);
    if (out.ok) return setCart(out.cart);
    if (out.reason) return setNotice({ kind: 'danger', text: t(`cart_err_${out.reason}`) });
    const { key, text } = refusal(t, out.res);
    setNotice({ kind: key === 'changed' ? 'warning' : 'danger', text });
    if (key === 'changed') await load();
    return undefined;
  }

  async function applyCode() {
    const clean = cleanCode(code);
    const have = cart?.couponCodes ?? [];
    if (!clean) return setCodeProblem(t('cart_couponRefused', { code: code.trim() || '—', reasons: t('cpn_CODE_FORMAT') }));
    if (have.includes(clean)) return setCodeProblem(t('cart_couponRefused', { code: clean, reasons: t('cpn_DUPLICATE_CODE') }));
    if (have.length >= MAX_CODES) return setCodeProblem(t('cart_couponRefused', { code: clean, reasons: t('cpn_TOO_MANY_CODES') }));
    const done = await change({ lines, couponCodes: [...have, clean] });
    if (!done) return undefined;
    setCode('');
    const kept = unappliedCodes(done.sent, done.cart);
    if (kept.length > 0) setNotice({ kind: 'info', text: t('cart_couponNotApplied', { code: kept.join(', ') }) });
    return undefined;
  }
  const dropCode = c => change({ lines, couponCodes: (cart?.couponCodes ?? []).filter(x => x !== c) });

  const block = checkoutBlock(cart);
  // With no priced line the server's totals are all zero, which is not a price: a dash is shown instead.
  const total = paise => formatPaise(lines.some(l => Number.isInteger(l.unitPricePaise)) ? paise : null);
  return (
    <Screen>
      <Brand />
      <Button kind="text" label={t('back')} onPress={() => navigation.goBack()} testID="cart-back" />
      <AppText variant="heading" testID="cart-heading">
        {t('cart_title')}
      </AppText>
      <AppText variant="small">{t('cart_subtitle')}</AppText>

      {phase === 'loading' ? <ActivityIndicator accessibilityLabel={t('loading')} /> : null}
      {phase === 'failed' ? (
        <>
          <Notice kind="danger" title={t('cart_loadFailedTitle')}>
            {t(`cart_err_${failure ?? 'failed'}`)}
          </Notice>
          <Button kind="secondary" label={t('retry')} onPress={load} testID="cart-retry" />
        </>
      ) : null}
      {notice ? (
        <Notice kind={notice.kind} testID="cart-notice">
          {notice.text}
        </Notice>
      ) : null}

      {phase === 'ready' && lines.length === 0 ? (
        <View testID="cart-empty">
          <AppText variant="heading">{t('cart_empty')}</AppText>
          <AppText>{t('cart_emptyBody')}</AppText>
          <Button kind="secondary" label={t('cart_toCatalogue')} onPress={() => navigation.navigate('Catalogue')} testID="cart-browse" />
        </View>
      ) : null}

      {phase === 'ready' && lines.length > 0
        ? lines.map(line => {
            const key = lineKey(line);
            const name = pickText(line.productName, language) || t('cart_unknownItem');
            const priced = Number.isInteger(line.unitPricePaise);
            return (
              <View key={key} testID={`cart-line-${key}`} style={[styles.card, { borderColor: colors.line, backgroundColor: colors.surface, borderRadius: layout.radius }]}>
                <LineSummary line={line} />
                {!priced ? <AppText variant="small" tone="danger">{t(line.orderable === false ? 'cart_err_notOrderable' : 'cart_noPriceLine')}</AppText> : null}
                {line.availability === 'UNAVAILABLE' ? <AppText variant="small" tone="muted">{t('cart_stockNote')}</AppText> : null}
                <View style={styles.controls}>
                  <Pressable
                    testID={`cart-less-${key}`}
                    accessibilityRole="button"
                    accessibilityLabel={t('cart_less', { name })}
                    accessibilityState={{ disabled: saving || !stepQuantity(line.quantity, -1) }}
                    disabled={saving || !stepQuantity(line.quantity, -1)}
                    onPress={() => step(line, -1)}
                    style={[styles.stepper, { borderColor: colors.controlBorder, borderRadius: layout.radius, minHeight: layout.controlHeight, opacity: stepQuantity(line.quantity, -1) ? 1 : 0.4 }]}>
                    <AppText style={styles.stepText}>−</AppText>
                  </Pressable>
                  <AppText testID={`cart-qty-${key}`} accessibilityLabel={t('cart_qty', { name })} style={styles.qty}>
                    {line.quantity}
                  </AppText>
                  <Pressable
                    testID={`cart-more-${key}`}
                    accessibilityRole="button"
                    accessibilityLabel={t('cart_more', { name })}
                    accessibilityState={{ disabled: saving || !stepQuantity(line.quantity, 1) }}
                    disabled={saving || !stepQuantity(line.quantity, 1)}
                    onPress={() => step(line, 1)}
                    style={[styles.stepper, { borderColor: colors.controlBorder, borderRadius: layout.radius, minHeight: layout.controlHeight }]}>
                    <AppText style={styles.stepText}>+</AppText>
                  </Pressable>
                  <Pressable
                    testID={`cart-remove-${key}`}
                    accessibilityRole="button"
                    accessibilityLabel={t('cart_removeItem', { name })}
                    accessibilityState={{ disabled: saving }}
                    disabled={saving}
                    onPress={() => remove(line)}
                    style={[styles.removeBtn, { minHeight: layout.controlHeight }]}>
                    <AppText style={{ color: colors.danger, fontWeight: '600' }}>{t('cart_remove')}</AppText>
                  </Pressable>
                </View>
              </View>
            );
          })
        : null}

      {phase === 'ready' && lines.length > 0 ? (
        <>
          <AppText variant="heading" style={styles.section}>
            {t('cart_summary')}
          </AppText>
          <MoneyRow testID="cart-subtotal" label={t('cart_subtotal')} value={total(cart.subtotalPaise)} />
          {cart.discountPaise > 0 ? <MoneyRow testID="cart-discount" label={t('cart_discount')} value={`− ${formatPaise(cart.discountPaise)}`} /> : null}
          <MoneyRow testID="cart-gst" label={t('cart_gstLine')} value={total(cart.gstIncludedPaise)} />
          <MoneyRow testID="cart-total" label={t('cart_total')} value={total(cart.totalPaise)} strong />
          <AppText variant="small" tone="muted">
            {t('cart_noCharges')}
          </AppText>

          {(cart.couponCodes ?? []).length > 0 ? (
            <View accessibilityRole="list" accessibilityLabel={t('cart_couponsApplied')} style={styles.section}>
              <AppText variant="small" style={styles.bold}>
                {t('cart_couponsApplied')}
              </AppText>
              {cart.couponCodes.map(c => (
                <View key={c} style={styles.codeRow}>
                  <AppText testID={`cart-coupon-${c}`}>{c}</AppText>
                  <Pressable
                    testID={`cart-coupon-remove-${c}`}
                    accessibilityRole="button"
                    accessibilityLabel={t('cart_couponRemove', { code: c })}
                    disabled={saving}
                    onPress={() => dropCode(c)}
                    style={{ minHeight: layout.controlHeight, justifyContent: 'center' }}>
                    <AppText style={{ color: colors.danger, fontWeight: '600' }}>{t('cart_remove')}</AppText>
                  </Pressable>
                </View>
              ))}
            </View>
          ) : null}

          <TextField
            testID="cart-code"
            label={t('cart_coupon')}
            optional
            value={code}
            onChangeText={v => {
              setCode(v);
              setCodeProblem(null);
            }}
            autoCapitalize="characters"
            autoCorrect={false}
            hint={t('cart_couponHint')}
          />
          {codeProblem ? (
            <Notice kind="danger" testID="cart-code-problem">
              {codeProblem}
            </Notice>
          ) : null}
          <Button kind="secondary" label={t('cart_couponApply')} onPress={applyCode} busy={saving} disabled={code.trim().length === 0} testID="cart-code-apply" />

          {block === 'noPrice' ? <Notice kind="warning" testID="cart-blocked">{t('cart_blockedNoPrice')}</Notice> : null}
          <Button label={t('cart_checkout')} onPress={() => navigation.navigate('Checkout')} disabled={saving || block !== null} testID="cart-checkout" />
          {emptying ? (
            <View testID="cart-empty-ask">
              <AppText>{t('cart_emptyAsk')}</AppText>
              <Button kind="secondary" label={t('cart_emptyConfirm')} onPress={emptyAll} busy={saving} testID="cart-empty-confirm" />
              <Button kind="text" label={t('cart_emptyKeep')} onPress={() => setEmptying(false)} testID="cart-empty-keep" />
            </View>
          ) : (
            <Button kind="text" label={t('cart_emptyAll')} onPress={() => setEmptying(true)} disabled={saving} testID="cart-empty-all" />
          )}
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, padding: 14, marginTop: 12, gap: 6 },
  controls: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 6 },
  stepper: { borderWidth: 1.5, minWidth: 48, alignItems: 'center', justifyContent: 'center' },
  stepText: { fontSize: 22, fontWeight: '700' },
  qty: { minWidth: 56, textAlign: 'center', fontWeight: '600' },
  removeBtn: { marginLeft: 'auto', justifyContent: 'center', paddingHorizontal: 8 },
  section: { marginTop: 16 },
  bold: { fontWeight: '700' },
  codeRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
});
