// Cash entries (services/cash-service.js). The engine has decided who may call; a customer reaches only their own entry, and nobody
// approves their own.
import { ApiError } from '@kpf/shared';

const actorOf = (user) => ({ id: user._id, role: user.managementRole, fullName: user.fullName });

export function createCashHandlers({ cashService, orderService }) {
  const request = (req, ip) => ({
    id: req.params.id,
    body: req.body,
    idempotencyKey: req.get('Idempotency-Key'),
    ifMatch: req.get('If-Match'),
    ip,
    requestId: req.id,
  });
  // For approve and reject the engine needs to know whose entry it is.
  const decided = (name) => ({
    load: async (req) => {
      const resource = await cashService.deciderCheckOf(req.params.id);
      if (!resource) throw new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
      return { resource };
    },
    handle: ({ req, user, ip }) => cashService[name]({ actor: actorOf(user), ...request(req, ip) }),
  });
  // Disputing, correcting and reversing are not approvals: an entry's own collector may do them if their role allows.
  const acted = (name) => ({
    load: async (req) => ({ resource: { id: String(req.params.id) } }),
    handle: ({ req, user, ip }) => cashService[name]({ actor: actorOf(user), ...request(req, ip) }),
  });
  return {
    post_admin_cash_collections_id_approve: decided('approve'),
    post_admin_cash_collections_id_reject: decided('reject'),
    post_admin_cash_collections_id_dispute: acted('dispute'),
    post_admin_cash_collections_id_correct: acted('correct'),
    post_admin_cash_collections_id_reverse: acted('reverse'),
    post_admin_cash_collections: {
      // A Marketing caller reaches only an order of a customer they onboarded, in a PIN code assigned to them.
      load: async (req) => {
        const orderId = await cashService.orderIdOf(req.body ?? {});
        const found = orderId ? await orderService.scopeRecordOf(orderId) : null;
        return { scopeRecord: found?.scopeRecord ?? { onboardedBy: '', pins: [] }, resource: {} };
      },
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
