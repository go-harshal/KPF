import { DarkTheme, DefaultTheme, NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useAuth } from '../app/AuthProvider.js';
import AddressScreen from '../screens/AddressScreen.js';
import CatalogueScreen from '../screens/CatalogueScreen.js';
import BootScreen from '../screens/BootScreen.js';
import ConsentScreen from '../screens/ConsentScreen.js';
import DocumentScreen from '../screens/DocumentScreen.js';
import LoginScreen from '../screens/LoginScreen.js';
import ProductScreen from '../screens/ProductScreen.js';
import ProfileScreen from '../screens/ProfileScreen.js';
import ResetPasswordScreen from '../screens/ResetPasswordScreen.js';
import StatusScreen from '../screens/StatusScreen.js';
import VerifyEmailScreen from '../screens/VerifyEmailScreen.js';
import WelcomeScreen from '../screens/WelcomeScreen.js';
import { useTheme } from '../theme/useTheme.js';

const Stack = createNativeStackNavigator();

/** Which group of screens the session state allows. Pure, so it can be tested without a screen. */
export function groupFor(state) {
  if (state.phase === 'signedOut') return 'signedOut';
  if (state.phase === 'signedIn') return 'signedIn';
  return 'boot'; // booting, notConfigured, offline
}

/** A signed-in account that is not ACTIVE sees only the status screen. An ACTIVE one opens on the catalogue (browse only). */
export default function RootNavigator() {
  const { state } = useAuth();
  const { colors, dark } = useTheme();
  const base = dark ? DarkTheme : DefaultTheme;
  const theme = {
    ...base,
    colors: { ...base.colors, background: colors.canvas, card: colors.surface, text: colors.ink, border: colors.line, primary: colors.primary },
  };
  const group = groupFor(state);
  const active = state.user?.status === 'ACTIVE'; // only an approved account sees products; the others stop at the status screen
  return (
    <NavigationContainer theme={theme}>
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
            <Stack.Screen name="Catalogue" component={CatalogueScreen} />
            <Stack.Screen name="Product" component={ProductScreen} />
          </>
        ) : null}
        {group === 'signedIn' ? <Stack.Screen name="Status" component={StatusScreen} /> : null}
      </Stack.Navigator>
    </NavigationContainer>
  );
}
