// GET /me and the management-user operations (services/user-admin-service.js). For a General Manager the engine must see the
// ROLE of the account the path names (it may act only below its own role), so that is loaded; a missing account is a 404.
import { ApiError } from '@kpf/shared';
import { etagFor, parseIfMatch } from '../db/version.js';

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const actorOf = (user) => ({ id: user._id, role: user.managementRole, fullName: user.fullName });

export function createUserAdminHandlers({ userAdmin, staffInvites, restrictions }) {
  const targeted = {
    load: async (req, principal) => {
      if (principal.kind !== 'management') return {};
      const resource = await userAdmin.roleOf(req.params.id);
      if (!resource) throw notFound();
      return { resource };
    },
  };
  const withEtag = ({ status, data, version }) => ({ status, data, headers: { ETag: etagFor(version) } });
  const change = (method) => ({
    ...targeted,
    handle: async ({ req, user, ip }) =>
      withEtag(
        await userAdmin[method]({
          id: req.params.id,
          body: req.body,
          expected: parseIfMatch(req.get('If-Match')),
          actor: actorOf(user),
          ip,
          requestId: req.id,
        }),
      ),
  });
  return {
    get_me: { handle: async ({ user }) => userAdmin.me({ user }) },
    put_me_language: { handle: async ({ req, user }) => userAdmin.setLanguage({ user, language: req.body.language }) },
    // Only Super Admin is shown whether a colleague has an authenticator set up (D-0190), so the service is told who is asking.
    get_admin_users: {
      handle: async ({ req, user }) => ({ status: 200, page: await userAdmin.list({ query: req.query, viewer: actorOf(user) }) }),
    },
    get_admin_users_id: {
      ...targeted,
      handle: async ({ req, user }) => withEtag(await userAdmin.get({ id: req.params.id, viewer: actorOf(user) })),
    },
    patch_admin_users_id: change('patch'),
    get_admin_users_id_permissions: {
      ...targeted,
      handle: async ({ req, user }) => restrictions.get({ id: req.params.id, actor: actorOf(user) }),
    },
    put_admin_users_id_permissions: {
      ...targeted,
      handle: async ({ req, user, ip }) =>
        restrictions.replace({ id: req.params.id, body: req.body, actor: actorOf(user), ip, requestId: req.id }),
    },
    post_admin_users_id_deactivate: change('deactivate'),
    post_admin_users_id_reactivate: change('reactivate'),
    post_admin_users_id_delete: {
      ...targeted,
      handle: async ({ req, user, ip }) =>
        userAdmin.erase({ id: req.params.id, body: req.body, actor: actorOf(user), ip, requestId: req.id }),
    },
    // A General Manager may only create the roles below General Manager, so the engine is shown the role being asked for (D-0188).
    // A body with no usable role is shown none, which the engine refuses for a General Manager; the service then judges Super Admin's body.
    post_admin_users: {
      load: async (req, principal) => {
        if (principal.kind !== 'management') return {};
        const role = req.body?.role;
        return typeof role === 'string' ? { resource: { role } } : {};
      },
      handle: async ({ req, user, ip }) => {
        const out = await staffInvites.create({
          body: req.body,
          idempotencyKey: req.get('Idempotency-Key'),
          actor: actorOf(user),
          ip,
          requestId: req.id,
        });
        return { status: out.status, data: out.data };
      },
    },
    post_admin_users_id_email: {
      ...targeted,
      handle: async ({ req, user, ip }) => {
        const out = await staffInvites.changeEmail({
          id: req.params.id,
          body: req.body,
          idempotencyKey: req.get('Idempotency-Key'),
          actor: actorOf(user),
          ip,
          requestId: req.id,
        });
        return { status: out.status, data: out.data };
      },
    },
    post_admin_users_id_activation_resend: {
      ...targeted,
      handle: async ({ req, user, ip }) => {
        const out = await staffInvites.resend({
          id: req.params.id,
          idempotencyKey: req.get('Idempotency-Key'),
          actor: actorOf(user),
          ip,
          requestId: req.id,
        });
        return { status: out.status, data: out.data };
      },
    },
  };
}
