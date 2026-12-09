// The customer's offer lists (services/offer-service.js). Customer-only; the engine has decided who may call.
import { languageOf } from '../services/offer-service.js';

export function createOfferHandlers({ offerService }) {
  const list =
    (personalOnly) =>
    async ({ req, user }) => ({
      status: 200,
      page: await offerService.list({ user, query: req.query, personalOnly, lang: languageOf(req.get('Accept-Language')) }),
    });
  return {
    get_offers: { handle: list(false) },
    get_customers_me_offers: { handle: list(true) },
  };
}
