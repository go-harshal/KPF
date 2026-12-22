// Products and variants (services/product-service.js). The engine has already decided who may call.
import { etagFor, parseIfMatch } from '../db/version.js';

const actorOf = (user) => ({ id: user._id, role: user.managementRole, fullName: user.fullName });

export function createProductHandlers({ productService }) {
  const reply = ({ status, data, version }) => ({ status, data, headers: { ETag: etagFor(version) } });
  const args = ({ req, user, ip }) => ({ id: req.params.id, body: req.body, actor: actorOf(user), ip, requestId: req.id });
  const run = (method, { ifMatch = false } = {}) => ({
    handle: async (ctx) =>
      reply(await productService[method](ifMatch ? { ...args(ctx), expected: parseIfMatch(ctx.req.get('If-Match')) } : args(ctx))),
  });
  return {
    get_admin_catalogue_products: { handle: async ({ req }) => ({ status: 200, page: await productService.list({ query: req.query }) }) },
    get_admin_catalogue_products_id: run('get'),
    post_admin_catalogue_products: run('create'),
    patch_admin_catalogue_products_id: run('update', { ifMatch: true }),
    post_admin_catalogue_products_id_variants: run('variants'),
    post_admin_catalogue_products_id_publish: run('publish', { ifMatch: true }),
    post_admin_catalogue_products_id_unpublish: run('unpublish'),
    post_admin_catalogue_products_id_archive: run('archive'),
    post_admin_catalogue_products_id_discard: run('discard'),
    post_admin_catalogue_products_id_restore: run('restore'),
    get_admin_catalogue_products_id_history: {
      handle: async ({ req }) => ({ status: 200, page: await productService.history({ id: req.params.id, query: req.query }) }),
    },
  };
}
