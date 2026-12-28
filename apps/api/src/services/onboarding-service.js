// The onboarding review (PRD 7.3 steps 7 to 9, 6.6; D-0104): the approval queue, one registration in full, and the three
// decisions. Who may call each operation is decided by the authorisation engine before anything here runs; this file applies the
// state rules (packages/shared onboarding-rules.js), the record scope the engine returns for Marketing, and the writes.
//
// One decision is ONE transaction: the profile (version +1, review state, approved types, history), the account status, and the
// audit event commit together or not at all. The customer is told by email after the commit (best effort: the decision stands
// either way). Idempotency-Key is required by the contract for all three decisions and is honoured through the shared store.
//
// A rejected sign-up is corrected by the Super Admin (services/customer-correction-service.js, D-0269) and then approved with the
// override here.
import { ObjectId } from 'mongodb';
import { ApiError, onboardingRules as rules } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { CUSTOMER_ADDRESSES, CUSTOMER_PROFILES } from '../db/customers.js';
import { executeIdempotent, parseIdempotencyKey, requestHash } from '../db/idempotency.js';
import { updateVersioned } from '../db/version.js';
import { parseLimit } from './session-service.js';
import { contains, searchText } from './search-text.js';

const HEX24 = /^[0-9a-f]{24}$/i;
// The queue shows review outcomes. A profile exists only after the customer has submitted, so there is no DRAFT or
// PENDING_EMAIL_VERIFICATION entry here (those accounts have no profile yet).
const STATUS_TO_APPROVAL = Object.freeze({ PENDING_APPROVAL: 'PENDING', ACTIVE: 'APPROVED', REJECTED: 'REJECTED' });
const APPROVAL_TO_STATUS = Object.freeze({ PENDING: 'PENDING_APPROVAL', APPROVED: 'ACTIVE', REJECTED: 'REJECTED' });
// A DRAFT has not been reviewed at all, so its status is where the account is on the way to submission: DRAFT, or
// PENDING_EMAIL_VERIFICATION once the customer has opened the hand-off.
const ACTION_OF = Object.freeze({
  post_admin_onboarding_id_approve: { action: 'APPROVE', audit: 'onboarding.approve', template: 'account_approved' },
  post_admin_onboarding_id_reject: { action: 'REJECT', audit: 'onboarding.reject', template: 'account_rejected' },
  post_admin_onboarding_id_override_approve: {
    action: 'OVERRIDE_APPROVE',
    audit: 'onboarding.override_approve',
    template: 'account_approved',
  },
});

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const invalid = (field, message) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'A value in the request is not valid.', {
    meta: { errors: [{ path: field, message }] },
  });

function objectIdOf(raw) {
  if (typeof raw !== 'string' || !HEX24.test(raw)) return null;
  return new ObjectId(raw);
}

export const encodeCursor = (doc) => Buffer.from(JSON.stringify({ t: doc.createdAt.getTime(), i: String(doc._id) })).toString('base64url');
export function decodeCursor(raw) {
  try {
    const c = JSON.parse(Buffer.from(String(raw), 'base64url').toString('utf8'));
    if (Number.isSafeInteger(c?.t) && typeof c?.i === 'string' && HEX24.test(c.i)) return { t: new Date(c.t), i: new ObjectId(c.i) };
  } catch {
    // falls through to the refusal
  }
  throw new ApiError(400, 'INVALID_CURSOR', 'Invalid cursor', 'The cursor is not valid. Start again from the first page.');
}

const actorOf = (doc) => ({ id: String(doc.actorId ?? doc._id), displayName: doc.actorName ?? doc.fullName });

