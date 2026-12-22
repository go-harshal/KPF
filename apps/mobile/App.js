import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider } from './src/app/AuthProvider.js';
import { PreferencesProvider } from './src/i18n/LanguageProvider.js';
import LanguageSync from './src/i18n/LanguageSync.js';
import { RegistrationProviderWithApi } from './src/auth/RegistrationWithApi.js';
import RootNavigator from './src/navigation/RootNavigator.js';

export default function App({ services }) {
  return (
    <SafeAreaProvider>
      <PreferencesProvider>
        <AuthProvider services={services}>
          <LanguageSync />
          <RegistrationProviderWithApi>
            <RootNavigator />
          </RegistrationProviderWithApi>
        </AuthProvider>
      </PreferencesProvider>
    </SafeAreaProvider>
  );
}
