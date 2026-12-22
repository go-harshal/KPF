// The business's WhatsApp destination and collection point (GET /contact, public). Read once and kept for ten minutes per API client; a failed read is
// not kept, so the next screen tries again.
import { setBrandTheme } from '../theme/brand.js';

const KEEP_MS = 10 * 60 * 1000;
const kept = new WeakMap();

/** What GET /contact answers, or null. Never throws. */
function loadInfo(api, now) {
  const hit = kept.get(api);
  if (hit && now - hit.at < KEEP_MS) return hit.value;
  const value = api
    .get('/contact')
    .then(res => {
      if (!res.ok) kept.delete(api);
      else setBrandTheme(res.data?.theme);
      return res.ok ? res.data : null;
    })
    .catch(() => {
      kept.delete(api);
      return null;
    });
  kept.set(api, { at: now, value });
  return value;
}

/** { number, message } or null. */
export function loadContact(api, now = Date.now()) {
  return loadInfo(api, now).then(info => {
    const c = info?.whatsapp;
    return c && typeof c.number === 'string' && /^\+[1-9]\d{9,14}$/.test(c.number)
      ? c
      : null;
  });
}

/** The id of the business logo set in the portal, or null. */
export function loadLogo(api, now = Date.now()) {
  return loadInfo(api, now).then(info =>
    /^[a-f0-9]{24}$/.test(info?.logo?.id ?? '') ? info.logo.id : null,
  );
}

/** Where and when orders are collected: { hours: { opens, closes }, place? } or null. */
export function loadPickup(api, now = Date.now()) {
  return loadInfo(api, now).then(info => {
    const p = info?.pickup;
    return p?.hours?.opens && p.hours.closes ? p : null;
  });
}

/** The saved support categories [{ en, hi? }], or null to use the built-in ones. */
export function loadCategories(api, now = Date.now()) {
  return loadInfo(api, now).then(info =>
    info?.ticketCategories?.length ? info.ticketCategories : null,
  );
}

/** The click-to-chat address, with the first message in the chosen language (English when there is none in it). */
export function chatLink(contact, language) {
  const text = contact.message?.[language] || contact.message?.en || '';
  return `https://wa.me/${contact.number.slice(1)}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}
