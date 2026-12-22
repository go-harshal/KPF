// The chosen language follows the account (PRD 17.3, D-0249). `picked` remembers that the person chose a language on this tab before
// signing in; it lives only in memory.
import { LANG_COOKIE } from './i18n.js';

let picked = false;
export const notePick = () => {
  picked = true;
};
export const takePick = () => {
  const was = picked;
  picked = false;
  return was;
};

export function setLanguageCookie(value) {
  document.cookie = `${LANG_COOKIE}=${value}; Path=/; Max-Age=31536000; SameSite=Lax`;
}

/** After signing in: `save` is sent to the account, `apply` is shown here. A choice made just now wins over the saved one. */
export function languageAfterSignIn({ picked: chose, current, saved }) {
  if (chose) return { save: current === saved ? null : current, apply: null };
  return { save: null, apply: saved && saved !== current ? saved : null };
}
