// Cart, quote, orders (services/order-service.js). The engine has decided who may call. A customer's order is loaded so the engine can
// refuse one that is not theirs (a missing order and somebody else's both answer 404); a staff decision loads the order so the engine
// can apply the Marketing scope and the self-approval rule.
import { ApiError } from '@kpf/shared';
import { etagFor } from '../db/version.js';

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const actorOf = (user) => ({ id: user._id, role: user.managementRole, fullName: user.fullName });

export function createOrderHandlers({ orders }) {
  const withEtag = (r) => ({ status: r.status, data: r.data, headers: { ETag: etagFor(r.version) } });
  const common = ({ req, user, ip }) => ({
    id: req.params.id,
    body: req.body,
    idempotencyKey: req.get('Idempotency-Key'),
    ip,
    requestId: req.id,
    user,
  });
  const owned = {
    load: async (req, principal) => {
      if (principal.kind !== 'customer') return {};
      const resource = await orders.ownerOf(req.params.id);
      if (!resource) throw notFound();
      return { resource };
    },
  };
  const staffRecord = {
    load: async (req) => {
      const found = await orders.scopeRecordOf(req.params.id);
      if (!found) throw notFound();
      return found;
    },
  };
  const moves = {
    post_admin_orders_id_ready_for_pickup: { from: ['PROCESSING'], to: 'READY_FOR_PICKUP' },
    post_admin_orders_id_collected: { from: ['READY_FOR_PICKUP'], to: 'COLLECTED' },
    post_admin_orders_id_complete: { from: ['COLLECTED'], to: 'COMPLETED' },
    post_admin_orders_id_hold: { from: ['PROCESSING', 'READY_FOR_PICKUP'], to: 'ON_HOLD', reasonRequired: true, holds: true },
    post_admin_orders_id_processing: {
      from: ['ON_HOLD', 'STOCK_EXCEPTION'],
      to: (o) => (o.status === 'ON_HOLD' ? (o.heldFrom ?? 'PROCESSING') : 'PROCESSING'),
      resumes: true,
      deducts: true,
    },
    post_admin_orders_id_cancel: {
      from: ['PENDING_APPROVAL', 'CONFIRMED', 'PAYMENT_PENDING'],
      to: 'CANCELLED',
      reasonRequired: true,
      unpaidOnly: true,
      // A paid order whose money has all been refunded can be closed. Stock already taken is not put back automatically.
      refundedFrom: ['PROCESSING', 'STOCK_EXCEPTION', 'ON_HOLD', 'READY_FOR_PICKUP'],
    },
  };
  const staffMoves = Object.fromEntries(
    Object.entries(moves).map(([op, rule]) => [
      op,
      {
        ...staffRecord,
        handle: async (ctx) => withEtag(await orders.staffMove({ op, ...rule }, { ...common(ctx), actor: actorOf(ctx.user) })),
      },
    ]),
  );
  return {
    get_cart: { handle: async ({ user }) => orders.getCart({ user }) },
    put_cart: { handle: async ({ req, user }) => orders.putCart({ user, body: req.body }) },
    post_cart_coupons_validate: { handle: async ({ req, user }) => orders.validateCoupons({ user, body: req.body }) },
    post_orders_quote: { handle: async ({ req, user }) => orders.quote({ user, body: req.body }) },
    post_orders: { handle: async (ctx) => withEtag(await orders.placeOrder(common(ctx))) },
    get_orders: { handle: async ({ req, user }) => ({ status: 200, page: await orders.listMine({ user, query: req.query }) }) },
    get_orders_id: { ...owned, handle: async ({ req, user }) => withEtag(await orders.getMine({ user, id: req.params.id })) },
    patch_orders_id: { ...owned, handle: async (ctx) => withEtag(await orders.edit(common(ctx))) },
    post_orders_id_cancel: { ...owned, handle: async (ctx) => withEtag(await orders.cancel(common(ctx))) },
    post_orders_id_collected: { ...owned, handle: async (ctx) => withEtag(await orders.collect(common(ctx))) },
    post_orders_id_price_acceptance: { ...owned, handle: async (ctx) => withEtag(await orders.acceptPrice(common(ctx))) },
    put_admin_orders_id_collection_date: {
      ...staffRecord,
      handle: async (ctx) => withEtag(await orders.setCollectionDate({ ...common(ctx), actor: actorOf(ctx.user) })),
    },
    get_admin_orders: {
      handle: async ({ req, decision }) => ({
        status: 200,
        page: await orders.listAdmin({ query: req.query, scope: decision.filter ?? null }),
      }),
    },
    get_admin_orders_id: {
      load: async (req, principal) => {
        if (principal.kind !== 'management' || principal.role !== 'MARKETING') return {};
        const found = await orders.scopeRecordOf(req.params.id);
        // A missing order is judged as one nobody is in scope for, so it answers exactly like one outside the caller's scope.
        return found ?? { resource: { id: String(req.params.id) }, scopeRecord: { onboardedBy: '', pins: [] } };
      },
      handle: async ({ req, decision }) => withEtag(await orders.getAdmin({ id: req.params.id, scope: decision.filter ?? null })),
    },
    post_admin_orders_id_approve: {
      ...staffRecord,
      handle: async (ctx) => withEtag(await orders.approve({ ...common(ctx), actor: actorOf(ctx.user) })),
    },
    ...staffMoves,
    patch_admin_orders_id: {
      ...staffRecord,
      handle: async (ctx) => withEtag(await orders.adminEdit({ ...common(ctx), actor: actorOf(ctx.user) })),
    },
    post_admin_orders_id_reprice: {
      ...staffRecord,
      handle: async (ctx) => withEtag(await orders.reprice({ ...common(ctx), actor: actorOf(ctx.user) })),
    },
    post_admin_orders_id_set_actual_quantity: {
      ...staffRecord,
      handle: async (ctx) => withEtag(await orders.setActualQuantity({ ...common(ctx), actor: actorOf(ctx.user) })),
    },
    post_admin_orders_id_partial_fulfilment: {
      ...staffRecord,
      handle: async (ctx) => withEtag(await orders.partialFulfilment({ ...common(ctx), actor: actorOf(ctx.user) })),
    },
    post_admin_orders_id_reject: {
      ...staffRecord,
      handle: async (ctx) => withEtag(await orders.reject({ ...common(ctx), actor: actorOf(ctx.user) })),
    },
  };
}