// A stored address -> AddressResource (contract). Only what the contract names; nothing is passed through by accident.
export function toAddressResource(a) {
  const out = { id: String(a._id), addressLine1: a.addressLine1 };
  const optional = {
    addressLine2: a.addressLine2,
    landmark: a.landmark,
    villageCity: a.villageCityName,
    taluka: a.talukaName,
    district: a.districtName,
    state: a.stateName,
    businessName: a.businessName,
    contactPerson: a.contactName,
    contactMobileMasked: rules.maskMobile(a.contactMobile),
  };
  for (const [k, v] of Object.entries(optional)) if (typeof v === 'string' && v !== '') out[k] = v;
  out.pinCode = a.pinCode;
  out.isDefault = a.isDefault === true;
  out.isActive = a.isActive === true;
  return out;
}

/**
 * profile + user + addresses (+ the Marketing user's name) -> OnboardingResource (contract).
 * `status` is the REVIEW outcome (PENDING_APPROVAL, ACTIVE, REJECTED); `customer.status` is the account's own status, which can
 * later differ (for example SUSPENDED) without changing what the review decided.
 */
export function toOnboardingResource({ profile, user, addresses = [], marketingOwner = null, showPricingClass = false }) {
  const approval = profile.approval;
  const customer = {
    id: String(user._id),
    fullName: profile.fullName,
    email: user.email,
    ...(rules.maskMobile(user.mobile) ? { mobileMasked: rules.maskMobile(user.mobile) } : {}),
    businessName: profile.businessName,
    requestedCustomerTypes: [...profile.requestedCustomerTypes],
    ...(profile.customerTypes.length > 0 ? { approvedCustomerTypes: [...profile.customerTypes] } : {}),
    status: user.accountStatus,
    ...(showPricingClass && profile.pricingClassId ? { pricingClassId: String(profile.pricingClassId) } : {}),
    addresses: addresses.map(toAddressResource),
    createdAt: profile.createdAt.toISOString(),
    ...(approval.approvedAt ? { approvedAt: approval.approvedAt.toISOString() } : {}),
    ...(approval.approvedBy ? { approvedBy: { id: String(approval.approvedBy), displayName: approval.approverNameSnapshot ?? '' } } : {}),
    ...(typeof approval.rejectionReason === 'string' ? { rejectionReason: approval.rejectionReason } : {}),
    version: profile.version,
  };
  return {
    id: String(user._id),
    customer,
    status: approval.status === 'DRAFT' ? user.accountStatus : APPROVAL_TO_STATUS[approval.status],
    ...(marketingOwner
      ? { marketingOwner: { id: String(marketingOwner._id), displayName: marketingOwner.fullName, role: 'MARKETING' } }
      : {}),
    approvalHistory: approval.history.map((h) => ({
      decision: h.decision,
      actor: { ...actorOf(h), role: h.actorRole },
      at: h.at.toISOString(),
      ...(typeof h.reason === 'string' ? { reason: h.reason } : {}),
      ...(typeof h.remarks === 'string' ? { remarks: h.remarks } : {}),
    })),
    createdAt: profile.createdAt.toISOString(),
    updatedAt: profile.updatedAt.toISOString(),
    version: profile.version,
  };
}

