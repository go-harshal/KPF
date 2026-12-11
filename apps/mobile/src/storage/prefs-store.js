// Non-sensitive preferences (language, colour theme) in AsyncStorage. Never put a token, a password or personal data here.
import AsyncStorage from '@react-native-async-storage/async-storage';

const KEY = 'kpf.prefs.v1';
const LANGUAGES = ['en', 'hi'];
const THEMES = ['system', 'light', 'dark'];

export const prefsStore = Object.freeze({
  /** { language: 'en'|'hi'|null, theme: 'system'|'light'|'dark' }. Anything unreadable or unknown becomes the default. */
  async load() {
    try {
      const raw = await AsyncStorage.getItem(KEY);
      const p = raw ? JSON.parse(raw) : {};
      return {
        language: LANGUAGES.includes(p.language) ? p.language : null,
        theme: THEMES.includes(p.theme) ? p.theme : 'system',
      };
    } catch {
      return { language: null, theme: 'system' };
    }
  },
  async save(prefs) {
    try {
      await AsyncStorage.setItem(
        KEY,
        JSON.stringify({
          language: prefs.language ?? null,
          theme: prefs.theme ?? 'system',
        }),
      );
    } catch {
      // The choice still applies for this run; it just will not be remembered.
    }
  },
});
