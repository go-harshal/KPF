// The customer's own saved addresses (services/address-service.js). The customer is always the signed-in one (`user`), never an id
// from the request. For the two operations that name an address, the owner is loaded so the engine can refuse an address that
// belongs to somebody else; a missing address and somebody else's get the same 404.
import { ApiError } from '@kpf/shared';

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');

export function createAddressHandlers({ addressBook }) {
  const owned = {
    load: async (req, principal) => {
      if (principal.kind !== 'customer') return {};
      const resource = await addressBook.ownerOf(req.params.id);
      if (!resource) throw notFound();
      return { resource };
    },
  };
  return {
    get_customers_me_addresses: {
      handle: async ({ user }) => addressBook.list({ user }),
    },
    post_customers_me_addresses: {
      handle: async ({ req, user, ip }) => addressBook.create({ user, body: req.body, ip, requestId: req.id }),
    },
    patch_customers_me_addresses_id: {
      ...owned,
      handle: async ({ req, user, ip }) => addressBook.update({ user, id: req.params.id, body: req.body, ip, requestId: req.id }),
    },
    delete_customers_me_addresses_id: {
      ...owned,
      handle: async ({ req, user, ip }) => addressBook.deactivate({ user, id: req.params.id, ip, requestId: req.id }),
    },
  };
}
