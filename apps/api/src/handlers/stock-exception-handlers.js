// Stock exception reads (services/stock-exception-read-service.js) and the one way to close one. The engine has decided who may call.
import { etagFor } from '../db/version.js';

export function createStockExceptionHandlers({ stockExceptions, orders }) {
  return {
    post_admin_inventory_exceptions_id_resolve: {
      load: async (req) => {
        const found = await stockExceptions.get({ id: req.params.id });
        return orders.scopeRecordOf(found.data.orderId);
      },
      handle: async ({ req, user, ip }) => {
        await orders.resolveStockException({
          exceptionId: req.params.id,
          body: req.body,
          actor: { id: user._id, role: user.managementRole, fullName: user.fullName },
          idempotencyKey: req.get('Idempotency-Key'),
          ip,
          requestId: req.id,
        });
        const after = await stockExceptions.get({ id: req.params.id });
        return { status: 200, data: after.data, headers: { ETag: etagFor(after.version) } };
      },
    },
    get_admin_inventory_exceptions: {
      handle: async ({ req }) => ({ status: 200, page: await stockExceptions.list({ query: req.query }) }),
    },
    get_admin_inventory_exceptions_id: {
      handle: async ({ req }) => {
        const r = await stockExceptions.get({ id: req.params.id });
        return { status: r.status, data: r.data, headers: { ETag: etagFor(r.version) } };
      },
    },
  };
}
