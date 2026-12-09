// The catalogue as customers (and management previews) see it (services/catalogue-read-service.js).
export function createCatalogueReadHandlers({ catalogueRead }) {
  return {
    get_catalogue_categories: {
      handle: async ({ req }) => ({ status: 200, page: await catalogueRead.listCategories({ query: req.query }) }),
    },
    get_catalogue_products: {
      handle: async ({ req, user }) => ({ status: 200, page: await catalogueRead.listProducts({ user, query: req.query }) }),
    },
    get_catalogue_products_id: { handle: async ({ req, user }) => catalogueRead.getProduct({ user, id: req.params.id, query: req.query }) },
    get_catalogue_products_id_price: {
      handle: async ({ req, user }) => catalogueRead.price({ user, id: req.params.id, query: req.query }),
    },
  };
}
