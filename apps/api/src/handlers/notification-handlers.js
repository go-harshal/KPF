// The customer's notification inbox (services/notification-service.js). Customer-only; an unknown notification and somebody else's both
// answer 404 (the engine refuses a non-owner as the same 404).
import { ApiError } from '@kpf/shared';

export function createNotificationHandlers({ notifications }) {
  return {
    get_notifications: { handle: async ({ req, user }) => ({ status: 200, page: await notifications.list({ user, query: req.query }) }) },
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
