// The three Marketing-assisted draft operations (services/draft-service.js). Authorisation is decided by the router before these
// run. The engine judges a Marketing caller on a record it is handed, so `load` builds that record from the server's own data (or,
// for a create, from the one PIN code the body names), never from anything the request says about the caller.
import { ApiError } from '@kpf/shared';
import { etagFor } from '../db/version.js';

const actorOf = (user) => ({ id: user._id, role: user.managementRole, fullName: user.fullName });
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const WRITERS = Object.freeze(['SUPER_ADMIN', 'GENERAL_MANAGER', 'MARKETING']);
const isWriter = (principal) => principal.kind === 'management' && WRITERS.includes(principal.role);

export function createDraftHandlers({ drafts, onboarding }) {
  const reply = (status, { resource, version }) => ({ status, data: resource, headers: { ETag: etagFor(version) } });
  return {
    post_admin_onboarding_drafts: {
      // The body is not validated yet when this runs: take only a string, and fail closed (an empty PIN code matches nothing).
      // Exactly ONE PIN code: the engine passes when ANY listed PIN code is assigned, so a list would be a way round the rule.
      load: async (req, principal) => {
        if (principal.kind !== 'management' || principal.role !== 'MARKETING') return {};
        const pin = req.body?.address?.pinCodeId;
        return { resource: { status: 'DRAFT', onboardedBy: String(principal.id), pins: [typeof pin === 'string' ? pin : ''] } };
      },
      handle: async ({ req, user, principal, ip }) =>
        reply(
          201,
          await drafts.create({ body: req.body, actor: actorOf(user), assignedPins: principal.assignedPins ?? [], ip, requestId: req.id }),
        ),
    },
    get_admin_onboarding_drafts: {
      handle: async ({ req, decision }) => ({
        status: 200,
        page: await onboarding.listDrafts({ query: req.query, scope: decision.filter ?? null }),
      }),
    },
    patch_admin_onboarding_drafts_id: {
      // The engine does not insist on a record for Super Admin and General Manager, so without this it would never see that the
      // record is no longer a draft. Marketing: a missing draft is judged as one nobody is in scope for (same refusal as a draft
      // that is somebody else's). Nothing is read for roles that cannot write.
      load: async (req, principal) => {
        if (!isWriter(principal)) return {};
        const record = await drafts.recordOf(req.params.id);
        if (!record) {
          if (principal.role === 'MARKETING') return { resource: { status: 'DRAFT', onboardedBy: '', pins: [] } };
          throw notFound();
        }
        return { resource: record };
      },
      handle: async ({ req, user, principal, ip }) =>
        reply(
          200,
          await drafts.update({
            id: req.params.id,
            ifMatch: req.get('If-Match'),
            body: req.body,
            actor: actorOf(user),
            assignedPins: principal.assignedPins ?? [],
            ip,
            requestId: req.id,
          }),
        ),
    },
  };
}
