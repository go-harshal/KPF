import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Keychain from 'react-native-keychain';
import { prefsStore } from '../src/storage/prefs-store.js';
import { secureStore } from '../src/storage/secure-store.js';

test('preferences keep only language and theme, and unknown values fall back to the defaults', async () => {
  expect(await prefsStore.load()).toEqual({ language: null, theme: 'system' });
  await prefsStore.save({ language: 'hi', theme: 'dark', token: 'SHOULD-NOT-BE-KEPT' });
  expect(await prefsStore.load()).toEqual({ language: 'hi', theme: 'dark' });
  const raw = await AsyncStorage.getItem('kpf.prefs.v1');
  expect(raw).not.toContain('SHOULD-NOT-BE-KEPT');
  await AsyncStorage.setItem('kpf.prefs.v1', JSON.stringify({ language: 'xx', theme: 'neon' }));
  expect(await prefsStore.load()).toEqual({ language: null, theme: 'system' });
  await AsyncStorage.setItem('kpf.prefs.v1', 'not json');
  expect(await prefsStore.load()).toEqual({ language: null, theme: 'system' });
});

test('the refresh token goes to the secure store with the this-device-only setting, and can be read and cleared', async () => {
  expect(await secureStore.getRefreshToken()).toBeNull();
  await secureStore.setRefreshToken('REFRESH-1');
  expect(await secureStore.getRefreshToken()).toBe('REFRESH-1');
  const call = Keychain.setGenericPassword.mock.calls.at(-1);
  expect(call[2].accessible).toBe(Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY);
  expect(await AsyncStorage.getItem('kpf.prefs.v1')).not.toContain('REFRESH-1');
  await secureStore.clear();
  expect(await secureStore.getRefreshToken()).toBeNull();
});

test('a storage failure reads as nothing saved, and clearing never throws', async () => {
  Keychain.getGenericPassword.mockRejectedValueOnce(new Error('locked'));
  expect(await secureStore.getRefreshToken()).toBeNull();
  Keychain.resetGenericPassword.mockRejectedValueOnce(new Error('locked'));
  await expect(secureStore.clear()).resolves.toBeUndefined();
});
