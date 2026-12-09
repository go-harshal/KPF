// The customer's push devices (services/device-service.js). Customer-only. Both operations that name a device are `owned` for the engine:
//  - replace token: the owner is loaded; a missing device is 404 and somebody else's is refused by the engine as the same 404.
//  - remove: always idempotent (204), so the engine is given the caller as owner and the service deletes only the caller's own row;
//    a device that is absent or somebody else's gives the same 204 and ownership cannot be probed.
import { ApiError } from '@kpf/shared';

export function createDeviceHandlers({ devices }) {
  return {
    post_customers_me_devices: { handle: ({ req, user, session }) => devices.register({ user, session, body: req.body }) },
    put_customers_me_devices_deviceId: {
      load: async (req, principal) => {
        if (principal.kind !== 'customer') return {};
        const resource = await devices.ownerOf(req.params.deviceId);
        if (!resource) throw new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
        return { resource };
      },
      handle: ({ req, user, session }) => devices.rotate({ user, session, deviceId: req.params.deviceId, body: req.body }),
    },
    delete_customers_me_devices_deviceId: {
      load: async (_req, principal) => (principal.kind === 'customer' ? { resource: { ownerId: principal.id } } : {}),
      handle: ({ req, user }) => devices.remove({ user, deviceId: req.params.deviceId }),
    },
  };
}
