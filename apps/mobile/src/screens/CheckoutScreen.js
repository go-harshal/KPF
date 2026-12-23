import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { newKey } from '../api/client.js';
import { useAuth } from '../app/AuthProvider.js';
import AdvanceDate from '../components/AdvanceDate.js';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import CheckRow from '../components/CheckRow.js';
import ChoiceGroup from '../components/ChoiceGroup.js';
import MoneyRow from '../components/MoneyRow.js';
import Notice from '../components/Notice.js';
import PickupInfo from '../components/PickupInfo.js';
import Screen from '../components/Screen.js';
import TextField from '../components/TextField.js';
import { loadCart, loadMe, placeOrder, requestQuote, saveCart } from '../cart/api.js';
import { refusal } from '../cart/messages.js';
import { addressLines, cartBody, cartFailure, checkoutBlock, linesForSave, EMPTY_BILLING, checkBilling } from '../cart/rules.js';
import { formatPaise } from '../catalogue/rules.js';
import { loadDocument } from '../data/cms.js';
import { loadPickup } from '../data/contact.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { useTheme } from '../theme/useTheme.js';

const TOTAL_FIELDS = ['subtotalPaise', 'discountPaise', 'gstIncludedPaise', 'totalPaise'];

/**
 * M13. The last look before an order is placed: the address and account type it will be priced for, the server's total, and one tick to
 * confirm both. Placing asks the server for a quote and then places the order from that quote with a retry-safe key, so a lost answer or
 * a second tap cannot make two orders. If the quote's total is not the one on screen the new total is shown and the person taps again:
 * nothing is placed at a price they have not seen. The order is never approved here; it waits for the farm (PRD 12.2).
 */
