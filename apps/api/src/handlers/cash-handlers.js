// Counter cash (services/cash-service.js). The engine has decided who may call; a customer reaches only their own entry.
import { ApiError } from '@kpf/shared';

const actorOf = (user) => ({ id: user._id, role: user.managementRole, fullName: user.fullName });

export function createCashHandlers({ cashService }) {
  const request = (req, ip) => ({
    id: req.params.id,
    body: req.body,
    idempotencyKey: req.get('Idempotency-Key'),
    ip,
    requestId: req.id,
  });
  return {
    post_admin_cash_collections: {
      handle: ({ req, user, ip }) => cashService.record({ actor: actorOf(user), ...request(req, ip) }),
    },
    get_admin_cash_collections: {
      handle: async ({ req, user, decision }) => ({
        status: 200,
        page: await cashService.list({ actor: actorOf(user), query: req.query, scope: decision.filter ?? null }),
      }),
    },
    post_admin_cash_collections_id_withdraw: {
      handle: ({ req, user, ip }) => cashService.withdraw({ actor: actorOf(user), ...request(req, ip) }),
    },
    post_cash_collections_id_customer_confirmation: {
      load: async (req) => {
        const resource = await cashService.ownerOf(req.params.id);
        if (!resource) throw new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
        return { resource };
      },
      handle: ({ req, user, ip }) => cashService.confirm({ user, ...request(req, ip) }),
    },
  };
}
