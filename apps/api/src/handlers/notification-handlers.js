// The customer's notification inbox (services/notification-service.js). Customer-only; an unknown notification and somebody else's both
// answer 404 (the engine refuses a non-owner as the same 404).
import { ApiError } from '@kpf/shared';

export function createNotificationHandlers({ notifications }) {
  return {
    get_notifications: { handle: async ({ req, user }) => ({ status: 200, page: await notifications.list({ user, query: req.query }) }) },
    // The staff inbox (D-0205): the signed-in staff member's own notices. Somebody else's notice answers 404.
    get_admin_notifications: {
      handle: async ({ req, user }) => ({ status: 200, page: await notifications.list({ user, query: req.query, staff: true }) }),
    },
    post_admin_notifications_id_read: { handle: ({ req, user }) => notifications.markRead({ user, id: req.params.id, staff: true }) },
    post_notifications_id_read: {
      load: async (req, principal) => {
        if (principal.kind !== 'customer') return {};
        const resource = await notifications.ownerOf(req.params.id);
        if (!resource) throw new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
        return { resource };
      },
      handle: ({ req, user }) => notifications.markRead({ user, id: req.params.id }),
    },
  };
}

// The Super Admin's notification configuration (services/notification-config-service.js). The engine has decided who may call; the
// provider change also needs a fresh re-authentication (operations.js).
export function createNotificationConfigHandlers({ notificationConfig }) {
  const actorOf = (user) => ({ id: user._id, role: user.managementRole, fullName: user.fullName });
  const args = ({ req, user, ip }) => ({ actor: actorOf(user), params: req.params, body: req.body, ip, requestId: req.id });
  return {
    get_admin_notification_templates: { handle: async () => ({ status: 200, page: await notificationConfig.listTemplates() }) },
    put_admin_notification_templates_key_channel_language: { handle: async (ctx) => notificationConfig.saveTemplate(args(ctx)) },
    post_admin_notification_templates_key_channel_language_publish: {
      handle: async (ctx) => notificationConfig.publishTemplate(args(ctx)),
    },
    get_admin_notification_routing: { handle: async () => notificationConfig.getRouting() },
    put_admin_notification_routing: { handle: async (ctx) => notificationConfig.putRouting(args(ctx)) },
    get_admin_notification_providers: { handle: async () => ({ status: 200, page: await notificationConfig.listProviders() }) },
    put_admin_notification_providers_channel: { handle: async (ctx) => notificationConfig.putProvider(args(ctx)) },
  };
}
