import { LANGUAGES, messages } from './strings.js';

/** The text for `key` in `lang`, with {name} placeholders filled from `params`. Falls back to English, then to the key itself. */
export function translate(lang, key, params) {
  const table = messages[LANGUAGES.includes(lang) ? lang : 'en'];
  let text = table[key] ?? messages.en[key] ?? key;
  if (params) {
    text = text.replace(/\{(\w+)\}/g, (whole, name) =>
      params[name] === undefined || params[name] === null
        ? whole
        : String(params[name]),
    );
  }
  return text;
}

/** The message for a reason or error code from a form check or from the server; unknown codes get the general message. */
export function reasonText(lang, code) {
  const known = code && Object.prototype.hasOwnProperty.call(messages.en, code);
  return translate(lang, known ? code : 'UNKNOWN_ERROR');
}

/** The first language in the device's list that the app has, else English. */
export function pickLanguage(deviceLocales) {
  for (const l of deviceLocales ?? []) {
    const code = String(l?.languageCode ?? l ?? '')
      .slice(0, 2)
      .toLowerCase();
    if (LANGUAGES.includes(code)) return code;
  }
  return 'en';
}
