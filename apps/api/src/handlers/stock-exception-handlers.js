// Stock exception reads (services/stock-exception-read-service.js). The engine has decided who may call.
import { etagFor } from '../db/version.js';

export function createStockExceptionHandlers({ stockExceptions }) {
  return {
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
