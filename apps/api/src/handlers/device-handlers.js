// The customer's push devices (services/device-service.js). Customer-only; the engine has decided who may call.
export function createDeviceHandlers({ devices }) {
  return {
    post_customers_me_devices: { handle: ({ req, user, session }) => devices.register({ user, session, body: req.body }) },
    put_customers_me_devices_deviceId: {
      handle: ({ req, user, session }) => devices.rotate({ user, session, deviceId: req.params.deviceId, body: req.body }),
    },
    delete_customers_me_devices_deviceId: { handle: ({ req, user }) => devices.remove({ user, deviceId: req.params.deviceId }) },
  };
}
