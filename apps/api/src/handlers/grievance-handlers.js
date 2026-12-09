// Grievances (services/grievance-service.js). The engine has decided who may call; the customer is always the signed-in one.
const actorOf = (user) => ({ id: user._id, role: user.managementRole, fullName: user.fullName });

export function createGrievanceHandlers({ grievances }) {
  const staff = ({ req, user, ip }) => ({ id: req.params.id, body: req.body, actor: actorOf(user), ip, requestId: req.id });
  return {
    post_customers_me_grievances: {
      handle: ({ req, user, ip }) =>
        grievances.create({ user, body: req.body, idempotencyKey: req.get('Idempotency-Key'), ip, requestId: req.id }),
    },
    get_customers_me_grievances: {
      handle: async ({ req, user }) => ({ status: 200, page: await grievances.listMine({ user, query: req.query }) }),
    },
    get_customers_me_grievances_id: { handle: ({ req, user }) => grievances.getMine({ user, id: req.params.id }) },
    get_admin_grievances: { handle: async ({ req }) => ({ status: 200, page: await grievances.listAll({ query: req.query }) }) },
    get_admin_grievances_id: { handle: ({ req }) => grievances.getOne({ id: req.params.id }) },
    post_admin_grievances_id_acknowledge: { handle: (ctx) => grievances.acknowledge(staff(ctx)) },
    post_admin_grievances_id_escalate: { handle: (ctx) => grievances.escalate(staff(ctx)) },
    post_admin_grievances_id_resolve: {
      handle: (ctx) => grievances.resolve({ ...staff(ctx), idempotencyKey: ctx.req.get('Idempotency-Key') }),
    },
  };
}
