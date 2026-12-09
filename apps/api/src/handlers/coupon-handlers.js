// Coupons (services/coupon-service.js). The engine has decided who may call. For Marketing, the engine also needs the coupon's creator
// role (Q-15: only offers made by Super Admin or General Manager) and the customer's onboarder and PIN (own customers only), so both are
// loaded for it; Marketing assigns one customer at a time.
import { ApiError } from '@kpf/shared';
import { etagFor, parseIfMatch } from '../db/version.js';

const actorOf = (user) => ({ id: user._id, role: user.managementRole, fullName: user.fullName });

export function createCouponHandlers({ couponService, onboarding }) {
  const reply = ({ status, data, version }) => ({ status, data, headers: { ETag: etagFor(version) } });
  const args = ({ req, user, ip }) => ({ id: req.params.id, body: req.body, actor: actorOf(user), ip, requestId: req.id });
  return {
    get_admin_coupons: {
      handle: async ({ req, decision }) => ({
        status: 200,
        page: await couponService.list({ query: req.query, scope: decision.filter ?? null }),
      }),
    },
    post_admin_coupons: { handle: async (ctx) => reply(await couponService.create(args(ctx))) },
    patch_admin_coupons_id: {
      handle: async (ctx) => reply(await couponService.update({ ...args(ctx), expected: parseIfMatch(ctx.req.get('If-Match')) })),
    },
    post_admin_coupons_id_publish: {
      handle: async (ctx) => reply(await couponService.publish({ ...args(ctx), expected: parseIfMatch(ctx.req.get('If-Match')) })),
    },
    post_admin_coupons_id_assign: {
      load: async (req, principal) => {
        if (principal.kind !== 'management' || principal.role !== 'MARKETING') return {};
        const ids = req.body?.customerIds;
        if (!Array.isArray(ids) || ids.length !== 1)
          throw new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'Marketing assigns one of its own customers at a time.', {
            meta: { errors: [{ path: 'customerIds', message: 'MARKETING_ONE_CUSTOMER' }] },
          });
        const resource = (await couponService.ownerOf(req.params.id)) ?? { id: String(req.params.id), createdByRole: null };
        const scopeRecord = (await onboarding.scopeRecordOf(String(ids[0]))) ?? { onboardedBy: '', pins: [] };
        return { resource, scopeRecord };
      },
      handle: async (ctx) => {
        const r = await couponService.assign({ ...args(ctx), idempotencyKey: ctx.req.get('Idempotency-Key') });
        return reply(r);
      },
    },
    // The path names a coupon, so the engine wants a record to judge a Marketing caller. The caller's own id and assigned PINs stand in
    // for it (the check passes only for a Marketing user who has PINs), and the service then lists only that user's own customers.
    get_admin_coupons_id_assignments: {
      load: async (req, principal) =>
        principal.kind === 'management' && principal.role === 'MARKETING'
          ? {
              resource: { id: String(req.params.id) },
              scopeRecord: { onboardedBy: principal.id, pins: [...(principal.assignedPins ?? [])] },
            }
          : {},
      handle: async ({ req, principal, decision }) => ({
        status: 200,
        page: await couponService.listAssignments({
          id: req.params.id,
          query: req.query,
          scope:
            principal.kind === 'management' && principal.role === 'MARKETING'
              ? { kind: 'marketingScope', onboardedBy: principal.id, pins: [...(principal.assignedPins ?? [])] }
              : (decision.filter ?? null),
        }),
      }),
    },
    post_admin_coupons_id_assignments_assignmentId_revoke: {
      handle: async ({ req, user, ip }) => {
        const r = await couponService.revoke({
          id: req.params.id,
          assignmentId: req.params.assignmentId,
          body: req.body,
          actor: actorOf(user),
          idempotencyKey: req.get('Idempotency-Key'),
          ip,
          requestId: req.id,
        });
        return { status: r.status, data: r.data };
      },
    },
  };
}
