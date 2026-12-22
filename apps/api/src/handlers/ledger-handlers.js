// Statements (services/ledger-service.js). The engine has decided who may call; a customer reaches only their own accounts, and a
// Marketing member only those of their own customers.
import { ApiError } from '@kpf/shared';

const actorOf = (user) => ({ id: user._id, role: user.managementRole, fullName: user.fullName });
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');

export function createLedgerHandlers({ ledgerService }) {
  const request = (req, ip) => ({
    body: req.body,
    idempotencyKey: req.get('Idempotency-Key'),
    ip,
    requestId: req.id,
  });
  const staffRecord = {
    load: async (req) => {
      const found = await ledgerService.scopeRecordOf(req.params.id);
      if (!found) throw notFound();
      return found;
    },
  };
  return {
    get_customers_me_ledgers: {
      handle: async ({ req, user }) => ({ status: 200, page: await ledgerService.listMine({ user, query: req.query }) }),
    },
    get_customers_me_ledgers_id_statement: {
      load: async (req) => {
        const resource = await ledgerService.ownerOf(req.params.id);
        if (!resource) throw notFound();
        return { resource };
      },
      handle: ({ req, user }) => ledgerService.statementMine({ user, id: req.params.id, query: req.query }),
    },
    get_customers_me_statement: {
      handle: ({ req, user }) => ledgerService.combinedMine({ user, query: req.query }),
    },
    get_admin_customers_id_statement: {
      load: async (req) => {
        const found = await ledgerService.customerScopeRecord(req.params.id);
        if (!found) throw notFound();
        return found;
      },
      handle: ({ req, user, ip }) =>
        ledgerService.combinedOf({ id: req.params.id, query: req.query, actor: actorOf(user), ip, requestId: req.id }),
    },
    get_admin_ledgers: {
      handle: async ({ req, decision }) => ({
        status: 200,
        page: await ledgerService.list({ query: req.query, scope: decision.filter ?? null }),
      }),
    },
    get_admin_ledgers_id_statement: {
      ...staffRecord,
      handle: ({ req, user, ip }) =>
        ledgerService.statementOf({ id: req.params.id, query: req.query, actor: actorOf(user), ip, requestId: req.id }),
    },
    post_admin_ledgers_id_opening_balance: {
      ...staffRecord,
      handle: ({ req, user, ip }) => ledgerService.openingBalance({ actor: actorOf(user), id: req.params.id, ...request(req, ip) }),
    },
    post_admin_ledger_adjustments: {
      handle: async ({ req, user, ip }) => {
        const out = await ledgerService.adjust({ actor: actorOf(user), ...request(req, ip) });
        return { status: out.status, data: { ...out.data, requestId: req.id } };
      },
    },
  };
}
