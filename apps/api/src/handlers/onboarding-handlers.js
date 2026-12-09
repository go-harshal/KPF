// The review queue and the three decisions (services/onboarding-service.js), and the customer's own profile
// (services/customer-self-service.js). Authorisation is decided by the router before these run; the Marketing record scope
// arrives as `decision.filter` and is applied by the service, never trusted from the request.
const actorOf = (user) => ({ id: user._id, role: user.managementRole, fullName: user.fullName });

export function createOnboardingHandlers({ onboarding }) {
  const decide = (operationId) => ({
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
        const scopeRecord = await onboarding.scopeRecordOf(req.params.id);
        return scopeRecord ? { scopeRecord } : {};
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
