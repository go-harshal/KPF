import { useCallback, useState } from 'react';
import { View } from 'react-native';
import { DarkTheme, DefaultTheme, NavigationContainer, useNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useAuth } from '../app/AuthProvider.js';
import AccountScreen from '../screens/AccountScreen.js';
import AddressFormScreen from '../screens/AddressFormScreen.js';
import AddressesScreen from '../screens/AddressesScreen.js';
import AddressScreen from '../screens/AddressScreen.js';
import BootScreen from '../screens/BootScreen.js';
import CartScreen from '../screens/CartScreen.js';
import CatalogueScreen from '../screens/CatalogueScreen.js';
import CheckoutScreen from '../screens/CheckoutScreen.js';
import ConsentScreen from '../screens/ConsentScreen.js';
import DocumentScreen from '../screens/DocumentScreen.js';
import LoginScreen from '../screens/LoginScreen.js';
import HomeScreen from '../screens/HomeScreen.js';
import ChangePasswordScreen from '../screens/ChangePasswordScreen.js';
import DevicesScreen from '../screens/DevicesScreen.js';
import StatementsScreen from '../screens/StatementsScreen.js';
import FavouritesScreen from '../screens/FavouritesScreen.js';
import GrievanceScreen from '../screens/GrievanceScreen.js';
import NotificationsScreen from '../screens/NotificationsScreen.js';
import SupportFormScreen from '../screens/SupportFormScreen.js';
import SupportScreen from '../screens/SupportScreen.js';
import TicketScreen from '../screens/TicketScreen.js';
import OffersScreen from '../screens/OffersScreen.js';
import OrderPlacedScreen from '../screens/OrderPlacedScreen.js';
import PaymentScreen from '../screens/PaymentScreen.js';
import OrderScreen from '../screens/OrderScreen.js';
import PrivacyScreen from '../screens/PrivacyScreen.js';
import OrdersScreen from '../screens/OrdersScreen.js';
import ProductScreen from '../screens/ProductScreen.js';
import PersonalScreen from '../screens/PersonalScreen.js';
import ProfileScreen from '../screens/ProfileScreen.js';
import ResetPasswordScreen from '../screens/ResetPasswordScreen.js';
import StatusScreen from '../screens/StatusScreen.js';
import VerifyEmailScreen from '../screens/VerifyEmailScreen.js';
import WelcomeScreen from '../screens/WelcomeScreen.js';
import TabBar from '../components/TabBar.js';
import { TabBarContext } from './TabBarContext.js';
import AppHeader from '../components/AppHeader.js';
import { HeaderShownContext } from './ChromeContext.js';
import { showsTabBar, tabFor, tabReset } from './tabs.js';
import { useTheme } from '../theme/useTheme.js';
import { usePush } from '../push/usePush.js';

const Stack = createNativeStackNavigator();

/** Which group of screens the session state allows. Pure, so it can be tested without a screen. */
export function groupFor(state) {
  if (state.phase === 'signedOut') return 'signedOut';
  if (state.phase === 'signedIn') return 'signedIn';
  return 'boot'; // booting, notConfigured, offline
}

