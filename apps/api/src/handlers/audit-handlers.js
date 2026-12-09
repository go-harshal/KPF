// Audit log reads (services/audit-read-service.js). The engine has decided who may read.
export function createAuditHandlers({ auditRead }) {
  return {
    get_admin_audit_events: { handle: async ({ req }) => ({ status: 200, page: await auditRead.list({ query: req.query }) }) },
    get_admin_audit_events_id: { handle: async ({ req }) => auditRead.get({ id: req.params.id }) },
  };
}
