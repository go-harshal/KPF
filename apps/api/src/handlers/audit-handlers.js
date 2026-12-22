// Audit log reads (services/audit-read-service.js). The engine has decided who may read.
const who = ({ req, user, ip }) => ({
  viewer: { id: String(user._id), role: user.managementRole, fullName: user.fullName },
  ip,
  requestId: req.id,
});

export function createAuditHandlers({ auditRead }) {
  return {
    get_admin_audit_events: {
      handle: async (ctx) => ({ status: 200, page: await auditRead.list({ query: ctx.req.query, ...who(ctx) }) }),
    },
    get_admin_audit_events_id: { handle: async (ctx) => auditRead.get({ id: ctx.req.params.id, ...who(ctx) }) },
  };
}
