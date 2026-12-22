// The three Super Admin operations on Marketing PIN assignments. All rules are in services/pin-assignment-service.js.
import { etagFor } from '../db/version.js';
import { toAssignmentResult } from '../services/pin-assignment-service.js';

export function createPinAssignmentHandlers({ pinAssignments, clock = () => new Date() }) {
  const actorOf = (user) => ({ id: user._id, role: user.managementRole, fullName: user.fullName });
  const reply = (status, doc, req) => ({
    status,
    data: toAssignmentResult(doc, { requestId: req.id, now: clock() }),
    headers: { ETag: etagFor(doc.version) },
  });
  return {
    get_admin_marketing_pin_assignments: {
      handle: async ({ req }) => ({ status: 200, page: await pinAssignments.list({ query: req.query }) }),
    },
    post_admin_marketing_pin_assignments: {
      handle: async ({ req, user, ip }) =>
        reply(200, await pinAssignments.create({ body: req.body, actor: actorOf(user), ip, requestId: req.id }), req),
    },
    patch_admin_marketing_pin_assignments_id: {
      handle: async ({ req, user, ip }) =>
        reply(
          200,
          await pinAssignments.update({
            id: req.params.id,
            ifMatch: req.get('If-Match'),
            body: req.body,
            actor: actorOf(user),
            ip,
            requestId: req.id,
          }),
          req,
        ),
    },
  };
}
