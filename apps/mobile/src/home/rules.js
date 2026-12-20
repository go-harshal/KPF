// Small decisions of the Home page. Nothing here is a price or a stock figure.

/** Which greeting text to use for an hour of the day (0 to 23) on the phone's clock. */
export const greetingKey = hour => (hour < 12 ? 'home_morning' : hour < 17 ? 'home_afternoon' : 'home_evening');

/** The first word of the name, for "Good morning, Asha". */
export const firstName = fullName => String(fullName ?? '').trim().split(/\s+/)[0] ?? '';

// The pages a banner may open inside the app. A page name the app does not know opens nothing (the banner then has no button).
const PAGES = { catalogue: 'Catalogue', offers: 'Offers', orders: 'Orders', cart: 'Cart', account: 'Account' };

/**
 * Where a banner's button goes: { name, params } or null. A product opens its page only when the account has one approved type (the
 * product page needs to know which type is shopping); with several types it opens the catalogue, where the person chooses.
 */
export function bannerTarget(cta, approvedTypes = []) {
  if (!cta || !cta.destinationType) return null;
  if (cta.destinationType === 'OFFER') return { name: 'Offers', params: undefined };
  if (cta.destinationType === 'PRODUCT') {
    if (!cta.destinationId) return { name: 'Catalogue', params: undefined };
    return approvedTypes.length === 1
      ? { name: 'Product', params: { id: cta.destinationId, customerType: approvedTypes[0] } }
      : { name: 'Catalogue', params: undefined };
  }
  if (cta.destinationType === 'INTERNAL_PAGE') {
    const name = PAGES[String(cta.destinationId ?? '').toLowerCase()];
    return name ? { name, params: undefined } : null;
  }
  return null;
}

/** The offer's reasons in the person's words: the first reason decides the label. Eligible offers have none. */
export const offerReasons = offer => (offer?.eligibility?.eligible ? [] : (offer?.eligibility?.reasons ?? []));
