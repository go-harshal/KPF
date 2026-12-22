// Units, pricing classes and categories (services/catalogue-masters-service.js). The engine has already decided who may call.
import { etagFor, parseIfMatch } from '../db/version.js';

const actorOf = (user) => ({ id: user._id, role: user.managementRole, fullName: user.fullName });

export function createCatalogueMastersHandlers({ masters }) {
  const reply = ({ status, data, version }) => ({ status, data, headers: { ETag: etagFor(version) } });
  const args = ({ req, user, ip }) => ({ id: req.params.id, body: req.body, actor: actorOf(user), ip, requestId: req.id });
  const edit = (method) => ({
    handle: async (ctx) => reply(await masters[method]({ ...args(ctx), expected: parseIfMatch(ctx.req.get('If-Match')) })),
  });
  const create = (method) => ({ handle: async (ctx) => reply(await masters[method](args(ctx))) });
  const list = (method) => ({ handle: async ({ req }) => ({ status: 200, page: await masters[method]({ query: req.query }) }) });
  return {
    get_admin_catalogue_units: list('listUnits'),
    post_admin_catalogue_units: create('createUnit'),
    patch_admin_catalogue_units_id: edit('updateUnit'),
    get_admin_pricing_classes: list('listPricingClasses'),
    post_admin_pricing_classes: create('createPricingClass'),
    patch_admin_pricing_classes_id: edit('updatePricingClass'),
    get_admin_catalogue_categories: list('listCategories'),
    get_admin_catalogue_categories_id: { handle: async (ctx) => reply(await masters.getCategory(args(ctx))) },
    post_admin_catalogue_categories: create('createCategory'),
    patch_admin_catalogue_categories_id: edit('updateCategory'),
    post_admin_catalogue_categories_id_publish: edit('publishCategory'),
    post_admin_catalogue_categories_id_archive: { handle: async (ctx) => reply(await masters.archiveCategory(args(ctx))) },
    post_admin_catalogue_categories_id_discard: create('discardCategory'),
    post_admin_catalogue_categories_id_restore: create('restoreCategory'),
    get_admin_catalogue_categories_id_history: {
      handle: async ({ req }) => ({ status: 200, page: await masters.categoryHistory({ id: req.params.id, query: req.query }) }),
    },
  };
}
