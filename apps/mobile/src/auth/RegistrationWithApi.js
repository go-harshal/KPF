import { useAuth } from '../app/AuthProvider.js';
import { RegistrationProvider } from './RegistrationContext.js';

/** Gives the sign-up form the app's API client. */
export function RegistrationProviderWithApi({ children }) {
  const { api } = useAuth();
  return <RegistrationProvider api={api}>{children}</RegistrationProvider>;
}
