import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { NativeModules, Platform } from 'react-native';
import { prefsStore } from '../storage/prefs-store.js';
import { pickLanguage, reasonText, translate } from './translate.js';

const Ctx = createContext(null);

function deviceLocale() {
  try {
    const raw =
      Platform.OS === 'ios'
        ? NativeModules.SettingsManager?.settings?.AppleLocale ||
          NativeModules.SettingsManager?.settings?.AppleLanguages?.[0]
        : NativeModules.I18nManager?.localeIdentifier;
    return raw ? [String(raw).replace('_', '-')] : [];
  } catch {
    return [];
  }
}

/** Holds the chosen language and theme preference, remembers them, and gives screens `t(key, params)` and `reason(code)`. */
export function PreferencesProvider({ children, initial }) {
  const [state, setState] = useState(
    initial ?? {
      language: pickLanguage(deviceLocale()),
      theme: 'system',
      loaded: false,
      chose: false,
      picks: 0,
    },
  );

  useEffect(() => {
    if (initial) return undefined;
    let alive = true;
    prefsStore.load().then(saved => {
      if (!alive) return;
      // A choice made while the saved one was still loading wins.
      setState(s =>
        s.chose
          ? { ...s, loaded: true }
          : {
              ...s,
              language: saved.language ?? s.language,
              theme: saved.theme,
              loaded: true,
            },
      );
    });
    return () => {
      alive = false;
    };
  }, [initial]);

  const { language, theme, loaded, picks = 0 } = state;
  useEffect(() => {
    if (loaded) prefsStore.save({ language, theme });
  }, [language, theme, loaded]);

  const setLanguage = useCallback(
    next =>
      setState(s => ({
        ...s,
        language: next,
        chose: true,
        picks: (s.picks ?? 0) + 1,
      })),
    [],
  );
  // The language saved on the account: applied here, but it is not a choice made on this phone.
  const adoptLanguage = useCallback(
    next =>
      setState(s =>
        next === 'en' || next === 'hi' ? { ...s, language: next } : s,
      ),
    [],
  );
  const setTheme = useCallback(
    next => setState(s => ({ ...s, theme: next, chose: true })),
    [],
  );

  const value = useMemo(
    () => ({
      language,
      theme,
      loaded,
      picks,
      setLanguage,
      adoptLanguage,
      setTheme,
      t: (key, params) => translate(language, key, params),
      reason: code => reasonText(language, code),
    }),
    [language, theme, loaded, picks, setLanguage, adoptLanguage, setTheme],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePreferences() {
  const v = useContext(Ctx);
  if (!v) throw new Error('usePreferences needs a PreferencesProvider');
  return v;
}

export const useT = () => usePreferences().t;