/** A signed-in account that is not ACTIVE sees only the status screen. An ACTIVE one opens on the catalogue and can fill a cart, check out and follow its orders. */
export default function RootNavigator() {
  const { state } = useAuth();
  const { colors, dark } = useTheme();
  const base = dark ? DarkTheme : DefaultTheme;
  const theme = {
    ...base,
    colors: { ...base.colors, background: colors.canvas, card: colors.surface, text: colors.ink, border: colors.line, primary: colors.primary },
  };
  const group = groupFor(state);
  const navRef = useNavigationContainerRef();
  const [route, setRoute] = useState(null); // the page on screen, so the bottom bar knows where it is
  const sync = () => setRoute(navRef.isReady() ? (navRef.getCurrentRoute()?.name ?? null) : null);
  const active = state.user?.status === 'ACTIVE'; // only an approved account sees products; the others stop at the status screen
  const bar = showsTabBar(group, active, route);
  const header = group === 'signedIn' && active && route !== null; // the persistent header goes with the bar
  const open = useCallback((name, params) => navRef.navigate(name, params), [navRef]);
  usePush({ active: group === 'signedIn' && active, ready: route !== null, navigate: open });
  const go = name => {
    const next = tabReset(name);
    if (next && (name !== route || tabFor(route) !== route)) navRef.reset(next);
  };
  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas }}>
      {header ? <AppHeader routeName={route} onOpenCart={() => navRef.navigate('Cart')} onOpenAddresses={() => navRef.navigate('Addresses')} onOpenNotices={() => navRef.navigate('Notifications')} /> : null}
      <HeaderShownContext.Provider value={header}>
      <TabBarContext.Provider value={bar}>
    <NavigationContainer theme={theme} ref={navRef} onReady={sync} onStateChange={sync}>
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        {group === 'boot' ? <Stack.Screen name="Boot" component={BootScreen} /> : null}
        {group === 'signedOut' ? (
          <>
            <Stack.Screen name="Welcome" component={WelcomeScreen} />
            <Stack.Screen name="Login" component={LoginScreen} />
            <Stack.Screen name="ResetPassword" component={ResetPasswordScreen} />
            <Stack.Screen name="Profile" component={ProfileScreen} />
            <Stack.Screen name="Address" component={AddressScreen} />
            <Stack.Screen name="Consent" component={ConsentScreen} />
            <Stack.Screen name="VerifyEmail" component={VerifyEmailScreen} />
            <Stack.Screen name="Document" component={DocumentScreen} />
          </>
        ) : null}
        {group === 'signedIn' && active ? (
          <>
            <Stack.Screen name="Home" component={HomeScreen} />
            <Stack.Screen name="Catalogue" component={CatalogueScreen} />
            <Stack.Screen name="Offers" component={OffersScreen} />
            <Stack.Screen name="Notifications" component={NotificationsScreen} />
            <Stack.Screen name="Favourites" component={FavouritesScreen} />
            <Stack.Screen name="Devices" component={DevicesScreen} />
            <Stack.Screen name="Statements" component={StatementsScreen} />
            <Stack.Screen name="Support" component={SupportScreen} />
            <Stack.Screen name="SupportForm" component={SupportFormScreen} />
            <Stack.Screen name="Ticket" component={TicketScreen} />
            <Stack.Screen name="Grievance" component={GrievanceScreen} />
            <Stack.Screen name="Product" component={ProductScreen} />
            <Stack.Screen name="Cart" component={CartScreen} />
            <Stack.Screen name="Checkout" component={CheckoutScreen} />
            <Stack.Screen name="OrderPlaced" component={OrderPlacedScreen} />
            <Stack.Screen name="Order" component={OrderScreen} />
            <Stack.Screen name="Payment" component={PaymentScreen} />
            <Stack.Screen name="Orders" component={OrdersScreen} />
            <Stack.Screen name="Account" component={AccountScreen} />
            <Stack.Screen name="Personal" component={PersonalScreen} />
            <Stack.Screen name="Addresses" component={AddressesScreen} />
            <Stack.Screen name="AddressForm" component={AddressFormScreen} />
            <Stack.Screen name="Document" component={DocumentScreen} />
          </>
        ) : null}
        {group === 'signedIn' ? <Stack.Screen name="Status" component={StatusScreen} /> : null}
        {/* after Status, so it is never the first screen; a waiting, rejected or suspended customer reaches it from the status screen (D-0212) */}
        {group === 'signedIn' ? <Stack.Screen name="ChangePassword" component={ChangePasswordScreen} /> : null}
        {/* every signed-in customer, whatever the approval state, can ask about their own data (PRD 19) */}
        {group === 'signedIn' ? <Stack.Screen name="Privacy" component={PrivacyScreen} /> : null}
      </Stack.Navigator>
    </NavigationContainer>
      </TabBarContext.Provider>
      </HeaderShownContext.Provider>
      {bar ? <TabBar current={tabFor(route)} onGo={go} /> : null}
    </View>
  );
}
