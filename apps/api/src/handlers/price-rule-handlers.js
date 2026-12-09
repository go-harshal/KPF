// Price rules and the price history (services/price-rule-service.js). The engine has already decided who may call; publishing needs
// a recent critical step-up, which the engine also checks.
import { etagFor, parseIfMatch } from '../db/version.js';

const actorOf = (user) => ({ id: user._id, role: user.managementRole, fullName: user.fullName });

export function createPriceRuleHandlers({ priceRules }) {
  const reply = ({ status, data, version }) => ({ status, data, headers: { ETag: etagFor(version) } });
  const args = ({ req, user, ip }) => ({ id: req.params.id, body: req.body, actor: actorOf(user), ip, requestId: req.id });
  return {
    get_admin_pricing_rules: { handle: async ({ req }) => ({ status: 200, page: await priceRules.list({ query: req.query }) }) },
    get_admin_pricing_history: { handle: async ({ req }) => ({ status: 200, page: await priceRules.history({ query: req.query }) }) },
    get_admin_pricing_class_defaults: {
      handle: async ({ req }) => ({ status: 200, page: await priceRules.listDefaults({ query: req.query }) }),
    },
    put_admin_pricing_class_defaults: {
      handle: async ({ req, user, ip }) => ({
        status: 200,
        data: (await priceRules.putDefault({ body: req.body, actor: actorOf(user), ip, requestId: req.id })).data,
      }),
    },
    post_admin_pricing_rules: { handle: async (ctx) => reply(await priceRules.create(args(ctx))) },
    patch_admin_pricing_rules_id: {
      handle: async (ctx) => reply(await priceRules.update({ ...args(ctx), expected: parseIfMatch(ctx.req.get('If-Match')) })),
    },
    post_admin_pricing_rules_id_publish: {
      handle: async (ctx) => reply(await priceRules.publish({ ...args(ctx), expected: parseIfMatch(ctx.req.get('If-Match')) })),
    },
  };
}
