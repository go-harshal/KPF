import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { editAddress } from '../account/api.js';
import { useAuth } from '../app/AuthProvider.js';
import { cartBody } from '../cart/rules.js';
import { loadCart, loadMe, saveCart } from '../cart/api.js';
import { onBasketChange } from '../header/events.js';
import { activeAddresses, addressChange, canChangeAddress, cartCount, countText, currentAddress, shouldRead, unreadText } from '../header/rules.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { useTheme } from '../theme/useTheme.js';
import AppText from './AppText.js';
import LanguageSwitch from './LanguageSwitch.js';
import WhatsAppButton from './WhatsAppButton.js';

/**
 * The persistent header of an approved customer (Blueprint 7.2): the KPF mark with the farm name, the language switch, the cart with the
 * number of lines in it, the pickup address in use with a way to choose another saved one, and the WhatsApp button. The address cannot be changed on the cart and checkout pages, which hold their own copy of the cart.
 */
export default function AppHeader({ routeName, onOpenCart, onOpenAddresses, onOpenNotices }) {
  const { t } = usePreferences();
  const { api } = useAuth();
  const { colors, layout } = useTheme();
  const [me, setMe] = useState(null);
  const [cart, setCart] = useState(null);
  const [unread, setUnread] = useState({ count: 0, more: false });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(false);
  const [tick, setTick] = useState(0);

  const last = useRef(null); // when the three things below were last read
  const forced = useRef(false);
  const flying = useRef(false);
  useEffect(
    () =>
      onBasketChange(() => {
        forced.current = true;
        setTick(n => n + 1);
      }),
    [],
  );
  const read = useCallback(async () => {
    if (flying.current) return;
    if (!shouldRead({ now: Date.now(), last: last.current, forced: forced.current })) return;
    flying.current = true;
    forced.current = false;
    try {
      const [mine, basket, news] = await Promise.all([
        loadMe(api),
        loadCart(api),
        api.get('/notifications', { auth: 'required', query: { unreadOnly: 'true', limit: 100 } }),
      ]);
      if (mine.ok) setMe(mine.data);
      if (basket.ok) setCart(basket.cart);
      if (news.ok) {
        const page = news.page ?? news.data;
        setUnread({ count: page?.items?.length ?? 0, more: Boolean(page?.nextCursor) });
      }
      last.current = Date.now();
    } finally {
      flying.current = false;
      if (forced.current) setTick(n => n + 1); // something changed while this read was under way: read once more
    }
  }, [api]);
  useEffect(() => {
    read();
  }, [read, routeName, tick]);

  const addresses = me?.addresses ?? [];
  const here = currentAddress(addresses, cart);
  const count = cartCount(cart);
  const mayChange = canChangeAddress(routeName, addresses);
  const live = activeAddresses(addresses);

  async function choose(id) {
    const change = addressChange(addresses, cart, id);
    if (!change) return setOpen(false);
    setBusy(true);
    setProblem(false);
    let ok = true;
    // The cart first: if its new prices cannot be taken, nothing else changes.
    if (change.cart) {
      const res = await saveCart(api, cartBody({ cart, addressId: id, customerType: cart.selectedCustomerType, lines: cart.lines, couponCodes: cart.couponCodes }));
      ok = res.ok;
    }
    if (ok && change.makeDefault) ok = (await editAddress(api, id, { isDefault: true })).ok;
    setBusy(false);
    setProblem(!ok);
    if (ok) setOpen(false);
    forced.current = true;
    await read();
  }

  const cartLabel = count > 0 ? t('hdr_cartCount', { count }) : t('hdr_cart');
  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={{ backgroundColor: colors.surface, borderBottomColor: colors.line, borderBottomWidth: StyleSheet.hairlineWidth }}>
      <View testID="app-header" style={[styles.wrap, { paddingHorizontal: layout.mobileMargin }]}>
        <View style={styles.top}>
          <View style={styles.left}>
            <View style={[styles.mark, { backgroundColor: colors.primary, borderRadius: layout.radius }]} importantForAccessibility="no-hide-descendants">
              <AppText style={{ color: colors.onPrimary, fontWeight: '800' }}>KPF</AppText>
            </View>
            <AppText style={styles.name} accessibilityRole="header" numberOfLines={2}>
              {t('appName')}
            </AppText>
          </View>
          <LanguageSwitch />
          <Pressable
            testID="header-cart"
            accessibilityRole="button"
            accessibilityLabel={cartLabel}
            onPress={onOpenCart}
            style={[styles.cart, { minHeight: layout.minTouchTarget, borderColor: colors.primary, borderRadius: layout.radius }]}>
            <AppText variant="small" style={{ color: colors.primary, fontWeight: '700' }}>
              {t('hdr_cart')}
            </AppText>
            {count > 0 ? (
              <View testID="header-cart-count" style={[styles.badge, { backgroundColor: colors.primary }]}>
                <AppText variant="caption" style={{ color: colors.onPrimary, fontWeight: '700' }}>
                  {countText(count)}
                </AppText>
              </View>
            ) : null}
          </Pressable>
        </View>

        <View style={styles.placeRow}>
          <View style={styles.placeMain}>
        {me && live.length === 0 ? (
          <Pressable testID="header-add-address" accessibilityRole="button" onPress={onOpenAddresses} style={[styles.place, { minHeight: layout.minTouchTarget }]}>
            <AppText variant="small" style={{ color: colors.primary, fontWeight: '600' }}>
              {t('hdr_addAddress')}
            </AppText>
          </Pressable>
        ) : null}
        {here ? (
          <Pressable
            testID="header-address"
            accessibilityRole={mayChange ? 'button' : 'text'}
            accessibilityLabel={`${t('hdr_pickup')}: ${[here.villageCity, here.pinCode].filter(Boolean).join(' ')}`}
            accessibilityHint={mayChange ? t('hdr_changeHint') : undefined}
            accessibilityState={{ expanded: mayChange ? open : undefined }}
            disabled={!mayChange}
            onPress={() => setOpen(o => !o)}
            style={[styles.place, { minHeight: layout.minTouchTarget }]}>
            <AppText variant="caption" tone="muted">
              {t('hdr_pickup')}
            </AppText>
            <AppText variant="small" style={{ fontWeight: '600' }} numberOfLines={1}>
              {[here.villageCity, here.pinCode].filter(Boolean).join(' · ')}
              {mayChange ? `  ${open ? '▲' : '▼'}` : ''}
            </AppText>
          </Pressable>
        ) : null}

          </View>
          <WhatsAppButton />
          <Pressable
            testID="header-notices"
            accessibilityRole="button"
            accessibilityLabel={unread.count > 0 ? `${t('home_notifications')}, ${t(unread.more ? 'home_unreadMore' : 'home_unread', { count: unread.count })}` : t('home_notifications')}
            onPress={onOpenNotices}
            style={[styles.cart, { minHeight: layout.minTouchTarget, borderColor: colors.line, borderRadius: layout.radius }]}>
            <AppText variant="small" style={{ color: colors.primary, fontWeight: '600' }}>
              {t('home_notifications')}
            </AppText>
            {unread.count > 0 ? (
              <View testID="header-notices-count" style={[styles.badge, { backgroundColor: colors.primary }]}>
                <AppText variant="caption" style={{ color: colors.onPrimary, fontWeight: '700' }}>
                  {unreadText(unread.count, unread.more)}
                </AppText>
              </View>
            ) : null}
          </Pressable>
        </View>

        {open && mayChange ? (
          <View accessibilityRole="radiogroup" accessibilityLabel={t('hdr_change')} style={styles.list}>
            {live.map(a => {
              const on = a.id === here?.id;
              return (
                <Pressable
                  key={a.id}
                  testID={`header-address-${a.id}`}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on, disabled: busy }}
                  disabled={busy}
                  onPress={() => choose(a.id)}
                  style={[styles.option, { minHeight: layout.minTouchTarget, borderColor: on ? colors.primary : colors.line, borderRadius: layout.radius, borderWidth: on ? 2 : 1 }]}>
                  <AppText variant="small" style={{ fontWeight: on ? '700' : '400' }}>
                    {`${on ? '● ' : '○ '}${[a.businessName, a.addressLine1].filter(Boolean).join(', ')}`}
                  </AppText>
                  <AppText variant="caption" tone="muted">
                    {[a.villageCity, a.pinCode].filter(Boolean).join(' · ')}
                  </AppText>
                </Pressable>
              );
            })}
            {count > 0 ? (
              <AppText variant="caption" tone="muted">
                {t('hdr_cartNote')}
              </AppText>
            ) : null}
          </View>
        ) : null}
        {problem ? (
          <AppText testID="header-problem" variant="small" style={{ color: colors.danger }} accessibilityRole="alert">
            {t('hdr_failed')}
          </AppText>
        ) : null}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingTop: 8, paddingBottom: 8, gap: 4 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  left: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  mark: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  name: { flex: 1, fontWeight: '700', fontSize: 13, lineHeight: 17 },
  cart: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1.5, paddingHorizontal: 10 },
  badge: { minWidth: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 },
  place: { justifyContent: 'center' },
  placeRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  placeMain: { flex: 1 },
  list: { gap: 6, paddingBottom: 4 },
  option: { paddingHorizontal: 12, paddingVertical: 8, justifyContent: 'center' },
});
