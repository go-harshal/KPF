import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../app/AuthProvider.js';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import InvoiceCard from '../components/InvoiceCard.js';
import Button from '../components/Button.js';
import MoneyRow from '../components/MoneyRow.js';
import Notice from '../components/Notice.js';
import PickupInfo from '../components/PickupInfo.js';
import Screen from '../components/Screen.js';
import TextField from '../components/TextField.js';
import { newKey } from '../api/client.js';
import { addLinesToCart } from '../cart/add.js';
import { refusal } from '../cart/messages.js';
import { acceptPrice, cancelOrder, collectOrder, confirmCash, loadOrder } from '../cart/api.js';
import LineSummary from '../cart/LineSummary.js';
import { PROGRESS, cartFailure, progressIndex, statusKey, dayText } from '../cart/rules.js';
import { formatPaise } from '../catalogue/rules.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { useTheme } from '../theme/useTheme.js';

/** "2026-12-18 09:25" in the phone's own time: the same in both languages, no month names to get wrong. */
export function whenText(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

const DONE_TEXT = {
  accepted: 'od_acceptedDone',
  cancelled: 'od_cancelledDone',
  collected: 'od_collectedDone',
  again: 'od_againDone',
  cashYes: 'od_cashYesDone',
  cashNo: 'od_cashNoDone',
  cashSent: 'od_cashSentDone',
  cashHeld: 'od_cashHeldDone',
};
// A cash entry the farm still has to decide (cash taken by its representative): the order waits, with no paying or cancelling.
const CASH_NOTE = { CASH_PENDING_APPROVAL: 'od_cashPending', CASH_DISPUTED: 'od_cashChecking', CASH_REVERSED: 'od_cashChecking' };
// Nothing is left to collect in these.
const OVER = ['CANCELLED', 'REJECTED', 'COLLECTED', 'COMPLETED'];

/**
 * M15. One order: where it stands, the steps it goes through, its lines and its totals. Everything is read from the server each time the
 * screen opens (the farm changes the status). Times are shown only where the server gave one. A confirmed order with a changed total shows
 * old and new totals and an accept button (M16); an unpaid order can be cancelled with a reason. Payment Pending offers to pay online
 * (PaymentScreen, M17 and M18). Cash the farm has recorded is answered here: paid or not paid (PRD 13.3).
 */
export default function OrderScreen({ navigation, route }) {
  const { t } = usePreferences();
  const { api } = useAuth();
  const { colors, layout } = useTheme();
  const id = route.params?.id;
  const [order, setOrder] = useState(null);
  const [phase, setPhase] = useState('loading'); // loading | ready | failed
  const [failure, setFailure] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null); // 'accepted' | 'cancelled' | 'collected' | 'again' | 'cashYes' | 'cashNo'
  const [cashAnswer, setCashAnswer] = useState(null); // null | true (I paid) | false (I did not)
  const cashKey = useRef({ answer: null, key: null });
  const [problem, setProblem] = useState(null);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  // One retry key per attempt: a lost connection and a second tap send the same key, so the farm sees one acceptance or one cancel.
  const acceptKey = useRef(null);
  const cancelKey = useRef(null);
  const collectKey = useRef(null);
  const [collecting, setCollecting] = useState(false);
  const [againProblem, setAgainProblem] = useState(null); // text of why the items could not be put in the cart

  const load = useCallback(async () => {
    const res = await loadOrder(api, id);
    if (!res.ok) {
      setFailure(cartFailure(res.status, res.code, res.errors));
      setPhase('failed');
      return;
    }
    setOrder(res.data);
    setFailure(null);
    setPhase('ready');
  }, [api, id]);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const settle = async (res, kind) => {
    setBusy(false);
    if (res.ok) {
      acceptKey.current = null;
      cancelKey.current = null;
      collectKey.current = null;
      setProblem(null);
      setCancelling(false);
      setCollecting(false);
      setDone(kind);
      setOrder(res.data);
      return;
    }
    const f = cartFailure(res.status, res.code, res.errors);
    if (f !== 'network') {
      acceptKey.current = null;
      cancelKey.current = null;
      collectKey.current = null;
    }
    setProblem(f);
    if (f === 'changed' || f === 'priceMoved' || f === 'notCancellable' || f === 'statusMoved') await load();
  };
  const accept = async () => {
    if (busy || !order?.pendingPrice) return;
    setBusy(true);
    setProblem(null);
    acceptKey.current = acceptKey.current ?? newKey();
    settle(await acceptPrice(api, id, order.pendingPrice, acceptKey.current), 'accepted');
  };
  const collect = async () => {
    if (busy || !order) return;
    setBusy(true);
    setProblem(null);
    collectKey.current = collectKey.current ?? newKey();
    settle(await collectOrder(api, id, order.version, collectKey.current), 'collected');
  };
  const orderAgain = async () => {
    if (busy || !order) return;
    setBusy(true);
    setProblem(null);
    setAgainProblem(null);
    setDone(null);
    const out = await addLinesToCart(api, { lines: order.lines, customerType: order.selectedCustomerType });
    setBusy(false);
    if (out.ok) return setDone('again');
    if (out.reason === 'typeDiffers') return setAgainProblem(t('cart_err_typeDiffers', { type: t(`type_${out.cartType}`) }));
    if (out.reason) return setAgainProblem(t(`cart_err_${out.reason}`));
    setAgainProblem(refusal(t, out.res).text);
  };
  const answerCash = async () => {
    if (busy || cashAnswer === null || !order?.cashConfirmation) return;
    setBusy(true);
    setProblem(null);
    if (cashKey.current.answer !== cashAnswer) cashKey.current = { answer: cashAnswer, key: newKey() };
    const res = await confirmCash(api, order.cashConfirmation, cashAnswer, cashKey.current.key);
    setBusy(false);
    if (res.ok) {
      cashKey.current = { answer: null, key: null };
      setCashAnswer(null);
      // cash taken by the farm's representative still needs the farm's approval, or its check of a "no"
      const waits = res.data?.approvalMode === 'APPROVER_REQUIRED';
      setDone(cashAnswer ? (waits ? 'cashSent' : 'cashYes') : waits ? 'cashHeld' : 'cashNo');
      await load(); // the answer is the cash entry; the order is read again
      return;
    }
    const f = cartFailure(res.status, res.code, res.errors);
    if (f !== 'network') cashKey.current = { answer: null, key: null };
    setProblem(f);
    if (f === 'statusMoved' || f === 'changed') await load();
  };
  const cashWaiting = order?.status === 'PAYMENT_PENDING' && order.paymentStatus === 'CASH_AWAITING_CONFIRMATION' && Boolean(order.cashConfirmation);
  const cashNote = order ? CASH_NOTE[order.paymentStatus] : undefined;
  const reasonText = reason.trim();
  const reasonOk = reasonText.length >= 3 && reasonText.length <= 500;
  const cancel = async () => {
    if (busy || !order) return;
    if (!reasonOk) {
      setProblem('shortReason');
      return;
    }
    setBusy(true);
    setProblem(null);
    cancelKey.current = cancelKey.current ?? newKey();
    settle(await cancelOrder(api, id, reasonText, order.version, cancelKey.current), 'cancelled');
  };
  const canCollect = order && order.status === 'READY_FOR_PICKUP';
  const canCancel = order && !cashWaiting && !cashNote && ['PENDING_APPROVAL', 'CONFIRMED', 'PAYMENT_PENDING'].includes(order.status);
  const at = order ? progressIndex(order.status) : -1;
  const known = order ? statusKey(order.status) !== 'ost_UNKNOWN' : true;
  const message = order ? `od_msg_${known ? (order.status === 'STOCK_EXCEPTION' ? 'ON_HOLD' : order.status) : 'UNKNOWN'}` : '';
  const timeOf = step => (step === 'PENDING_APPROVAL' ? order?.createdAt : step === 'CONFIRMED' ? order?.approvedAt : undefined);
  return (
    <Screen>
      <Brand />
      <Button kind="text" label={t('back')} onPress={() => navigation.goBack()} testID="order-back" />
      <AppText variant="heading" testID="order-heading">
        {t('od_title')}
      </AppText>
      <AppText variant="small">{t('od_subtitle')}</AppText>

      {phase === 'loading' ? <ActivityIndicator accessibilityLabel={t('loading')} /> : null}
      {phase === 'failed' ? (
        <>
          <Notice kind="danger" title={t('od_loadFailedTitle')}>
            {t(`cart_err_${failure ?? 'failed'}`)}
          </Notice>
          <Button kind="secondary" label={t('retry')} onPress={load} testID="order-retry" />
        </>
      ) : null}

      {phase === 'ready' && order ? (
        <>
          <View style={[styles.card, { borderColor: colors.line, backgroundColor: colors.surface, borderRadius: layout.radius }]}>
            <AppText variant="heading" testID="order-number" selectable>
              {order.orderNumber}
            </AppText>
            <AppText testID="order-status" style={styles.bold}>
              {t(statusKey(order.status))}
            </AppText>
            <AppText testID="order-message">{t(message)}</AppText>
            {/* the day the farm set for collection (YYYY-MM-DD, the same in both languages) */}
            {order.collectionDate && !OVER.includes(order.status) ? (
              <AppText testID="order-collect-on" style={styles.bold}>{`${t('od_collectOn')}: ${dayText(order.collectionDate)}`}</AppText>
            ) : null}
            {order.requestedDate && !order.collectionDate && !OVER.includes(order.status) ? (
              <AppText testID="order-asked-for">{`${t('od_askedFor')}: ${dayText(order.requestedDate)}`}</AppText>
            ) : null}
            {OVER.includes(order.status) ? null : <PickupInfo />}
            {order.statusReason ? <AppText variant="small" testID="order-reason">{`${t('od_reason')}: ${order.statusReason}`}</AppText> : null}
          </View>
          {done ? (
            <Notice kind="success" testID="order-done">
              {t(DONE_TEXT[done])}
            </Notice>
          ) : null}
          {againProblem ? (
            <Notice kind="danger" testID="order-again-problem">
              {againProblem}
            </Notice>
          ) : null}
          {problem ? (
            <Notice kind="danger" testID="order-problem">
              {problem === 'shortReason' ? t('od_cancelShort') : t(`cart_err_${problem}`)}
            </Notice>
          ) : null}
          {order.status === 'CONFIRMED' && order.pendingPrice ? (
            <View style={[styles.card, { borderColor: colors.line, backgroundColor: colors.surface, borderRadius: layout.radius }]} testID="order-price-change">
              <AppText variant="heading">{t('od_priceTitle')}</AppText>
              <AppText>{t('od_priceBody')}</AppText>
              <MoneyRow testID="order-old-total" label={t('od_priceOld')} value={formatPaise(order.pendingPrice.previousTotalPaise)} />
              <MoneyRow testID="order-new-total" label={t('od_priceNew')} value={formatPaise(order.pendingPrice.totalPaise)} strong />
              {order.pendingPrice.lines.map(line => (
                <LineSummary key={`${line.productId}:${line.variantId ?? ''}`} line={line} testID={`order-new-line-${line.productId}:${line.variantId ?? ''}`} />
              ))}
              <Button label={t('od_accept')} onPress={accept} busy={busy} testID="order-accept" />
            </View>
          ) : null}
          {cashNote ? (
            <Notice kind="info" testID="order-cash-note">
              {t(cashNote)}
            </Notice>
          ) : null}
          {order.status === 'PAYMENT_PENDING' && !cashWaiting && !cashNote && order.priceHash ? (
            <Button
              label={t('od_pay', { amount: formatPaise(order.totalPaise) })}
              onPress={() => navigation.navigate('Payment', { orderId: order.id, orderNumber: order.orderNumber, priceHash: order.priceHash, totalPaise: order.totalPaise })}
              testID="order-pay"
            />
          ) : null}
          {cashWaiting ? (
            <View style={[styles.card, { borderColor: colors.line, backgroundColor: colors.surface, borderRadius: layout.radius }]} testID="order-cash">
              <AppText variant="heading">{t('od_cashTitle')}</AppText>
              <AppText testID="order-cash-body">{t('od_cashBody', { amount: formatPaise(order.cashConfirmation.amountPaise) })}</AppText>
              {cashAnswer === null ? (
                <>
                  <Button label={t('od_cashYes')} onPress={() => { setCashAnswer(true); setProblem(null); }} testID="order-cash-yes" />
                  <Button kind="secondary" label={t('od_cashNo')} onPress={() => { setCashAnswer(false); setProblem(null); }} testID="order-cash-no" />
                </>
              ) : (
                <>
                  <AppText testID="order-cash-ask">{t(cashAnswer ? 'od_cashAskYes' : 'od_cashAskNo', { amount: formatPaise(order.cashConfirmation.amountPaise) })}</AppText>
                  <Button label={t('od_cashSend')} onPress={answerCash} busy={busy} testID="order-cash-send" />
                  <Button kind="text" label={t('od_cashBack')} onPress={() => { setCashAnswer(null); setProblem(null); }} testID="order-cash-back" />
                </>
              )}
            </View>
          ) : null}

          {at >= 0 ? (
            <View accessibilityRole="list" accessibilityLabel={t('od_progress')} style={styles.steps} testID="order-steps">
              {PROGRESS.map((step, i) => {
                const state = i < at ? 'done' : i === at ? 'now' : 'later';
                const when = timeOf(step);
                return (
                  <View key={step} testID={`order-step-${step}`} style={styles.step} accessible accessibilityLabel={`${t(`od_step_${step}`)}. ${t(`od_${state}`)}`}>
                    <AppText style={[styles.mark, { color: state === 'later' ? colors.muted : colors.primary }]}>{state === 'done' ? '✓' : state === 'now' ? '●' : '○'}</AppText>
                    <View style={styles.stepText}>
                      <AppText style={state === 'now' ? styles.bold : undefined}>{t(`od_step_${step}`)}</AppText>
                      <AppText variant="small" tone="muted">
                        {`${t(`od_step_${step}_sub`)}${when ? ` · ${whenText(when)}` : ''}`}
                      </AppText>
                    </View>
                    <AppText variant="small" tone="muted">
                      {t(`od_${state}`)}
                    </AppText>
                  </View>
                );
              })}
            </View>
          ) : null}

          <AppText variant="heading" style={styles.section}>
            {t('od_items')}
          </AppText>
          {order.lines.map(line => (
            <View key={`${line.productId}:${line.variantId ?? ''}`} testID={`order-line-${line.productId}:${line.variantId ?? ''}`} style={styles.line}>
              <LineSummary line={line}>
                {line.actualQuantity ? (
                  <AppText variant="small" tone="muted">
                    {`${t('od_actual')}: ${line.actualQuantity} ${line.unitCode}`}
                  </AppText>
                ) : null}
              </LineSummary>
            </View>
          ))}
          <MoneyRow testID="order-subtotal" label={t('cart_subtotal')} value={formatPaise(order.subtotalPaise)} />
          {order.discountPaise > 0 ? <MoneyRow testID="order-discount" label={t('cart_discount')} value={`− ${formatPaise(order.discountPaise)}`} /> : null}
          <MoneyRow testID="order-gst" label={t('cart_gstLine')} value={formatPaise(order.gstIncludedPaise)} />
          <MoneyRow testID="order-total" label={t('cart_total')} value={formatPaise(order.totalPaise)} strong />
          {(order.couponCodes ?? []).length > 0 ? <AppText variant="small">{`${t('od_coupons')}: ${order.couponCodes.join(', ')}`}</AppText> : null}
          {order.billingAddress ? (
            <AppText variant="small" testID="order-billing">
              {`${t('od_billing')}: ${['addressLine1', 'addressLine2', 'city', 'state', 'pinCode'].map(k => order.billingAddress[k]).filter(Boolean).join(', ')}`}
            </AppText>
          ) : null}
          {order.buyerGstin ? (
            <AppText variant="small" testID="order-gstin">
              {`${t('gstin')}: ${order.buyerGstin}`}
            </AppText>
          ) : null}
          <AppText variant="small" tone="muted">
            {`${t('od_orderedAs')}: ${t(`type_${order.selectedCustomerType}`)} · ${t('od_pin')}: ${order.pinCode}`}
          </AppText>
          {canCollect ? (
            collecting ? (
              <View style={styles.cancelBox}>
                <AppText testID="order-collect-ask">{t('od_collectAsk')}</AppText>
                <Button kind="primary" label={t('od_collectConfirm')} onPress={collect} busy={busy} testID="order-collect-confirm" />
                <Button kind="text" label={t('od_collectNot')} onPress={() => { setCollecting(false); setProblem(null); }} testID="order-collect-not" />
              </View>
            ) : (
              <Button kind="secondary" label={t('od_collect')} onPress={() => setCollecting(true)} testID="order-collect" />
            )
          ) : null}
          {canCancel ? (
            cancelling ? (
              <View style={styles.cancelBox}>
                <TextField testID="order-cancel-reason" label={t('od_cancelWhy')} value={reason} onChangeText={v => { setReason(v); setProblem(null); }} hint={t('od_cancelHint')} multiline maxLength={500} />
                <Button kind="primary" label={t('od_cancelConfirm')} onPress={cancel} busy={busy} testID="order-cancel-confirm" />
                <Button kind="text" label={t('od_cancelKeep')} onPress={() => { setCancelling(false); setProblem(null); }} testID="order-cancel-keep" />
              </View>
            ) : (
              <Button kind="secondary" label={t('od_cancel')} onPress={() => setCancelling(true)} testID="order-cancel" />
            )
          ) : null}
          {['COLLECTED', 'COMPLETED', 'REJECTED', 'CANCELLED'].includes(order.status) && order.lines?.length > 0 ? (
            <Button kind="secondary" label={t('od_again')} onPress={orderAgain} busy={busy} testID="order-again" />
          ) : null}
          <InvoiceCard order={order} />
          <Button kind="secondary" label={t('od_help')} onPress={() => navigation.navigate('SupportForm', { orderId: order.id, orderNumber: order.orderNumber })} testID="order-help" />
          <Button kind="secondary" label={t('od_toCatalogue')} onPress={() => navigation.navigate('Catalogue')} testID="order-catalogue" />
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, padding: 16, marginVertical: 12, gap: 4 },
  bold: { fontWeight: '700' },
  steps: { marginTop: 8, gap: 10 },
  step: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  mark: { width: 22, textAlign: 'center', fontWeight: '700', fontSize: 18 },
  stepText: { flex: 1 },
  section: { marginTop: 16 },
  line: { paddingVertical: 8 },
  cancelBox: { gap: 8, marginTop: 8 },
});
