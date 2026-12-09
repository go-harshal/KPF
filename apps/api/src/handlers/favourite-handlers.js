// The customer's favourites (services/favourite-service.js). Customer-only; the engine has decided who may call.
export function createFavouriteHandlers({ favourites }) {
  return {
    get_customers_me_favourites: {
      handle: async ({ req, user }) => ({ status: 200, page: await favourites.list({ user, query: req.query }) }),
    },
    put_customers_me_favourites_productId: { handle: ({ req, user }) => favourites.add({ user, productId: req.params.productId }) },
    delete_customers_me_favourites_productId: { handle: ({ req, user }) => favourites.remove({ user, productId: req.params.productId }) },
  };
}
