import { DarkTheme, DefaultTheme, NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useAuth } from '../app/AuthProvider.js';
import AddressScreen from '../screens/AddressScreen.js';
import BootScreen from '../screens/BootScreen.js';
import ConsentScreen from '../screens/ConsentScreen.js';
import DocumentScreen from '../screens/DocumentScreen.js';
import LoginScreen from '../screens/LoginScreen.js';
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

/** Anyone signed in sees only the status screen for now: nothing else is built, and a pending account must not see more. */
export default function RootNavigator() {
  const { state } = useAuth();
  const { colors, dark } = useTheme();
  const base = dark ? DarkTheme : DefaultTheme;
  const theme = {
    ...base,
    colors: { ...base.colors, background: colors.canvas, card: colors.surface, text: colors.ink, border: colors.line, primary: colors.primary },
  };
  const group = groupFor(state);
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
        {group === 'signedIn' ? <Stack.Screen name="Status" component={StatusScreen} /> : null}
      </Stack.Navigator>
    </NavigationContainer>
  );
}
