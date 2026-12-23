// Support tickets (services/ticket-service.js). The engine has decided who may call. Customer operations that name a ticket are `owned`
// (a missing or internal ticket is 404, somebody else's is refused by the engine as the same 404). Staff operations that name a ticket
// load its creator and level so the engine can apply "Marketing sees its own" and the L1/L2/L3 write gate.
import { ApiError } from '@kpf/shared';

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const actorOf = (user) => ({ id: user._id, role: user.managementRole, fullName: user.fullName });

export function createTicketHandlers({ ticketService }) {
  const ownedByCustomer = async (req, principal) => {
    if (principal.kind !== 'customer') return {};
    const resource = await ticketService.ownerOf(req.params.id);
    if (!resource) throw notFound();
    return { resource };
  };
  const forStaff = async (req, principal) => {
    if (principal.kind !== 'management') return {};
    const resource = await ticketService.loadForStaff(req.params.id);
    if (!resource) throw notFound();
    return { resource };
  };
  const staff = ({ req, user, ip }) => ({ id: req.params.id, body: req.body, actor: actorOf(user), ip, requestId: req.id });
  return {
    post_tickets: {
      handle: ({ req, user, ip }) =>
        ticketService.createByCustomer({ user, body: req.body, idempotencyKey: req.get('Idempotency-Key'), ip, requestId: req.id }),
    },
    get_tickets: { handle: async ({ req, user }) => ({ status: 200, page: await ticketService.listMine({ user, query: req.query }) }) },
    get_tickets_id: { load: ownedByCustomer, handle: ({ req, user }) => ticketService.getMine({ user, id: req.params.id }) },
    post_tickets_id_messages: {
      load: ownedByCustomer,
      handle: ({ req, user, ip }) => ticketService.addMessage({ user, id: req.params.id, body: req.body, ip, requestId: req.id }),
    },
    post_tickets_id_reopen: {
      load: ownedByCustomer,
      handle: ({ req, user, ip }) => ticketService.reopenMine({ user, id: req.params.id, body: req.body, ip, requestId: req.id }),
    },
    post_admin_tickets: {
      handle: ({ req, user, ip }) =>
        ticketService.createByStaff({
          actor: actorOf(user),
          body: req.body,
          idempotencyKey: req.get('Idempotency-Key'),
          ip,
          requestId: req.id,
        }),
    },
    get_admin_tickets: {
      handle: async ({ req, decision }) => ({
        status: 200,
        page: await ticketService.listAll({ query: req.query, scope: decision.filter ?? null }),
      }),
    },
    get_admin_tickets_id: { load: forStaff, handle: ({ req }) => ticketService.getOne({ id: req.params.id }) },
    post_admin_tickets_id_assign: { load: forStaff, handle: (ctx) => ticketService.assign(staff(ctx)) },
    post_admin_tickets_id_escalate: { load: forStaff, handle: (ctx) => ticketService.escalate(staff(ctx)) },
    post_admin_tickets_id_messages: { load: forStaff, handle: (ctx) => ticketService.reply(staff(ctx)) },
    post_admin_tickets_id_resolve: { load: forStaff, handle: (ctx) => ticketService.resolve(staff(ctx)) },
    put_admin_tickets_id_stage: { load: forStaff, handle: (ctx) => ticketService.setStage(staff(ctx)) },
    post_admin_tickets_id_reopen: { load: forStaff, handle: (ctx) => ticketService.reopen(staff(ctx)) },
  };
}
