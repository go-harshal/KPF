// The three staff hand-off operations and the five customer ones (services/handoff-service.js). The router has already decided who
// may call them. For the staff ones, `load` hands the engine the stored draft (never anything the request says about the caller).
// For the customer ones the principal is the hand-off session, bound to one draft by the resolver; `session` is that hand-off record.
import { ApiError } from '@kpf/shared';
import { parseIdempotencyKey } from '../db/idempotency.js';

const actorOf = (user) => ({ id: user._id, role: user.managementRole, fullName: user.fullName });
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const WRITERS = Object.freeze(['SUPER_ADMIN', 'GENERAL_MANAGER', 'MARKETING']);

export function createHandoffHandlers({ handoffs, drafts }) {
  // The engine judges a Marketing caller on a record. A missing draft is judged as one nobody is in scope for.
  const loadDraft = (allowed) => async (req, principal) => {
    if (principal.kind !== 'management' || !allowed(principal)) return {};
    const record = await drafts.recordOf(req.params.id);
    if (!record) {
      if (principal.role === 'MARKETING') return { resource: { status: 'DRAFT', onboardedBy: '', pins: [] } };
      throw notFound();
    }
    return { resource: record };
  };
  const ipOnly = (_req, { ip }) => ({ ip });

  return {
    post_admin_onboarding_drafts_id_handoff: {
      load: loadDraft((p) => WRITERS.includes(p.role)),
      // The link is shown once and cannot be replayed, so there is no stored replay of this answer. A second request while the
      // link is waiting is refused (409), which is what makes a retry safe.
      handle: async ({ req, user, ip }) => ({
        status: 202,
        data: await handoffs.issue({ draftId: req.params.id, body: req.body, actor: actorOf(user), ip, requestId: req.id }),
      }),
    },
    get_admin_onboarding_drafts_id_handoff: {
      load: loadDraft(() => true),
      handle: async ({ req }) => ({ status: 200, data: await handoffs.stateOf(req.params.id) }),
    },
    post_admin_onboarding_drafts_id_handoff_revoke: {
      load: loadDraft((p) => WRITERS.includes(p.role)),
      handle: async ({ req, user, ip }) => ({
        status: 200,
        data: await handoffs.revoke({ draftId: req.params.id, reason: req.body.reason, actor: actorOf(user), ip, requestId: req.id }),
      }),
    },

    post_handoff_redeem: {
      rateLimit: ipOnly,
      handle: async ({ req, ip }) => ({ status: 200, data: await handoffs.redeem({ token: req.body.token, ip, requestId: req.id }) }),
    },
    get_handoff_draft: {
      rateLimit: ipOnly,
      handle: async ({ principal, session }) => ({ status: 200, data: await handoffs.readDraft({ principal, handoff: session }) }),
    },
    patch_handoff_draft: {
      rateLimit: ipOnly,
      handle: async ({ req, principal, session, ip }) => ({
        status: 200,
        data: await handoffs.patchDraft({ principal, handoff: session, body: req.body, ip, requestId: req.id }),
      }),
    },
    post_handoff_email_verify: {
      rateLimit: ipOnly,
      handle: async ({ req, principal, session, ip }) => ({
        status: 200,
        data: await handoffs.verifyEmail({ principal, handoff: session, token: req.body.token, ip, requestId: req.id }),
      }),
    },
    post_handoff_submit: {
      rateLimit: ipOnly,
      // The header is required by the contract. A successful submit ends the session, so a repeat of the same request is refused
      // (401) and cannot submit twice; the app then signs the customer in.
      handle: async ({ req, principal, session, ip }) => {
        parseIdempotencyKey(req.get('Idempotency-Key'));
        return { status: 200, data: await handoffs.submit({ principal, handoff: session, body: req.body, ip, requestId: req.id }) };
      },
    },
  };
}
