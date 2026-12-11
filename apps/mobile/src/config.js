// Build-time settings. Nothing here is a secret.
//
// API_BASE_URL is the address of the Kunal Poultry Farms API, for example "https://<api-host>/api/v1". It is NOT decided yet: there is
// no domain or cloud account (OPEN-19), so it is null and the app says it is not connected to a server rather than guessing one.
// Set it per environment before building. A release build only accepts an https address (see isUsableBaseUrl).
export const API_BASE_URL = null;

export const APP_VERSION = '0.0.1';

/** A usable base address is https, or plain http only in a development build. No trailing slash. */
export function isUsableBaseUrl(
  value,
  dev = typeof __DEV__ !== 'undefined' && __DEV__,
) {
  if (typeof value !== 'string') return false;
  const v = value.trim();
  if (/^https:\/\/[^/\s]+(\/[^\s]*)?$/.test(v)) return true;
  return dev && /^http:\/\/[^/\s]+(\/[^\s]*)?$/.test(v);
}
