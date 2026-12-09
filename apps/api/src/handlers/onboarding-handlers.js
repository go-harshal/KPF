// The review queue and the three decisions (services/onboarding-service.js), and the customer's own profile
// (services/customer-self-service.js). Authorisation is decided by the router before these run; the Marketing record scope
// arrives as `decision.filter` and is applied by the service, never trusted from the request.
import { ApiError } from '@kpf/shared';

const actorOf = (user) => ({ id: user._id, role: user.managementRole, fullName: user.fullName });
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
// Only these two roles can decide, so only for them is the record read to answer 404 for an id that does not exist. For anyone
// else nothing is read and the engine refuses, so nobody learns from a 404 that a registration exists.
const DECIDERS = Object.freeze(['SUPER_ADMIN', 'GENERAL_MANAGER']);

export function createOnboardingHandlers({ onboarding }) {
  const decide = (operationId) => ({
    // The engine needs the record (who requested it) to refuse a self-approval; without it every decision is refused.
    load: async (req, principal) => {
      if (principal.kind !== 'management' || !DECIDERS.includes(principal.role)) return {};
      const resource = await onboarding.approvalRecordOf(req.params.id);
      if (!resource) throw notFound();
      return { resource };
    },
    handle: async ({ req, user, ip }) =>
      onboarding.review({
        operationId,
        id: req.params.id,
        body: req.body,
        actor: actorOf(user),
        idempotencyKey: req.get('Idempotency-Key'),
        ip,
        requestId: req.id,
      }),
  });
  return {
    get_admin_onboarding: {
      handle: async ({ req, decision }) => {
        const page = await onboarding.list({ query: req.query, scope: decision.filter ?? null });
        return { status: 200, page };
      },
    },
    get_admin_onboarding_id: {
      // The engine needs the record's owner and PIN code to judge a Marketing caller. Nothing is read for anyone else.
      load: async (req, principal) => {
        if (principal.kind !== 'management' || principal.role !== 'MARKETING') return {};
        // A registration that does not exist is judged as one nobody is in scope for, so a missing record and one that belongs to
        // someone else get the identical refusal from the engine.
        const scopeRecord = (await onboarding.scopeRecordOf(req.params.id)) ?? { onboardedBy: '', pins: [] };
        // The engine wants both: the record (any object) and, for the Marketing scope, the owner and PIN code to compare.
        return { resource: { id: String(req.params.id) }, scopeRecord };
      },
      handle: async ({ req, decision }) => {
        const { status, data } = await onboarding.get({ id: req.params.id, scope: decision.filter ?? null });
        return { status, data };
      },
    },
    post_admin_onboarding_id_approve: decide('post_admin_onboarding_id_approve'),
    post_admin_onboarding_id_reject: decide('post_admin_onboarding_id_reject'),
    post_admin_onboarding_id_override_approve: decide('post_admin_onboarding_id_override_approve'),
  };
}

export function createCustomerSelfHandlers({ customerSelf }) {
  return {
    get_customers_me: { handle: async ({ user }) => customerSelf.me({ user }) },
    patch_customers_me: {
      handle: async ({ req, user, ip }) => customerSelf.patch({ user, body: req.body, ip, requestId: req.id }),
    },
  };
}
