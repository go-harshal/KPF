'use client';
// Language and theme choice. Language is kept in a plain cookie (not secret). Theme is kept in the browser, applied as data-theme.
import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { apiSend } from '../lib/api-client.js';
import { messages } from '../lib/i18n.js';
import { notePick, setLanguageCookie } from '../lib/lang-choice.js';

const THEME_KEY = 'kpf-theme';

export default function Preferences({ lang, signedIn = false }) {
  const t = messages[lang];
  const router = useRouter();
  const themeSelect = useRef(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(THEME_KEY); // a display choice only, never a credential
      if (saved === 'light' || saved === 'dark') {
        if (themeSelect.current) themeSelect.current.value = saved;
        document.documentElement.dataset.theme = saved;
      }
    } catch {
      /* storage can be unavailable; the device setting still applies */
    }
  }, []);

  function chooseTheme(value) {
    try {
      if (value === 'auto') {
        localStorage.removeItem(THEME_KEY);
        delete document.documentElement.dataset.theme;
      } else {
        localStorage.setItem(THEME_KEY, value);
        document.documentElement.dataset.theme = value;
      }
    } catch {
      /* ignore */
    }
  }

  function chooseLanguage(value) {
    setLanguageCookie(value);
    // Signed in: keep it with the account for other devices. Signed out: remember that it was chosen, for the sign-in that follows.
    if (signedIn) apiSend('PUT', '/me/language', { language: value });
    else notePick();
    router.refresh();
  }

  return (
    <div className="prefs">
      <label className="prefs__item">
        <span>{t.language}</span>
        <select value={lang} onChange={(e) => chooseLanguage(e.target.value)}>
          <option value="en" lang="en">
            English
          </option>
          <option value="hi" lang="hi">
            हिन्दी
          </option>
        </select>
      </label>
      <label className="prefs__item">
        <span>{t.theme}</span>
        <select ref={themeSelect} defaultValue="auto" onChange={(e) => chooseTheme(e.target.value)}>
          <option value="auto">{t.themeAuto}</option>
          <option value="light">{t.themeLight}</option>
          <option value="dark">{t.themeDark}</option>
        </select>
      </label>
    </div>
  );
}
