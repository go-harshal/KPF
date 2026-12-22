import { useEffect, useRef } from 'react';
import { useAuth } from '../app/AuthProvider.js';
import { usePreferences } from './LanguageProvider.js';

/**
 * The chosen language follows the account (PRD 17.3, D-0249). On sign-in the account's saved language is applied, unless the
 * person tapped a language on this phone since it was last signed out: then that choice is saved to the account. While signed
 * in, every tap is saved. A save that fails changes nothing on screen; the next tap tries again.
 */
export default function LanguageSync() {
  const { state, api } = useAuth();
  const { language, loaded, picks, adoptLanguage } = usePreferences();
  const userId = state.phase === 'signedIn' ? state.user?.id : null;
  const saved = state.user?.preferredLanguage;
  const seen = useRef({ userId: null, picksAtSignOut: 0, picks: 0 });

  useEffect(() => {
    const s = seen.current;
    if (!userId) {
      if (state.phase === 'signedOut' && s.userId) {
        s.userId = null;
        s.picksAtSignOut = picks;
      }
      return;
    }
    if (!loaded) return;
    const save = () =>
      api.put('/me/language', { language }, { auth: 'required' });
    if (s.userId !== userId) {
      s.userId = userId;
      s.picks = picks;
      if (picks > s.picksAtSignOut) {
        if (language !== saved) save();
      } else if (saved) adoptLanguage(saved);
      return;
    }
    if (picks !== s.picks) {
      s.picks = picks;
      save();
    }
  }, [userId, state.phase, loaded, picks, language, saved, api, adoptLanguage]);

  return null;
}
