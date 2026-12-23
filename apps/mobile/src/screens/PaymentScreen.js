import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useAuth } from '../app/AuthProvider.js';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import MoneyRow from '../components/MoneyRow.js';
import Notice from '../components/Notice.js';
import Screen from '../components/Screen.js';
import { newKey } from '../api/client.js';
import { formatPaise } from '../catalogue/rules.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { createPayment, loadPayment, outcomeOf } from '../payments/api.js';
import { openCheckout } from '../payments/checkout.js';
import { useTheme } from '../theme/useTheme.js';

/** How long to wait before each look at the server after the payment window closes, in milliseconds. */
export const CHECK_DELAYS = [0, 2000, 3000, 5000];

const PROBLEMS = {
  NETWORK: 'cart_err_network',
  TIMEOUT: 'cart_err_network',
  PAYMENTS_NOT_CONFIGURED: 'pay_notSetUp',
  ORDER_NOT_PAYABLE: 'pay_notPayable',
  PRICE_HASH_MISMATCH: 'pay_priceMoved',
};

/**
 * M17 and M18. Pay one approved order in full (PRD 13.1) and show what happened (PRD 13.2). The payment is created by the server at the
 * price the order carries; the provider's window collects it; then the server is asked, more than once, what it actually received. A
 * person who closes the window, or whose bank is slow, is told so plainly and can check again. Nothing here marks an order paid.
 */
export default function PaymentScreen({ navigation, route }) {
  const { t } = usePreferences();
  const { api } = useAuth();
  const { colors, layout } = useTheme();
  const { orderId, orderNumber, priceHash, totalPaise } = route.params ?? {};
  const [state, setState] = useState('starting'); // starting | checking | paid | failed | open | closed | error
  const [payment, setPayment] = useState(null);
  const [problem, setProblem] = useState(null);
  const alive = useRef(true);
  const running = useRef(false);
  // A lost connection sends the same key again, so one tap can never make two provider orders.
  const key = useRef(null);

  const check = useCallback(
    async (id, { dismissed = false } = {}) => {
      setState('checking');
      let last = null;
      for (const delay of CHECK_DELAYS) {
        if (delay) await new Promise(done => setTimeout(done, delay));
        if (!alive.current) return;
        const res = await loadPayment(api, id);
        if (!alive.current) return;
        if (!res.ok) continue;
        last = res.data;
        setPayment(res.data);
        if (outcomeOf(res.data.status) !== 'open' || dismissed) break;
      }
      if (!last) return setState('open');
      const outcome = outcomeOf(last.status);
      setState(outcome === 'open' && dismissed && last.status !== 'AUTHORIZED' ? 'closed' : outcome);
    },
    [api],
  );

  const pay = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setProblem(null);
    setState('starting');
    key.current = key.current ?? newKey();
    const res = await createPayment(api, orderId, priceHash, key.current);
    if (!alive.current) return;
    if (!res.ok) {
      if (res.code !== 'NETWORK' && res.code !== 'TIMEOUT') key.current = null;
      setProblem(PROBLEMS[res.code] ?? 'cart_err_failed');
      setState('error');
      running.current = false;
      return;
    }
    key.current = null;
    const made = res.data;
    setPayment(made);
    let dismissed = false;
    // Money already on its way (or no key to open the window with) is only checked, never asked for twice.
    if (made.checkoutKeyId && made.status !== 'AUTHORIZED') {
      try {
        await openCheckout({
          key: made.checkoutKeyId,
          order_id: made.providerOrderId,
          amount: made.amountPaise,
          currency: made.currency,
          name: 'Kunal Poultry Farms',
          description: orderNumber,
          theme: { color: colors.primary },
        });
      } catch {
        dismissed = true; // closed, refused by the bank, or no payment app: the server still has the last word
      }
    }
    await check(made.id, { dismissed });
    running.current = false;
  }, [api, check, colors.primary, orderId, orderNumber, priceHash]);

  const started = useRef(false);
  useEffect(() => {
    alive.current = true;
    if (!started.current) {
      started.current = true;
      pay();
    }
    return () => {
      alive.current = false;
    };
  }, [pay]);

  const again = async () => {
    if (running.current || !payment) return;
    running.current = true;
    await check(payment.id);
    running.current = false;
  };
  const busy = state === 'starting' || state === 'checking';
  const reference = payment?.providerPaymentId ?? payment?.providerOrderId;
  return (
    <Screen>
      <Brand />
      <AppText variant="heading" testID="payment-heading">
        {t('pay_title')}
      </AppText>
      <View style={[styles.card, { borderColor: colors.line, backgroundColor: colors.surface, borderRadius: layout.radius }]}>
        <AppText selectable>{orderNumber}</AppText>
        <MoneyRow testID="payment-amount" label={t('pay_amount')} value={formatPaise(payment?.amountPaise ?? totalPaise)} strong />
      </View>
      {busy ? (
        <>
          <ActivityIndicator accessibilityLabel={t('loading')} />
          <AppText testID="payment-busy">{t(state === 'starting' ? 'pay_opening' : 'pay_checking')}</AppText>
        </>
      ) : null}
      {state === 'paid' ? (
        <Notice kind="success" title={t('pay_paidTitle')} testID="payment-paid">
          {t('pay_paidBody')}
        </Notice>
      ) : null}
      {state === 'failed' ? (
        <Notice kind="danger" title={t('pay_failedTitle')} testID="payment-failed">
          {t('pay_failedBody')}
        </Notice>
      ) : null}
      {state === 'closed' ? (
        <Notice kind="info" title={t('pay_closedTitle')} testID="payment-closed">
          {t('pay_closedBody')}
        </Notice>
      ) : null}
      {state === 'open' ? (
        <Notice kind="info" title={t('pay_openTitle')} testID="payment-open">
          {t('pay_openBody')}
        </Notice>
      ) : null}
      {state === 'error' ? (
        <Notice kind="danger" testID="payment-problem">
          {t(problem)}
        </Notice>
      ) : null}
      {reference && !busy ? (
        <AppText variant="small" testID="payment-reference" selectable>
          {`${t('pay_reference')}: ${reference}`}
        </AppText>
      ) : null}
      {['failed', 'closed', 'error'].includes(state) && problem !== 'pay_priceMoved' && problem !== 'pay_notPayable' ? (
        <Button label={t('pay_tryAgain')} onPress={pay} testID="payment-try-again" />
      ) : null}
      {['open', 'closed'].includes(state) ? <Button kind="secondary" label={t('pay_checkAgain')} onPress={again} testID="payment-check" /> : null}
      <Button kind="secondary" label={t('pay_backToOrder')} onPress={() => navigation.navigate('Order', { id: orderId })} disabled={state === 'starting'} testID="payment-back" />
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, padding: 16, marginVertical: 12, gap: 4 },
});
