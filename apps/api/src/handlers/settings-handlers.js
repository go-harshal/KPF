// Settings (services/settings-service.js). The engine has decided the caller may use the settings function; the service decides which
// keys that role may see or change.
import { etagFor } from '../db/version.js';

export function createSettingsHandlers({ settings }) {
  const actorOf = (user, principal) => ({ id: user._id, role: principal.role, fullName: user.fullName });
  const withEtag = (r) => ({ status: r.status, data: r.data, headers: { ETag: etagFor(r.version) } });
  return {
    get_contact: {
      rateLimit: (_req, { ip }) => ({ ip }),
      handle: async () => ({ status: 200, data: await settings.publicContact(), headers: { 'Cache-Control': 'public, max-age=60' } }),
    },
    get_admin_settings: {
      handle: async ({ principal }) => ({ status: 200, page: await settings.list({ role: principal.role }) }),
    },
    get_admin_settings_key: {
      handle: async ({ req, principal }) => withEtag(await settings.get({ role: principal.role, key: req.params.key })),
    },
    patch_admin_settings_key: {
      // Who sees what is a permission change: it asks for a fresh authenticator code.
      sensitive: (req) => req.params.key === 'AM_MASKING',
      handle: async ({ req, user, principal, ip }) =>
        withEtag(
          await settings.save({
            actor: actorOf(user, principal),
            key: req.params.key,
            body: req.body,
            ifMatch: req.get('If-Match'),
            ip,
            requestId: req.id,
          }),
        ),
    },
  };
}
