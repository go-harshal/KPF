// The review queue and the three decisions (services/onboarding-service.js), and the customer's own profile
// (services/customer-self-service.js). Authorisation is decided by the router before these run; the Marketing record scope
// arrives as `decision.filter` and is applied by the service, never trusted from the request.
import { ObjectId } from 'mongodb';
import { ApiError } from '@kpf/shared';
import { etagFor, parseIfMatch } from '../db/version.js';

const actorOf = (user) => ({ id: user._id, role: user.managementRole, fullName: user.fullName });
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
// Only these two roles can decide, so only for them is the record read to answer 404 for an id that does not exist. For anyone
// else nothing is read and the engine refuses, so nobody learns from a 404 that a registration exists.
const DECIDERS = Object.freeze(['SUPER_ADMIN', 'GENERAL_MANAGER']);

export function createOnboardingHandlers({ onboarding, hiddenFrom = async () => [] }) {
  const decide = (operationId) => ({
    // The engine needs the record (who requested it) to refuse a self-approval; without it every decision is refused.
    load: async (req, principal) => {
      if (principal.kind !== 'management' || !DECIDERS.includes(principal.role)) return {};
      const resource = await onboarding.approvalRecordOf(req.params.id);
      if (!resource) throw notFound();
      return { resource };
    },
    handle: async ({ req, user, ip }) =>
      onboarding.review({
        operationId,
        id: req.params.id,
        body: req.body,
        actor: actorOf(user),
        idempotencyKey: req.get('Idempotency-Key'),
        ip,
        requestId: req.id,
      }),
  });
  return {
    get_admin_onboarding: {
      handle: async ({ req, decision, principal }) => {
        const hidden = await hiddenFrom(principal);
        const page = await onboarding.list({ query: req.query, scope: decision.filter ?? null, hidden });
        return { status: 200, page };
      },
    },
    get_admin_onboarding_id: {
      // The engine needs the record's owner and PIN code to judge a Marketing caller. Nothing is read for anyone else.
      load: async (req, principal) => {
        if (principal.kind !== 'management' || principal.role !== 'MARKETING') return {};
        // A registration that does not exist is judged as one nobody is in scope for, so a missing record and one that belongs to
        // someone else get the identical refusal from the engine.
        const scopeRecord = (await onboarding.scopeRecordOf(req.params.id)) ?? { onboardedBy: '', pins: [] };
        // The engine wants both: the record (any object) and, for the Marketing scope, the owner and PIN code to compare.
        return { resource: { id: String(req.params.id) }, scopeRecord };
      },
      handle: async ({ req, decision }) => {
        const { status, data } = await onboarding.get({ id: req.params.id, scope: decision.filter ?? null });
        return { status, data };
      },
    },
    post_admin_onboarding_id_approve: decide('post_admin_onboarding_id_approve'),
    post_admin_onboarding_id_reject: decide('post_admin_onboarding_id_reject'),
    post_admin_onboarding_id_override_approve: decide('post_admin_onboarding_id_override_approve'),
  };
}

// Staff view of customers (GET list, GET one, PATCH). The edit needs the engine to see the record only to refuse Marketing, which
// has no write grant at all, so nothing is loaded for it. The version comes from If-Match (required; the contract's 428).
export function createAdminCustomerHandlers({
  onboarding,
  customerSelf,
  customerStatus,
  customerErasure,
  customerCorrection,
  hiddenFrom = async () => [],
}) {
  const status = (method) => ({
    handle: async ({ req, user, ip }) => {
      const r = await customerStatus[method]({ id: req.params.id, body: req.body, actor: actorOf(user), ip, requestId: req.id });
      return { status: r.status, data: r.data, headers: { ETag: etagFor(r.version) } };
    },
  });
  return {
    post_admin_customers_id_suspend: status('suspend'),
    put_admin_customers_id_classification: status('setClassification'),
    post_admin_customers_id_deactivate: status('deactivate'),
    post_admin_customers_id_reactivate: status('reactivate'),
    post_admin_customers_id_delete: {
      handle: async ({ req, user, ip }) =>
        customerErasure.erase({ id: req.params.id, body: req.body, actor: actorOf(user), ip, requestId: req.id }),
    },
    get_admin_customers: {
      handle: async ({ req, decision, principal }) => ({
        status: 200,
        page: await onboarding.listCustomers({
          query: req.query,
          scope: decision.filter ?? null,
          hidden: await hiddenFrom(principal),
        }),
      }),
    },
    get_admin_customers_id: {
      load: async (req, principal) => {
        if (principal.kind !== 'management' || principal.role !== 'MARKETING') return {};
        const scopeRecord = (await onboarding.scopeRecordOf(req.params.id)) ?? { onboardedBy: '', pins: [] };
        return { resource: { id: String(req.params.id) }, scopeRecord };
      },
      handle: async ({ req, decision, user, ip }) => {
        const viewer = { id: user._id, role: user.managementRole, fullName: user.fullName };
        const scope = decision.filter ?? null;
        const { status, data, version } = await onboarding.getCustomer({ id: req.params.id, scope, viewer, ip, requestId: req.id });
        return { status, data, headers: { ETag: etagFor(version) } };
      },
    },
    post_admin_customers_id_account_details: {
      handle: async ({ req, user, ip }) => {
        await customerCorrection.correct({ id: req.params.id, body: req.body, actor: actorOf(user), ip, requestId: req.id });
        const data = await onboarding.customerAfterEdit(new ObjectId(req.params.id));
        return { status: 200, data, headers: { ETag: etagFor(data.version) } };
      },
    },
    patch_admin_customers_id: {
      handle: async ({ req, user, ip }) => {
        const expectedVersion = parseIfMatch(req.get('If-Match'));
        await customerSelf.patchAsStaff({
          id: req.params.id,
          body: req.body,
          actor: actorOf(user),
          expectedVersion,
          ip,
          requestId: req.id,
        });
        const data = await onboarding.customerAfterEdit(new ObjectId(req.params.id));
        return { status: 200, data, headers: { ETag: etagFor(data.version) } };
      },
    },
  };
}

export function createCustomerSelfHandlers({ customerSelf, customerPassword }) {
  return {
    get_customers_me: { handle: async ({ user }) => customerSelf.me({ user }) },
    patch_customers_me: {
      handle: async ({ req, user, ip }) => customerSelf.patch({ user, body: req.body, ip, requestId: req.id }),
    },
    post_customers_me_password: {
      handle: async ({ req, user, session, ip }) => {
        await customerPassword.change({ user, session, body: req.body, ip, requestId: req.id });
        return { status: 204 };
      },
    },
  };
}
