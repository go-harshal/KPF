import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { balanceText, indiaDay, loadStatement, loadStatements, loadWholeStatement, newestFirst, WHOLE } from '../account/statements.js';
import { useAuth } from '../app/AuthProvider.js';
import { cartFailure } from '../cart/rules.js';
import { formatPaise } from '../catalogue/rules.js';
import AppText from '../components/AppText.js';
import Brand from '../components/Brand.js';
import Button from '../components/Button.js';
import Notice from '../components/Notice.js';
import Screen from '../components/Screen.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { useTheme } from '../theme/useTheme.js';

/**
 * M22 (statement part). One statement for each delivery address: what is due or held in advance, and the entries, newest first.
 * With more than one address the customer picks which, or all together when the farm has switched that on. Read only; it is not an
 * invoice, and the page says so.
 */
export default function StatementsScreen({ navigation }) {
  const { t } = usePreferences();
  const { api } = useAuth();
  const { colors, layout } = useTheme();
  const [accounts, setAccounts] = useState(null);
  const [chosen, setChosen] = useState(null);
  const [whole, setWhole] = useState(null); // the balance of all addresses together, or null while that view is off
  const [entries, setEntries] = useState(null);
  const [next, setNext] = useState(null);
  const [failure, setFailure] = useState(null);
  const generation = useRef(0);
  const failed = res => setFailure(`cart_err_${cartFailure(res.status, res.code, res.errors)}`);

  const show = useCallback(
    async (id, cursor) => {
      const mine = ++generation.current;
      setFailure(null);
      setChosen(id);
      if (!cursor) setEntries(null);
      const res = id === WHOLE ? await loadWholeStatement(api, cursor) : await loadStatement(api, id, cursor);
      if (mine !== generation.current) return;
      if (!res.ok) return failed(res);
      const shown = newestFirst(res.data.entries);
      setEntries(prev => (cursor ? [...(prev ?? []), ...shown] : shown));
      setNext(res.data.nextCursor ?? null);
    },
    [api],
  );
  const load = useCallback(async () => {
    setFailure(null);
    const res = await loadStatements(api);
    if (!res.ok) return failed(res);
    const items = (res.page ?? res.data).items ?? [];
    // The addresses in use first; a removed address stays only while something is still due or held on it.
    const list = items.filter(a => a.status === 'ACTIVE' || a.balancePaise !== 0);
    setAccounts(list);
    if (list.length) show(list[0].id);
    if (list.length > 1) {
      const all = await loadWholeStatement(api);
      setWhole(all.ok ? all.data.closingBalancePaise : null);
    } else setWhole(null);
  }, [api, show]);
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const nameOf = a => [a.addressLabel, a.pinCode].filter(Boolean).join(' · ');
  const picks = [...(accounts ?? []), ...(whole === null ? [] : [{ id: WHOLE, addressLabel: t('st_all'), balancePaise: whole }])];
  const account = picks.find(a => a.id === chosen);
  const addressOfEntry = e => {
    const a = chosen === WHOLE ? accounts?.find(x => x.id === e.ledgerAccountId) : null;
    return a ? nameOf(a) : null;
  };
  const card = [styles.card, { borderColor: colors.line, backgroundColor: colors.surface, borderRadius: layout.radius }];
  return (
    <Screen>
      <Brand />
      <Button kind="text" label={t('back')} onPress={() => navigation.goBack()} testID="statements-back" />
      <AppText variant="heading" testID="statements-heading">
        {t('st_title')}
      </AppText>
      <AppText variant="small" tone="muted">
        {t('st_sub')}
      </AppText>
      {!accounts && !failure ? <ActivityIndicator accessibilityLabel={t('loading')} /> : null}
      {failure ? (
        <>
          <Notice kind="danger" testID="statements-failed">
            {t(failure)}
          </Notice>
          <Button kind="secondary" label={t('retry')} onPress={load} testID="statements-retry" />
        </>
      ) : null}
      {accounts && accounts.length === 0 ? <AppText testID="statements-none">{t('st_none')}</AppText> : null}
      {(accounts?.length ?? 0) > 1
        ? picks.map(a => (
            <Pressable
              key={a.id}
              testID={`statement-pick-${a.id}`}
              accessibilityRole="button"
              accessibilityState={{ selected: a.id === chosen }}
              accessibilityLabel={`${nameOf(a)}. ${balanceText(t, a.balancePaise)}`}
              onPress={() => show(a.id)}
              style={[...card, { minHeight: layout.minTouchTarget, borderColor: a.id === chosen ? colors.primary : colors.line }]}>
              <AppText style={styles.bold}>{nameOf(a)}</AppText>
              <AppText variant="small" tone="muted">
                {balanceText(t, a.balancePaise)}
              </AppText>
            </Pressable>
          ))
        : null}
      {account ? (
        <View style={card}>
          <AppText variant="small" tone="muted">
            {nameOf(account)}
          </AppText>
          <AppText variant="small" tone="muted">
            {t('st_balance')}
          </AppText>
          <AppText variant="heading" testID="statement-balance">
            {balanceText(t, account.balancePaise)}
          </AppText>
        </View>
      ) : null}
      {account && !entries && !failure ? <ActivityIndicator accessibilityLabel={t('loading')} /> : null}
      {entries && entries.length === 0 ? <AppText testID="statement-empty">{t('st_empty')}</AppText> : null}
      {(entries ?? []).map(e => {
        const what = t(`st_type_${e.entryType}`);
        const amount = `${e.side === 'DEBIT' ? t('st_debit') : t('st_credit')} ${formatPaise(e.amountPaise)}`;
        const parts = [indiaDay(e.postedAt), addressOfEntry(e), e.description].filter(Boolean).join(' · ');
        return (
          <View key={e.id} testID={`entry-${e.id}`} accessible accessibilityLabel={`${what}. ${amount}. ${parts}`} style={card}>
            <AppText style={styles.bold}>{what}</AppText>
            <AppText>{amount}</AppText>
            <AppText variant="small" tone="muted">
              {parts}
            </AppText>
          </View>
        );
      })}
      {next ? <Button kind="secondary" label={t('st_older')} onPress={() => show(chosen, next)} testID="statement-older" /> : null}
      {account ? (
        <AppText variant="small" tone="muted">
          {t('st_notInvoice')}
        </AppText>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: 1, padding: 12, marginTop: 8, gap: 4 },
  bold: { fontWeight: '700' },
});