export default function CheckoutScreen({ navigation }) {
  const { t } = usePreferences();
  const { api } = useAuth();
  const { colors, layout } = useTheme();
  const [cart, setCart] = useState(null);
  const [me, setMe] = useState(null);
  const [terms, setTerms] = useState({ status: 'loading' });
  const [phase, setPhase] = useState('loading'); // loading | ready | failed
  const [failure, setFailure] = useState(null);
  const [choosing, setChoosing] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [gstin, setGstin] = useState('');
  const [billElsewhere, setBillElsewhere] = useState(false);
  const [billing, setBilling] = useState(EMPTY_BILLING);
  const [billingTried, setBillingTried] = useState(false); // errors show only after a try, not while first typing
  const [busy, setBusy] = useState(false);
  const [pickup, setPickup] = useState(null);
  const [wanted, setWanted] = useState(''); // the day asked for, YYYY-MM-DD, or none
  const [notice, setNotice] = useState(null); // { kind, text }
  const attempt = useRef(null); // { quote, key } for the basket as it was quoted; dropped as soon as the basket changes

  const load = useCallback(async () => {
    loadPickup(api).then(setPickup);
    const [c, m, d] = await Promise.all([loadCart(api), loadMe(api), loadDocument(api, 'terms')]);
    const bad = !c.ok ? c.res : !m.ok ? m : null;
    if (bad) {
      setFailure(cartFailure(bad.status, bad.code, bad.errors));
      setPhase('failed');
      return;
    }
    setCart(c.cart);
    setMe(m.data);
    setTerms(d);
    setFailure(null);
    setPhase('ready');
  }, [api]);
  // Read again whenever the screen comes into view (after reading the Terms, or going back to the cart).
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const addresses = (me?.addresses ?? []).filter(a => a.isActive !== false);
  const here = addresses.find(a => a.id === cart?.addressId) ?? null;
  const approved = me?.approvedCustomerTypes ?? [];
  const block = checkoutBlock(cart);

  // Another address or account type changes the prices, so it is saved (the server prices it) and the confirmation starts again.
  async function changeBasket(over) {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    const res = await saveCart(
      api,
      cartBody({
        cart,
        addressId: over.addressId ?? cart.addressId,
        customerType: over.customerType ?? cart.selectedCustomerType,
        lines: cart.lines,
        couponCodes: cart.couponCodes,
      }),
    );
    setBusy(false);
    if (res.ok) {
      setCart(res.data);
      setChoosing(false);
      setConfirmed(false);
      attempt.current = null;
      return;
    }
    const { key, text } = refusal(t, res, cart.couponCodes);
    setNotice({ kind: key === 'changed' ? 'warning' : 'danger', text });
    if (key === 'changed') await load();
  }

  // GSTIN is optional (owner 2026-12-19): empty is fine; if something is typed it must have the 15-character shape. No checksum is claimed.
  const gstinClean = gstin.trim().toUpperCase();
  const gstinBad = gstinClean !== '' && !/^[0-9A-Z]{15}$/.test(gstinClean);

  const bill = billElsewhere ? checkBilling(billing) : null;
  const billBad = bill !== null && Object.keys(bill.errors).length > 0;
  const billField = (name, label, more) => (
    <TextField
      testID={`checkout-bill-${name}`}
      label={label}
      value={billing[name]}
      onChangeText={v => {
        setBilling(b => ({ ...b, [name]: v }));
        attempt.current = null; // the quote carries the billing address
      }}
      error={billingTried ? bill?.errors[name] : undefined}
      {...more}
    />
  );

  async function place() {
    if (busy || !confirmed || terms.status !== 'ok' || block || gstinBad) return;
    if (billBad) {
      setBillingTried(true);
      return;
    }
    setBusy(true);
    setNotice(null);
    let a = attempt.current;
    if (!a) {
      const q = await requestQuote(api, {
        addressId: cart.addressId,
        selectedCustomerType: cart.selectedCustomerType,
        lines: linesForSave(cart.lines),
        couponCodes: cart.couponCodes ?? [],
        ...(gstinClean ? { gstin: gstinClean } : {}),
        ...(bill ? { billingAddress: bill.body } : {}),
      });
      if (!q.ok) {
        setBusy(false);
        setNotice({ kind: 'danger', text: refusal(t, q, cart.couponCodes).text });
        return;
      }
      a = { quote: q.data, key: newKey() };
      attempt.current = a;
      if (TOTAL_FIELDS.some(f => q.data[f] !== cart[f])) {
        // The server's total is not the one the person saw: show it and wait for another tap.
        setCart(c => ({ ...c, ...Object.fromEntries(TOTAL_FIELDS.map(f => [f, q.data[f]])) }));
        setNotice({ kind: 'warning', text: t('co_priceChanged', { total: formatPaise(q.data.totalPaise) }) });
        setBusy(false);
        return;
      }
    }
    const res = await placeOrder(
      api,
      {
        quoteId: a.quote.quoteId,
        quoteHash: a.quote.quoteHash,
        acceptedTermsVersion: terms.version,
        ...(wanted ? { requestedDate: wanted } : {}),
      },
      a.key,
    );
    setBusy(false);
    if (res.ok) {
      attempt.current = null;
      navigation.reset({ index: 1, routes: [{ name: 'Catalogue' }, { name: 'OrderPlaced', params: { order: res.data } }] });
      return;
    }
    const { key, text } = refusal(t, res, cart.couponCodes);
    // A lost connection keeps the quote and its key: pressing again can only ever give the one order. Any other refusal ends this quote.
    if (key !== 'network') attempt.current = null;
    // The day is no longer one the farm accepts (closed, too far, past the cut-off): say so and let them choose again.
    const badDay = res.errors?.some(e => e.path === 'requestedDate');
    if (badDay) setWanted('');
    setNotice({ kind: 'danger', text: badDay ? t('co_dateRefused') : text });
    if (key === 'quoteStale' || key === 'couponGone') await load();
  }

  const termsReady = terms.status === 'ok';
  return (
    <Screen>
      <Brand />
      <Button kind="text" label={t('co_backToCart')} onPress={() => navigation.goBack()} testID="checkout-back" />
      <AppText variant="heading" testID="checkout-heading">
        {t('co_title')}
      </AppText>
      <AppText variant="small">{t('co_subtitle')}</AppText>

      {phase === 'loading' ? <ActivityIndicator accessibilityLabel={t('loading')} /> : null}
      {phase === 'failed' ? (
        <>
          <Notice kind="danger" title={t('co_loadFailedTitle')}>
            {t(`cart_err_${failure ?? 'failed'}`)}
          </Notice>
          <Button kind="secondary" label={t('retry')} onPress={load} testID="checkout-retry" />
        </>
      ) : null}
      {notice ? (
        <Notice kind={notice.kind} testID="checkout-notice">
          {notice.text}
        </Notice>
      ) : null}

      {phase === 'ready' && block === 'empty' ? (
        <View testID="checkout-empty">
          <AppText variant="heading">{t('cart_empty')}</AppText>
          <Button kind="secondary" label={t('cart_toCatalogue')} onPress={() => navigation.navigate('Catalogue')} testID="checkout-browse" />
        </View>
      ) : null}

      {phase === 'ready' && block !== 'empty' ? (
        <>
          <AppText variant="small" style={styles.label}>
            {t('co_address')}
          </AppText>
          {here ? (
            <View testID="checkout-address">
              {addressLines(here).map(l => (
                <AppText key={l}>{l}</AppText>
              ))}
            </View>
          ) : (
            <Notice kind="warning">{t('co_noAddress')}</Notice>
          )}
          <AppText variant="small" tone="muted">
            {t('co_addressNote')}
          </AppText>
          <PickupInfo />
          {addresses.length > 1 && !choosing ? (
            <Button kind="text" label={t('co_change')} onPress={() => setChoosing(true)} testID="checkout-change-address" />
          ) : null}
          {choosing ? (
            <View accessibilityRole="radiogroup" accessibilityLabel={t('co_changeAddress')} style={styles.list}>
              <AppText variant="small" style={styles.label}>
                {t('co_changeAddress')}
              </AppText>
              {addresses.map(a => {
                const on = a.id === cart.addressId;
                return (
                  <Pressable
                    key={a.id}
                    testID={`checkout-address-${a.id}`}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on }}
                    accessibilityLabel={addressLines(a).join('. ')}
                    onPress={() => (on ? setChoosing(false) : changeBasket({ addressId: a.id }))}
                    style={[
                      styles.option,
                      {
                        borderColor: on ? colors.primary : colors.controlBorder,
                        borderWidth: on ? 2 : 1,
                        backgroundColor: on ? colors.primary2 : colors.surface,
                        borderRadius: layout.radius,
                        minHeight: layout.controlHeight,
                      },
                    ]}>
                    {addressLines(a).map((l, i) => (
                      <AppText key={l} style={{ fontWeight: on && i === 0 ? '700' : '400' }}>
                        {on && i === 0 ? '✓ ' : ''}
                        {l}
                      </AppText>
                    ))}
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          {approved.length > 1 ? (
            <ChoiceGroup
              label={t('co_orderAs')}
              options={approved.map(x => ({ value: x, label: t(`type_${x}`) }))}
              value={cart.selectedCustomerType}
              onChange={v => (v === cart.selectedCustomerType ? undefined : changeBasket({ customerType: v }))}
            />
          ) : (
            <View testID="checkout-type">
              <AppText variant="small" style={styles.label}>
                {t('co_orderAs')}
              </AppText>
              <AppText>{t(`type_${cart.selectedCustomerType}`)}</AppText>
            </View>
          )}

          <AppText variant="heading" style={styles.section}>
            {t('co_payment')}
          </AppText>
          <MoneyRow testID="checkout-subtotal" label={t('cart_subtotal')} value={formatPaise(cart.subtotalPaise)} />
          {cart.discountPaise > 0 ? <MoneyRow testID="checkout-discount" label={t('cart_discount')} value={`− ${formatPaise(cart.discountPaise)}`} /> : null}
          <MoneyRow testID="checkout-gst" label={t('cart_gstLine')} value={formatPaise(cart.gstIncludedPaise)} />
          <MoneyRow testID="checkout-total" label={t('co_amountPayable')} value={formatPaise(cart.totalPaise)} strong />
          <AppText variant="small" tone="muted">
            {t('cart_noCharges')}
          </AppText>
          <AppText variant="small" tone="muted">
            {t('co_afterApproval')}
          </AppText>

          {block === 'noPrice' ? (
            <Notice kind="warning" testID="checkout-blocked">
              {t('cart_blockedNoPrice')}
            </Notice>
          ) : null}
          {terms.status === 'missing' ? <Notice kind="warning" testID="checkout-terms-missing">{t('co_termsMissing')}</Notice> : null}
          {terms.status === 'failed' ? (
            <>
              <Notice kind="danger" testID="checkout-terms-failed">
                {t('co_termsFailed')}
              </Notice>
              <Button kind="secondary" label={t('retry')} onPress={load} testID="checkout-terms-retry" />
            </>
          ) : null}
          {termsReady ? (
            <>
              <AppText variant="small" testID="checkout-terms">
                {t('co_terms', { version: terms.version })}
              </AppText>
              <Button kind="text" label={t('co_readTerms')} onPress={() => navigation.navigate('Document', { key: 'terms' })} testID="checkout-read-terms" />
            </>
          ) : null}

          <AdvanceDate
            pickup={pickup}
            value={wanted}
            onChange={v => {
              setWanted(v);
              attempt.current = null; // a different request needs a new key
            }}
          />
          <TextField
            testID="checkout-gstin"
            label={t('gstin')}
            optional
            value={gstin}
            onChangeText={v => {
              setGstin(v.toUpperCase());
              attempt.current = null; // the quote carries the GSTIN, so a changed one needs a new quote
            }}
            error={gstinBad ? 'GSTIN_NOT_VALID' : undefined}
            hint={t('co_gstinHint')}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={15}
          />
          <CheckRow
            testID="checkout-bill-elsewhere"
            label={t('co_billDifferent')}
            checked={billElsewhere}
            onChange={v => {
              setBillElsewhere(v);
              setBillingTried(false);
              attempt.current = null;
            }}
          />
          {billElsewhere ? (
            <>
              <AppText variant="small" tone="muted">
                {t('co_billHint')}
              </AppText>
              {billField('addressLine1', t('addressLine1'), { maxLength: 200 })}
              {billField('addressLine2', t('addressLine2'), { optional: true, maxLength: 200 })}
              {billField('city', t('co_billCity'), { maxLength: 80 })}
              {billField('state', t('state'), { maxLength: 60 })}
              {billField('pinCode', t('pinCode'), { keyboardType: 'number-pad', maxLength: 6 })}
              {billingTried && billBad ? (
                <Notice kind="danger" testID="checkout-bill-wrong">
                  {t('co_billWrong')}
                </Notice>
              ) : null}
            </>
          ) : null}
          <CheckRow testID="checkout-confirm" label={t('co_confirm')} checked={confirmed} onChange={setConfirmed} />
          <Button
            label={t('co_place')}
            onPress={place}
            busy={busy}
            disabled={!confirmed || !termsReady || block !== null || !here || gstinBad}
            testID="checkout-place"
          />
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  label: { fontWeight: '600', marginTop: 12, marginBottom: 4 },
  section: { marginTop: 16 },
  list: { gap: 8, marginTop: 8 },
  option: { paddingHorizontal: 14, paddingVertical: 8, justifyContent: 'center' },
});
