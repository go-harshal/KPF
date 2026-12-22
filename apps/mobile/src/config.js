// Build-time settings. Nothing here is a secret.
//
// The values come from release-config.json. It is committed with apiBaseUrl = null (there is no domain yet, OPEN-19), so a plain build says
// it is not connected to a server rather than guessing one. scripts/build-release.js fills it in from release.env for a release build and
// puts it back afterwards. A release build only accepts an https address (see isUsableBaseUrl).
import release from './release-config.json';

export const API_BASE_URL = release.apiBaseUrl;

export const APP_VERSION = release.appVersion;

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
