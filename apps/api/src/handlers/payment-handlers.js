// Razorpay payment creation, payment read and the provider webhook (services/payment-service.js).
import { ApiError } from '@kpf/shared';

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');

export function createPaymentHandlers({ payments, orders, creditStateOf = null }) {
  const actorOf = (user) => ({ id: user._id, role: user.managementRole, fullName: user.fullName });
  return {
    get_admin_payments_reconciliation: {
      handle: async ({ req }) => ({ status: 200, page: await payments.list({ query: req.query }) }),
    },
    post_admin_payments_id_reconcile: {
      load: async (req) => {
        const resource = await payments.recordOf(req.params.id);
        if (!resource) throw notFound();
        return { resource };
      },
      handle: async ({ req, user, ip }) => {
        const r = await payments.reconcile({ actor: actorOf(user), id: req.params.id, body: req.body, ip, requestId: req.id });
        return { status: r.status, data: r.data };
      },
    },
    post_admin_refunds: {
      handle: async ({ req, user, ip }) => {
        const r = await payments.refund({
          actor: actorOf(user),
          body: req.body,
          idempotencyKey: req.get('Idempotency-Key'),
          ip,
          requestId: req.id,
        });
        return { status: r.status, data: r.data };
      },
    },
    get_admin_refunds: {
      handle: async ({ req }) => ({ status: 200, page: await payments.listRefunds({ query: req.query, creditStateOf }) }),
    },
    post_orders_id_payments_razorpay: {
      load: async (req, principal) => {
        if (principal.kind !== 'customer') return {};
        const resource = await orders.ownerOf(req.params.id);
        if (!resource) throw notFound();
        return { resource };
      },
      handle: async ({ req, user, ip }) => {
        const r = await payments.createRazorpay({
          user,
          id: req.params.id,
          body: req.body,
          idempotencyKey: req.get('Idempotency-Key'),
          ip,
          requestId: req.id,
        });
        return { status: r.status, data: r.data };
      },
    },
    get_payments_id: {
      load: async (req, principal) => {
        if (principal.kind !== 'customer') return {};
        const resource = await payments.ownerOf(req.params.id);
        if (!resource) throw notFound();
        return { resource };
      },
      handle: async ({ req, user }) => {
        const r = await payments.get({ user, id: req.params.id, requestId: req.id });
        return { status: 200, data: r.data };
      },
    },
    post_webhooks_razorpay: {
      handle: async ({ req }) => {
        const data = await payments.handleWebhook({
          raw: req.rawBody,
          signature: req.get('X-Razorpay-Signature'),
          eventId: req.get('X-Razorpay-Event-Id'),
          body: req.body,
          requestId: req.id,
        });
        return { status: data.duplicate ? 200 : 202, data };
      },
    },
  };
}
