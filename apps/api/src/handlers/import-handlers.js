// Data imports (services/import-service.js). Super Admin only; the engine has decided before these run. Commit and undo need a recent second check.
const actorOf = (user) => ({ id: user._id, role: user.managementRole, fullName: user.fullName });

export function createImportHandlers({ importService }) {
  return {
    get_admin_imports: { handle: async ({ req }) => ({ status: 200, page: await importService.list({ query: req.query }) }) },
    get_admin_imports_id: { handle: async ({ req }) => ({ status: 200, data: (await importService.get({ id: req.params.id })).data }) },
    post_admin_imports: {
      handle: ({ req, user, ip }) =>
        importService.create({ actor: actorOf(user), body: req.body, idempotencyKey: req.get('Idempotency-Key'), ip, requestId: req.id }),
    },
    post_admin_imports_id_validate: {
      handle: async ({ req, user, ip }) =>
        importService.validate({ id: req.params.id, actor: actorOf(user), body: req.body, ip, requestId: req.id }),
    },
    post_admin_imports_id_commit: {
      handle: async ({ req, user, ip }) =>
        importService.commit({
          id: req.params.id,
          actor: actorOf(user),
          body: req.body,
          idempotencyKey: req.get('Idempotency-Key'),
          ip,
          requestId: req.id,
        }),
    },
    post_admin_imports_id_rollback: {
      handle: async ({ req, user, ip }) =>
        importService.rollback({
          id: req.params.id,
          actor: actorOf(user),
          body: req.body,
          idempotencyKey: req.get('Idempotency-Key'),
          ip,
          requestId: req.id,
        }),
    },
  };
}
