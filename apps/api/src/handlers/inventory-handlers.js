// Inventory (services/inventory-service.js). The engine has decided who may call; approving an adjustment also needs a resource that
// carries its creator, so the engine can refuse self-approval.
import { ApiError } from '@kpf/shared';
import { etagFor } from '../db/version.js';

const actorOf = (user) => ({ id: user._id, role: user.managementRole, fullName: user.fullName });

export function createInventoryHandlers({ inventory }) {
  const command = (method) => ({
    handle: async ({ req, user, ip }) =>
      inventory[method]({
        body: req.body,
        query: req.query,
        actor: actorOf(user),
        idempotencyKey: req.get('Idempotency-Key'),
        ip,
        requestId: req.id,
      }),
  });
  const stockCountCommand = (method, { req, user, ip }) =>
    inventory[method]({
      id: req.params.id,
      body: req.body,
      actor: actorOf(user),
      idempotencyKey: req.get('Idempotency-Key'),
      ip,
      requestId: req.id,
    });
  return {
    get_admin_inventory_location: { handle: async () => inventory.getLocation() },
    put_admin_inventory_location: {
      handle: async ({ req, user, ip }) => {
        const r = await inventory.putLocation({ body: req.body, actor: actorOf(user), ip, requestId: req.id });
        return { status: r.status, data: r.data, headers: { ETag: etagFor(r.data.version) } };
      },
    },
    get_admin_inventory_balances: {
      handle: async ({ req }) => ({ status: 200, page: await inventory.listBalances({ query: req.query }) }),
    },
    get_admin_inventory_adjustments: {
      handle: async ({ req }) => ({ status: 200, page: await inventory.listAdjustments({ query: req.query }) }),
    },
    get_admin_inventory_movements: {
      handle: async ({ req }) => ({ status: 200, page: await inventory.listMovements({ query: req.query }) }),
    },
    get_admin_inventory_stock_counts: {
      handle: async ({ req }) => ({ status: 200, page: await inventory.listStockCounts({ query: req.query }) }),
    },
    post_admin_inventory_stock_counts: {
      handle: async (ctx) => {
        const r = await command('createStockCount').handle(ctx);
        return { status: r.status, data: r.data, headers: { ETag: etagFor(r.version) } };
      },
    },
    post_admin_inventory_stock_counts_id_submit: {
      handle: async (ctx) => {
        const r = await stockCountCommand('submitStockCount', ctx);
        return { status: r.status, data: r.data, headers: { ETag: etagFor(r.version) } };
      },
    },
    post_admin_inventory_stock_counts_id_reconcile: {
      // The engine refuses self-approval, so it needs the count's creator and state.
      load: async (req, principal) => {
        if (principal.kind !== 'management') return {};
        const resource = await inventory.loadStockCount(req.params.id);
        if (!resource) throw new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
        return { resource };
      },
      handle: async (ctx) => {
        const r = await stockCountCommand('reconcileStockCount', ctx);
        return { status: r.status, data: r.data, headers: { ETag: etagFor(r.version) } };
      },
    },
    post_admin_inventory_opening_balance: command('openingBalance'),
    post_admin_inventory_receipts: command('receipt'),
    post_admin_inventory_adjustments: {
      handle: async (ctx) => {
        const r = await command('createAdjustment').handle(ctx);
        return { status: r.status, data: r.data, headers: { ETag: etagFor(r.version) } };
      },
    },
    post_admin_inventory_adjustments_id_approve: {
      load: async (req, principal) => {
        if (principal.kind !== 'management') return {};
        const resource = await inventory.loadAdjustment(req.params.id);
        if (!resource) throw new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
        return { resource };
      },
      handle: async ({ req, user, ip }) => {
        const r = await inventory.approveAdjustment({
          id: req.params.id,
          body: req.body,
          actor: actorOf(user),
          idempotencyKey: req.get('Idempotency-Key'),
          ip,
          requestId: req.id,
        });
        return { status: r.status, data: r.data, headers: { ETag: etagFor(r.version) } };
      },
    },
  };
}
