// How an advertisement is written in a table cell or the details panel: who sees it, when it runs, where it leads and its status.
import { formatWhen } from './api-client.js';
import { fill } from './format.js';

/** The word for an advert's status (the API resolves SCHEDULED, ACTIVE and EXPIRED from the dates). */
export const adStatusText = (t, ad) => t[`ad_status_${ad.status}`] ?? ad.status;

/** "Traders, Restaurants; PIN codes: 2; Named customers: 3", or "Every customer" when nothing narrows it. */
export function adAudienceText(t, ad) {
  const g = ad.targeting ?? {};
  const parts = [];
  if ((g.customerTypes ?? []).length > 0) parts.push(g.customerTypes.map((x) => t[`ctype_${x}`] ?? x).join(', '));
  if ((g.pinCodeIds ?? []).length > 0) parts.push(fill(t.off_aud_pins, { n: g.pinCodeIds.length }));
  if ((g.customerIds ?? []).length > 0) parts.push(fill(t.off_aud_customers, { n: g.customerIds.length }));
  return parts.length > 0 ? parts.join('; ') : t.ad_aud_everyone;
}

/** "20 Dec 2026, 9:30 am to 20 Jan 2027, 9:30 am" (India time), or a sentence saying which date is missing. */
export function adScheduleText(t, ad, lang) {
  if (ad.startsAt && ad.endsAt) return fill(t.off_window, { from: formatWhen(ad.startsAt, lang), to: formatWhen(ad.endsAt, lang) });
  if (ad.startsAt) return fill(t.off_window_from, { from: formatWhen(ad.startsAt, lang) });
  if (ad.endsAt) return fill(t.off_window_until, { to: formatWhen(ad.endsAt, lang) });
  return t.ad_schedule_none;
}

/**
 * Where the button leads: "Offer: Diwali 10%", "Product: Eggs, tray of 30" or "App page: offers". `names` maps an id to the name found
 * in the lookups; an id that is not in the lookups is shown as it is (it may be on a page that was not loaded).
 */
export function adDestinationText(t, ad, names = {}) {
  const kind = ad.cta?.destinationType;
  const id = ad.cta?.destinationId;
  if (!kind) return t.ad_dest_none;
  const label = t[`ad_dest_${kind}`] ?? kind;
  if (!id) return fill(t.ad_dest_unset, { kind: label });
  return fill(t.ad_dest_named, { kind: label, name: names[id] ?? id });
}

/** The address of the picture through the portal's relay (the API serves it only to people allowed to see it). */
export const adPictureUrl = (assetId) => `/bff/api/assets/${encodeURIComponent(assetId)}/content`;
