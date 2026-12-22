// The five public pickers and the three admin operations on the location master. All rules are in services/geography-service.js;
// the authorisation step has already decided who may call (Super Admin writes; Super Admin, General Manager and Assistant Manager read).
import { etagFor } from '../db/version.js';
import { toGeoResource } from '../services/geography-service.js';

export function createGeographyHandlers({ geography }) {
  // Public: anyone may ask, so the only limit is per address (policy GEO_LOOKUP_POLICY). The answer never depends on who asks.
  const lookup = (level, parentParam) => ({
    rateLimit: (_req, { ip }) => ({ ip }),
    handle: async ({ req }) => ({ status: 200, page: await geography.listPublic({ level, parentParam, query: req.query }) }),
  });
  const actorOf = (user) => ({ id: user._id, role: user.managementRole, fullName: user.fullName });
  const one = (doc) => ({ status: 200, data: toGeoResource(doc, { detail: true }), headers: { ETag: etagFor(doc.version) } });
  return {
    get_geo_states: lookup('STATE', null),
    get_geo_districts: lookup('DISTRICT', 'stateId'),
    get_geo_talukas: lookup('TALUKA', 'districtId'),
    get_geo_villages: lookup('VILLAGE_CITY', 'talukaId'),
    get_geo_pincodes: lookup('PIN_CODE', 'villageCityId'),
    get_admin_geo_nodes: {
      handle: async ({ req }) => ({ status: 200, page: await geography.listAdmin(req.query) }),
    },
    post_admin_geo_nodes: {
      handle: async ({ req, user, ip }) => one(await geography.create({ body: req.body, actor: actorOf(user), ip, requestId: req.id })),
    },
    post_admin_geo_nodes_id_remove: {
      handle: async ({ req, user, ip }) => {
        await geography.remove({ id: req.params.id, body: req.body, actor: actorOf(user), ip, requestId: req.id });
        return { status: 204 };
      },
    },
    get_admin_geo_nodes_id_deactivation_preview: {
      handle: async ({ req }) => ({ status: 200, data: await geography.deactivationPreview({ id: req.params.id }) }),
    },
    get_admin_geo_nodes_id_reactivation_preview: {
      handle: async ({ req }) => ({ status: 200, data: await geography.reactivationPreview({ id: req.params.id }) }),
    },
    post_admin_geo_nodes_id_reactivate_customers: {
      handle: async ({ req, user, ip }) => ({
        status: 200,
        data: await geography.reactivateCustomers({ id: req.params.id, body: req.body, actor: actorOf(user), ip, requestId: req.id }),
      }),
    },
    patch_admin_geo_nodes_id: {
      // Switching a place on AND reactivating customers in the same save needs the same recent authenticator check as reactivating them alone.
      sensitive: (req) => Array.isArray(req.body?.alsoReactivateCustomerIds) && req.body.alsoReactivateCustomerIds.length > 0,
      handle: async ({ req, user, ip }) =>
        one(
          await geography.update({
            id: req.params.id,
            ifMatch: req.get('If-Match'),
            body: req.body,
            actor: actorOf(user),
            ip,
            requestId: req.id,
          }),
        ),
    },
  };
}
