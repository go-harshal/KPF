import { useEffect, useState } from 'react';
import { APP_VERSION } from '../config.js';
import { useAuth } from '../app/AuthProvider.js';
import { usePreferences } from '../i18n/LanguageProvider.js';
import { routeFor } from '../notifications/rules.js';
import { startPush, watchPushTaps } from './push.js';

/** Registers an approved customer's phone for push and opens the page a tapped message points at. */
export function usePush({ active, ready, navigate }) {
  const { state, api } = useAuth();
  const { language } = usePreferences();
  const [link, setLink] = useState(null);

  useEffect(() => watchPushTaps(setLink), []);

  useEffect(() => (active ? startPush({ api, locale: language, appVersion: APP_VERSION }) : undefined), [active, api, language]);

  useEffect(() => {
    if (!link) return;
    if (state.phase === 'signedOut') setLink(null); // whoever signs in next is not sent to someone else's page
    else if (active && ready) {
      const to = routeFor(link);
      if (to) navigate(to.name, to.params);
      setLink(null);
    }
  }, [link, state.phase, active, ready, navigate]);
}
