// The refresh token, and nothing else sensitive, lives in the platform's secure storage (iOS Keychain, Android Keystore through
// react-native-keychain). Never AsyncStorage, never logs. The access token stays in memory only.
// The module is a thin wrapper so tests can replace it with an in-memory store that has the same three functions.
import * as Keychain from 'react-native-keychain';

const SERVICE = 'in.kunalpoultryfarms.customer.session';

export const secureStore = Object.freeze({
  /** The saved refresh token, or null. A storage error is treated as "nothing saved" (the person simply signs in again). */
  async getRefreshToken() {
    try {
      const found = await Keychain.getGenericPassword({ service: SERVICE });
      return found ? found.password : null;
    } catch {
      return null;
    }
  },
  async setRefreshToken(token) {
    await Keychain.setGenericPassword('refresh', token, {
      service: SERVICE,
      accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    });
  },
  async clear() {
    try {
      await Keychain.resetGenericPassword({ service: SERVICE });
    } catch {
      // Nothing to clear, or the platform refused: the in-memory state is cleared by the caller either way.
    }
  },
});
