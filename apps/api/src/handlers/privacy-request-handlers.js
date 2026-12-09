// Data-protection requests (services/privacy-request-service.js). The engine has decided who may call. Two operations need the record
// loaded for it: reading one's own (owner) and processing (the approval check needs who created it and its status).
import { ApiError } from '@kpf/shared';

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const actorOf = (user) => ({ id: user._id, role: user.managementRole, fullName: user.fullName });

export function createPrivacyRequestHandlers({ privacy }) {
  return {
    post_customers_me_privacy_requests: {
      handle: ({ req, user, ip }) =>
        privacy.create({ user, body: req.body, idempotencyKey: req.get('Idempotency-Key'), ip, requestId: req.id }),
    },
    get_customers_me_privacy_requests: {
      handle: async ({ req, user }) => ({ status: 200, page: await privacy.listMine({ user, query: req.query }) }),
    },
    get_customers_me_privacy_requests_id: {
      load: async (req, principal) => {
        if (principal.kind !== 'customer') return {};
        const resource = await privacy.ownerOf(req.params.id);
        if (!resource) throw notFound();
        return { resource };
      },
      handle: ({ req, user }) => privacy.getMine({ user, id: req.params.id }),
    },
    get_admin_privacy_requests: { handle: async ({ req }) => ({ status: 200, page: await privacy.listAll({ query: req.query }) }) },
    get_admin_privacy_requests_id: { handle: ({ req }) => privacy.getOne({ id: req.params.id }) },
    post_admin_privacy_requests_id_process: {
      load: async (req, principal) => {
        if (principal.kind !== 'management') return {};
        const resource = await privacy.loadForDecision(req.params.id);
        if (!resource) throw notFound();
        return { resource };
      },
      handle: ({ req, user, ip }) =>
        privacy.process({
          id: req.params.id,
          body: req.body,
          actor: actorOf(user),
          idempotencyKey: req.get('Idempotency-Key'),
          ip,
          requestId: req.id,
        }),
    },
  };
}
