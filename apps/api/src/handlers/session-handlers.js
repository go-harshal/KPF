// "My sessions" (customers and management users, own sessions only). Rules live in services/session-service.js.
export function createSessionHandlers({ sessionsService }) {
  return {
    get_me_sessions: {
      handle: async ({ req, user, session }) => ({
        status: 200,
        page: await sessionsService.list({ user, currentSessionId: session._id, query: req.query }),
      }),
    },
    delete_me_sessions_sessionId: {
      // The authorisation step compares this owner with the caller; anything but the caller's own session becomes a 404.
      load: async (req) => ({ resource: { ownerId: await sessionsService.ownerOf(req.params.sessionId) } }),
      handle: async ({ req, user, ip }) => {
        await sessionsService.revoke({ user, sessionId: req.params.sessionId, requestId: req.id, ip });
        return { status: 204 };
      },
    },
  };
}