export function createOnboardingService({ client, db, clock = () => new Date(), outbox, log = () => {}, isServed }) {
  const users = db.collection('users');
  const profiles = db.collection(CUSTOMER_PROFILES);
  const addresses = db.collection(CUSTOMER_ADDRESSES);

  // Several resources at once: one query each for users, addresses and Marketing owners, never one per row.
  async function resourcesFor(docs, session, showPricingClass = false) {
    if (docs.length === 0) return [];
    const ids = docs.map((p) => p.userId);
    const owners = [...new Set(docs.map((p) => String(p.createdByMarketingUserId ?? '')).filter(Boolean))].map((x) => new ObjectId(x));
    // One after another: this also runs inside the decision's transaction, where operations on one session must not overlap.
    const userRows = await users.find({ _id: { $in: ids } }, { session }).toArray();
    const addressRows = await addresses
      .find({ customerUserId: { $in: ids }, isActive: true }, { session })
      .sort({ isDefault: -1, createdAt: 1, _id: 1 })
      .toArray();
    const ownerRows = owners.length ? await users.find({ _id: { $in: owners } }, { session, projection: { fullName: 1 } }).toArray() : [];
    const userById = new Map(userRows.map((u) => [String(u._id), u]));
    const ownerById = new Map(ownerRows.map((u) => [String(u._id), u]));
    const addressesBy = new Map();
    for (const a of addressRows) {
      const k = String(a.customerUserId);
      if (!addressesBy.has(k)) addressesBy.set(k, []);
      addressesBy.get(k).push(a);
    }
    return docs
      .filter((p) => userById.has(String(p.userId)))
      .map((p) =>
        toOnboardingResource({
          profile: p,
          user: userById.get(String(p.userId)),
          addresses: addressesBy.get(String(p.userId)) ?? [],
          marketingOwner: p.createdByMarketingUserId ? (ownerById.get(String(p.createdByMarketingUserId)) ?? null) : null,
          showPricingClass,
        }),
      );
  }

  // The record scope the engine returned for this caller (`decision.filter`). The engine answers null for "everything", and for a
  // list a Marketing caller gets an ARRAY OF GROUPS, each group an array of filters (groups are alternatives, the filters inside
  // one group all apply): [[{ kind: 'marketingScope', onboardedBy, pins }]]. A single bare filter is accepted too. Anything this
  // service does not understand is a programming error and throws (the request fails; it is never widened).
  // The one rule it understands: "onboarded by me AND in a PIN code assigned to me"; with no assigned PIN code nothing matches.
  function marketingFilterOf(scope) {
    if (scope === null || scope === undefined) return null;
    const groups = Array.isArray(scope) ? scope : [[scope]];
    const filters = groups.flatMap((g) => (Array.isArray(g) ? g : [g]));
    for (const f of filters) {
      if (f?.kind !== 'marketingScope') throw new TypeError(`unexpected scope filter ${String(f?.kind)}`);
    }
    if (filters.length === 0) return null;
    if (filters.length > 1) throw new TypeError('more than one scope filter is not supported');
    return filters[0];
  }
  function scopeQuery(scope) {
    const f = marketingFilterOf(scope);
    if (f === null) return {};
    const owner = objectIdOf(f.onboardedBy);
    const pins = (Array.isArray(f.pins) ? f.pins : []).map(objectIdOf).filter(Boolean);
    if (!owner || pins.length === 0) return { _id: { $in: [] } };
    return { createdByMarketingUserId: owner, primaryPinCodeId: { $in: pins } };
  }

  // One page of profiles in one review state, oldest first, inside the caller's scope.
  // Name or business name; an e-mail address when the text has an @; a mobile number when it is mostly digits (D-0253).
  // A kind of detail that is hidden from the caller is not searched either: a search would otherwise confirm what it holds.
  async function matching(text, hidden) {
    const digits = text.replace(/[\s-]/g, '');
    const byMobile = !hidden.includes('MOBILE') && /^\+?[0-9]{4,}$/.test(digits);
    const userWhere = byMobile
      ? [{ mobile: contains(digits) }, { alternateMobile: contains(digits) }]
      : !hidden.includes('EMAIL') && text.includes('@')
        ? [{ email: contains(text) }]
        : null;
    if (!userWhere) return { $or: [{ fullName: contains(text) }, { businessName: contains(text) }] };
    const found = await users
      .find({ principalType: 'CUSTOMER', $or: userWhere }, { projection: { _id: 1 } })
      .limit(500)
      .toArray();
    return { userId: { $in: found.map((u) => u._id) } };
  }

  async function pageOf({ approval, query, scope, hidden = [] }) {
    const limit = parseLimit(query.limit);
    // a closed account (D-0355) is kept for its records only; it is on no customer list
    const filter = { 'approval.status': approval, closedAt: null, ...scopeQuery(scope) };
    if (query.pinCodeId !== undefined) {
      const pin = objectIdOf(query.pinCodeId);
      if (!pin) throw invalid('pinCodeId', 'ID_NOT_VALID');
      if (filter.primaryPinCodeId) {
        // A Marketing caller can narrow to one of their own PIN codes, never widen.
        filter.primaryPinCodeId = { $in: filter.primaryPinCodeId.$in.filter((p) => String(p) === String(pin)) };
      } else filter.primaryPinCodeId = pin;
    }
    const and = [];
    if (query.cursor !== undefined) {
      const c = decodeCursor(query.cursor);
      and.push({ $or: [{ createdAt: { $gt: c.t } }, { createdAt: c.t, _id: { $gt: c.i } }] });
    }
    const text = searchText(query.q);
    if (text !== null) and.push(await matching(text, hidden));
    if (and.length > 0) filter.$and = and;
    const rows = await profiles
      .find(filter)
      .sort({ createdAt: 1, _id: 1 })
      .limit(limit + 1)
      .toArray();
    const more = rows.length > limit;
    const page = more ? rows.slice(0, limit) : rows;
    return { items: await resourcesFor(page, undefined, scope === null), nextCursor: more ? encodeCursor(page[page.length - 1]) : null };
  }

  return Object.freeze({
    // GET /admin/onboarding?status=&pinCodeId=&limit=&cursor=   Oldest first, so the longest-waiting registration is on top.
    async list({ query = {}, scope = null, hidden }) {
      const status = query.status === undefined ? 'PENDING_APPROVAL' : query.status;
      if (typeof status !== 'string' || !Object.hasOwn(STATUS_TO_APPROVAL, status)) {
        throw invalid('status', 'STATUS_NOT_VALID');
      }
      return pageOf({ approval: STATUS_TO_APPROVAL[status], query, scope, hidden });
    },

    // GET /admin/onboarding/drafts?limit=&cursor=   Marketing-assisted drafts the customer has not submitted. Never mixed into
    // the review queue above (its status filter has no DRAFT value), so a General Manager cannot approve one by mistake.
    async listDrafts({ query = {}, scope = null }) {
      return pageOf({ approval: 'DRAFT', query, scope });
    },

    // GET /admin/customers?limit=&cursor=   Every customer who has registered (any review state), never a draft. Same record scope as
    // the queue: a Marketing caller sees only customers they onboarded in their assigned PIN codes. Returns CustomerResource items.
    async listCustomers({ query = {}, scope = null, hidden }) {
      const page = await pageOf({ approval: { $ne: 'DRAFT' }, query, scope, hidden });
      return { items: page.items.map((r) => ({ ...r.customer, version: r.version })), nextCursor: page.nextCursor };
    },

    // GET /admin/customers/{id}. A draft, a missing record and a record outside the caller's scope are all the same 404.
    // Opening a customer's record is itself recorded (PRD 19.2, sensitive data access; D-0255). The list is not.
    async getCustomer({ id, scope = null, viewer, ip, requestId }) {
      const userId = objectIdOf(id);
      if (!userId) throw notFound();
      const profile = await profiles.findOne({ userId, 'approval.status': { $ne: 'DRAFT' }, closedAt: null, ...scopeQuery(scope) });
      if (!profile) throw notFound();
      const [resource] = await resourcesFor([profile], undefined, scope === null);
      if (!resource) throw notFound();
      await appendAuditEvent(
        db,
        {
          actorUserId: String(viewer.id),
          actorRole: viewer.role,
          actorName: viewer.fullName,
          action: 'CUSTOMER_VIEWED',
          module: 'customers',
          targetType: 'customer',
          targetId: String(userId),
          ip: ip ?? null,
          requestId,
        },
        { clock },
      );
      return { status: 200, data: { ...resource.customer, version: resource.version }, version: profile.version };
    },

    // The staff edit's result: the customer as the staff list shows it.
    async customerAfterEdit(userId) {
      const profile = await profiles.findOne({ userId });
      const [resource] = profile ? await resourcesFor([profile], undefined, true) : [];
      if (!resource) throw notFound();
      return { ...resource.customer, version: resource.version };
    },

    // GET /admin/onboarding/{id}. A Marketing caller outside their scope gets the same 404 as a record that does not exist.
    async get({ id, scope = null }) {
      const userId = objectIdOf(id);
      if (!userId) throw notFound();
      const profile = await profiles.findOne({ userId, closedAt: null, ...scopeQuery(scope) });
      if (!profile) throw notFound();
      const [resource] = await resourcesFor([profile], undefined, scope === null);
      if (!resource) throw notFound();
      return { status: 200, data: resource, version: profile.version };
    },

    // Used by the router's load step for the engine's record-scope check (Marketing). Returns nothing when there is no such record.
    async scopeRecordOf(id) {
      const userId = objectIdOf(id);
      if (!userId) return null;
      const p = await profiles.findOne({ userId }, { projection: { createdByMarketingUserId: 1, primaryPinCodeId: 1 } });
      if (!p) return null;
      return {
        onboardedBy: p.createdByMarketingUserId ? String(p.createdByMarketingUserId) : '',
        pins: p.primaryPinCodeId ? [String(p.primaryPinCodeId)] : [],
      };
    },

    // Used by the router's load step for the decisions: the engine must see who made the request so nobody decides their own
    // (PRD 6.6). The request was made by the customer, or by the Marketing user who prepared it. null when there is no such record.
    async approvalRecordOf(id) {
      const userId = objectIdOf(id);
      if (!userId) return null;
      const p = await profiles.findOne({ userId }, { projection: { createdByMarketingUserId: 1, createdByUserId: 1 } });
      if (!p) return null;
      // Whoever prepared the draft counts as its creator, even a General Manager or Super Admin, so they cannot approve it.
      const maker = p.createdByUserId ?? p.createdByMarketingUserId;
      return { id: String(userId), requestedBy: String(userId), createdBy: maker ? String(maker) : String(userId) };
    },

    // POST /admin/onboarding/{id}/approve | reject | override-approve
    async review({ operationId, id, body, actor, idempotencyKey, ip, requestId }) {
      const spec = ACTION_OF[operationId];
      if (!spec) throw new TypeError(`not a review operation: ${String(operationId)}`);
      const userId = objectIdOf(id);
      if (!userId) throw notFound();
      const idem = parseIdempotencyKey(idempotencyKey);
      const fingerprint = requestHash({ operationId, id, body });
      const result = await executeIdempotent(
        { client, db },
        { scope: `${operationId}:${actor.id}:${id}`, key: idem, requestHash: fingerprint },
        async (session) => {
          const profile = await profiles.findOne({ userId }, { session });
          const user = profile ? await users.findOne({ _id: userId, principalType: 'CUSTOMER' }, { session }) : null;
          if (!profile || !user) throw notFound();
          if (body.expectedVersion !== profile.version) {
            throw new ApiError(
              412,
              'VERSION_MISMATCH',
              'Version mismatch',
              'The registration changed since you loaded it. Reload and try again.',
            );
          }
          const plan = rules.planReview({
            action: spec.action,
            status: user.accountStatus,
            requestedTypes: profile.requestedCustomerTypes,
            approvedTypes: body.approvedCustomerTypes,
            reason: body.reason,
            remarks: body.remarks,
          });
          if (!plan.ok) throw new ApiError(plan.status, plan.code, plan.status === 409 ? 'Conflict' : 'Validation failed', plan.detail);

          // The area may have been switched off since the sign-up: approving would open an account nobody can order from
          // (PRD 8.2, 8.3; SEC-064, D-0304). One served address is enough.
          if (plan.to === 'ACTIVE' && isServed) {
            const rows = await addresses.find({ customerUserId: userId, isActive: true }, { session }).toArray();
            let served = false;
            for (const a of rows) if (!served) served = await isServed(a);
            if (!served)
              throw new ApiError(
                409,
                'AREA_NOT_SERVED',
                'Conflict',
                'No address of this customer is in an area that is served now. Switch the area back on, or reject the registration.',
              );
          }

          let classId = null;
          if (body.pricingClassId !== undefined) {
            if (spec.action !== 'APPROVE' || !['SUPER_ADMIN', 'GENERAL_MANAGER'].includes(actor.role))
              throw new ApiError(
                422,
                'VALIDATION_ERROR',
                'Validation failed',
                'A pricing class can only be set by Super Admin or General Manager when approving.',
              );
            classId = objectIdOf(body.pricingClassId);
            const cls = classId
              ? await db.collection('pricingClasses').findOne({ _id: classId }, { session, projection: { status: 1 } })
              : null;
            if (!cls || cls.status !== 'ACTIVE')
              throw new ApiError(
                422,
                'PRICING_CLASS_NOT_FOUND_OR_INACTIVE',
                'Validation failed',
                'The pricing class does not exist or is not active.',
              );
          }
          const at = clock();
          const approved = plan.to === 'ACTIVE';
          const entry = {
            decision: plan.decision,
            actorId: new ObjectId(String(actor.id)),
            actorName: actor.fullName,
            actorRole: actor.role,
            at,
            reason: plan.reason,
            remarks: plan.remarks,
          };
          const set = approved
            ? {
                customerTypes: plan.approvedTypes,
                pricingClassId: classId,
                'approval.status': 'APPROVED',
                'approval.approvedBy': entry.actorId,
                'approval.approvedAt': at,
                'approval.approverNameSnapshot': actor.fullName,
                'approval.rejectionReason': null,
              }
            : { 'approval.status': 'REJECTED', 'approval.rejectionReason': plan.reason };
          const updatedProfile = await updateVersioned(
            profiles,
            { userId },
            profile.version,
            { $set: set, $push: { 'approval.history': entry } },
            { session, now: clock },
          );
          const moved = await users.updateOne(
            { _id: userId, accountStatus: plan.from },
            { $set: { accountStatus: plan.to, updatedAt: at } },
            { session },
          );
          if (moved.matchedCount !== 1)
            throw new ApiError(409, 'ONBOARDING_STATE_INVALID', 'Conflict', 'The account changed state during this decision.');
          await appendAuditEvent(
            db,
            {
              actorUserId: String(actor.id),
              actorRole: actor.role,
              actorName: actor.fullName,
              action: spec.audit,
              module: 'onboarding',
              targetType: 'customer',
              targetId: id,
              before: {
                accountStatus: plan.from,
                approvalStatus: profile.approval.status,
                customerTypes: profile.customerTypes,
                pricingClassId: profile.pricingClassId ? String(profile.pricingClassId) : null,
                version: profile.version,
              },
              after: {
                accountStatus: plan.to,
                approvalStatus: updatedProfile.approval.status,
                customerTypes: updatedProfile.customerTypes,
                pricingClassId: updatedProfile.pricingClassId ? String(updatedProfile.pricingClassId) : null,
                version: updatedProfile.version,
                ...(plan.remarks ? { remarks: plan.remarks } : {}),
              },
              ip: ip ?? null,
              requestId,
              reason: plan.reason,
            },
            { session, clock },
          );
          const [resource] = await resourcesFor([updatedProfile], session, true);
          return { status: 200, body: resource };
        },
        { clock },
      );
      if (!result.replayed) {
        const target = await users.findOne({ _id: userId }, { projection: { email: 1, language: 1 } });
        if (target) await notify(spec.template, target);
      }
      return { status: result.status, data: result.body, version: result.body.version };
    },
  });

  // After the commit, best effort. The email says that the decision was made, never the reason: the customer reads that in the app.
  async function notify(template, target) {
    try {
      await outbox?.enqueue({ to: target.email, template, locale: target.language === 'hi' ? 'hi' : 'en' });
    } catch {
      log('error', { message: 'could not queue the onboarding decision email' });
    }
  }
}
