// Authorisation engine: pure functions, no I/O, deny by default.
//
//   const authz = createAuthorizer({ stepUpMaxAgeSeconds, criticalStepUpMaxAgeSeconds });
//   const d = authz.authorize(principal, 'post_admin_orders_id_approve', { resource: order });
//   if (!d.allow) -> respond with d.status / d.code ; else apply d.filter to list queries.
//
// The engine decides *whether* the caller may attempt the operation and *which records* they may touch. It does not
// validate request bodies, load records or write audit events: the caller supplies already-loaded facts in `ctx`.
//
// ctx fields (all optional, supplied by the handler from trusted, server-loaded data):
//   resource     the record the path identifies: { ownerId, createdBy, requestedBy, status, level, role, createdByRole,
//                onboardedBy, pins[], draftId }
//   scopeRecord  record the Marketing scope is judged against when it is not `resource` (e.g. the customer in a coupon
//                assignment, or the draft address in a create): { onboardedBy, pins[] }
//   target       facts about the subject of a change: { role } (new or existing role of a management user)
//   purpose      FileUploadIntentRequest.purpose
//   sensitive    true when the handler knows this particular call is a sensitive change (e.g. permission assignment)
import { ROLES, LEVELS, SCOPES, LEVEL_IMPLIES, DENY } from './constants.js';
import { POLICY, NON_GRANTABLE, UPLOAD_PURPOSE_FUNCTIONS } from './policy.js';
import { OPERATIONS, getOperation } from './operations.js';

// The purpose comes from the request. Only a purpose listed in the policy counts: a name every object has, such as "constructor" or
// "__proto__", is not one.
const uploadFunctions = (purpose) =>
  typeof purpose === 'string' && Object.hasOwn(UPLOAD_PURPOSE_FUNCTIONS, purpose) ? UPLOAD_PURPOSE_FUNCTIONS[purpose] : null;

// Which operation gates a customer account status may use. Names match the OpenAPI AccountStatus enum.
//   profile  read own profile / status tag      session  own sessions and logout
//   rights   own grievances and privacy requests (owner answer Q-07, 2026-12-08: grievance handling stays available)
//   active   everything else
// PRD 7.4: only approved Active users may order; Pending users see only the Not Activated profile view; Rejected users
// must see the rejection reason; Deactivated users are blocked from login and all protected operations (7.6).
// Q-07 reading (to be confirmed, D-0060): Pending, Rejected and Suspended customers keep the `rights` gate so legally
// required grievance / privacy routes are not removed. Deactivated, Draft and Pending-email accounts have no access.
export const CUSTOMER_STATUS_ACCESS = Object.freeze({
  DRAFT: Object.freeze([]),
  PENDING_EMAIL_VERIFICATION: Object.freeze([]),
  PENDING_APPROVAL: Object.freeze(['profile', 'session', 'rights']),
  ACTIVE: Object.freeze(['profile', 'session', 'rights', 'active']),
  REJECTED: Object.freeze(['profile', 'session', 'rights']),
  SUSPENDED: Object.freeze(['session', 'rights']),
  DEACTIVATED: Object.freeze([]),
});

const ADMIN_OFFER_ROLES = Object.freeze(['SUPER_ADMIN', 'GENERAL_MANAGER']);
const MFA_MANDATORY_ROLES = Object.freeze(['SUPER_ADMIN', 'GENERAL_MANAGER']); // PRD 7.2
const SCOPE_RANK = { ALL: 3, MARKETING_SCOPE: 1, OWN_CREATED: 1 };
const HTTP = {
  [DENY.UNAUTHENTICATED]: 401,
  [DENY.OBJECT_NOT_OWNED]: 404,
};

const isStr = (v) => typeof v === 'string' && v.length > 0;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function deny(code, reason, extra = {}) {
  return Object.freeze({ allow: false, status: HTTP[code] ?? 403, code, reason, ...extra });
}
function allow(extra = {}) {
  return Object.freeze({ allow: true, status: 200, code: 'ALLOW', ...extra });
}

// ---- conditions ---------------------------------------------------------------------------------------------------
// check(principal, ctx) -> true | false ; filter(principal) -> field filter used when a list query is authorised.
function parseCondition(spec) {
  const [name, arg] = spec.split(':');
  switch (name) {
    case 'targetBelowActor':
      return {
        name: spec,
        check(p, ctx) {
          const roles = [ctx.resource?.role, ctx.target?.role].filter((r) => r !== undefined);
          if (roles.length === 0) return false;
          return roles.every((r) => ROLES.includes(r) && ROLES.indexOf(r) > ROLES.indexOf(p.role));
        },
      };
    case 'adminOffer': // Q-15: offers created by Super Admin or General Manager (the only roles that can create offers)
      return {
        name: spec,
        check: (p, ctx) => ADMIN_OFFER_ROLES.includes(ctx.resource?.createdByRole),
        filter: () => ({ kind: 'field', field: 'createdByRole', in: [...ADMIN_OFFER_ROLES] }),
      };
    case 'recordStatus':
      return { name: spec, check: (p, ctx) => ctx.resource?.status === arg };
    case 'ticketLevelAtMost': {
      const max = Number(arg);
      return {
        name: spec,
        check: (p, ctx) => Number.isInteger(ctx.resource?.level) && ctx.resource.level >= 1 && ctx.resource.level <= max,
      };
    }
    default:
      throw new Error(`unknown authz condition: ${spec}`);
  }
}
const conditionCache = new Map();
const cond = (spec) => {
  if (!conditionCache.has(spec)) conditionCache.set(spec, parseCondition(spec));
  return conditionCache.get(spec);
};

// ---- level algebra ------------------------------------------------------------------------------------------------
// A grant of level X satisfies a request for level L when X === L or X implies L (override->decide, write->create).
const satisfies = (granted, wanted) => granted === wanted || (LEVEL_IMPLIES[granted] || []).includes(wanted);

// ---- scope checks -------------------------------------------------------------------------------------------------
function marketingScopeOk(p, rec) {
  if (!isObj(rec) || !isStr(rec.onboardedBy) || !Array.isArray(rec.pins)) return false;
  const assigned = Array.isArray(p.assignedPins) ? p.assignedPins : [];
  return rec.onboardedBy === p.id && rec.pins.some((pin) => assigned.includes(pin));
}
function recordInScope(p, scope, rec) {
  if (scope === 'ALL') return true;
  if (scope === 'OWN_CREATED') return isObj(rec) && isStr(rec.createdBy) && rec.createdBy === p.id;
  if (scope === 'MARKETING_SCOPE') return marketingScopeOk(p, rec);
  return false;
}
function scopeFilter(p, scope) {
  if (scope === 'ALL') return null;
  if (scope === 'OWN_CREATED') return { kind: 'createdBy', userId: p.id };
  if (scope === 'MARKETING_SCOPE') {
    // Intersection, never union: onboarded by this user AND address PIN among the user's assigned PINs.
    return { kind: 'marketingScope', onboardedBy: p.id, pins: [...(Array.isArray(p.assignedPins) ? p.assignedPins : [])] };
  }
  return undefined;
}

// ---- principal validation ----------------------------------------------------------------------------------------
function normaliseManagement(p) {
  if (!isStr(p.id) || !ROLES.includes(p.role)) return null;
  const grants = [];
  const ignored = [];
  for (const gr of Array.isArray(p.grants) ? p.grants : []) {
    const why = grantProblem(gr, p.role);
    if (why) ignored.push({ grant: gr, why });
    else grants.push({ levels: [gr.level], scope: gr.scope, basis: 'USER_GRANT', src: 'per-user grant', fn: gr.fn });
  }
  const denies = (Array.isArray(p.denies) ? p.denies : []).filter((d) => isObj(d) && isStr(d.fn) && LEVELS.includes(d.level));
  return { ...p, grantsEffective: grants, ignoredGrants: ignored, deniesEffective: denies };
}

function grantProblem(gr, targetRole) {
  if (!isObj(gr)) return 'not an object';
  if (!Object.hasOwn(POLICY, gr.fn)) return 'unknown function';
  if (!LEVELS.includes(gr.level)) return 'unknown level';
  if (!SCOPES.includes(gr.scope)) return 'scope must be given explicitly: ALL, OWN_CREATED or MARKETING_SCOPE';
  for (const rule of NON_GRANTABLE) {
    if ((rule.fn === '*' || rule.fn === gr.fn) && rule.levels.includes(gr.level) && !rule.onlyRoles.includes(targetRole)) {
      return `non-grantable (${rule.src})`;
    }
  }
  return null;
}

// ---- engine -------------------------------------------------------------------------------------------------------
export function createAuthorizer({
  stepUpMaxAgeSeconds,
  criticalStepUpMaxAgeSeconds,
  clock = Date.now,
  policy = POLICY,
  operations = OPERATIONS,
} = {}) {
  if (!Number.isInteger(stepUpMaxAgeSeconds) || stepUpMaxAgeSeconds <= 0) {
    // No default on purpose: the PRD and Blueprint require re-authentication but do not give a window (D-0055).
    throw new Error('createAuthorizer: stepUpMaxAgeSeconds must be a positive integer supplied by configuration');
  }
  // Critical actions (refunds, price publication, deletions, exports, settings, keys, permission changes: D-0066) use a shorter window.
  if (
    !Number.isInteger(criticalStepUpMaxAgeSeconds) ||
    criticalStepUpMaxAgeSeconds <= 0 ||
    criticalStepUpMaxAgeSeconds > stepUpMaxAgeSeconds
  ) {
    throw new Error('createAuthorizer: criticalStepUpMaxAgeSeconds must be a positive integer not above stepUpMaxAgeSeconds');
  }
  const opOf = (id) => (operations === OPERATIONS ? getOperation(id) : Object.hasOwn(operations, id) ? operations[id] : undefined);

  function candidateGrants(p, fn, level) {
    const fromRole = (policy[fn]?.[p.role] || []).map((g) => ({ ...g, fn }));
    const fromUser = p.grantsEffective.filter((g) => g.fn === fn);
    return [...fromRole, ...fromUser].filter((g) => g.levels.some((l) => satisfies(l, level)));
  }

  function explicitlyDenied(p, fn, level) {
    return p.deniesEffective.some((d) => (d.fn === fn || d.fn === '*') && satisfies(d.level, level));
  }

  // Evaluate one (function, level) for a management principal.
  function evaluate(p, fn, level, op, ctx) {
    if (explicitlyDenied(p, fn, level)) return deny(DENY.EXPLICIT_DENY, `Access to ${fn}.${level} has been withdrawn for this user.`);
    const grants = candidateGrants(p, fn, level);
    if (grants.length === 0) return deny(DENY.NO_GRANT, `Role ${p.role} has no ${level} access to ${fn}.`);

    const itemOp = typeof op.p === 'string' && op.p.includes('{');
    const isApproval = op.approval === true;
    const hasResource = isObj(ctx.resource);
    let lastDeny = null;
    const collectionFilters = [];
    let unrestricted = false;
    let matched = null;

    for (const gr of grants) {
      const conds = (gr.when || []).map(cond);
      const needsRecord = conds.length > 0 || gr.scope !== 'ALL' || isApproval;

      // Collection query (no record yet): a list/search/aggregate. Authorise as a filter the repository must apply.
      if (itemOp === false && level !== 'create' && !hasResource && !isApproval && !ctx.scopeRecord) {
        if (conds.some((c) => !c.filter)) {
          lastDeny = deny(DENY.RESOURCE_REQUIRED, 'A record is needed to evaluate this condition.');
          continue;
        }
        if (['read', 'export'].includes(level) || gr.scope === 'ALL') {
          const base = scopeFilter(p, gr.scope);
          const extra = conds.map((c) => c.filter(p));
          if (base === null && extra.length === 0) unrestricted = true;
          else collectionFilters.push([base, ...extra].filter(Boolean));
          matched ||= gr;
          continue;
        }
        lastDeny = deny(DENY.RESOURCE_REQUIRED, 'A record is needed to evaluate this scope.');
        continue;
      }

      // Record context.
      if (needsRecord && level !== 'create' && !hasResource) {
        lastDeny = deny(DENY.RESOURCE_REQUIRED, 'The record must be loaded before this action can be authorised.');
        continue;
      }
      if (level !== 'create' || gr.scope === 'MARKETING_SCOPE') {
        const subject = ctx.scopeRecord ?? ctx.resource;
        if (gr.scope !== 'ALL' && !recordInScope(p, gr.scope, subject)) {
          lastDeny = deny(DENY.SCOPE_DENIED, `The record is outside the ${gr.scope} scope of this user.`);
          continue;
        }
      }
      const failed = conds.find((c) => !c.check(p, ctx));
      if (failed) {
        lastDeny = deny(DENY.CONDITION_FAILED, `Condition not met: ${failed.name}.`);
        continue;
      }
      if (isApproval && hasResource) {
        const r = ctx.resource;
        if (r.createdBy === p.id || r.requestedBy === p.id) {
          // PRD 6.6: no user may approve their own request or action. Applies to every grant, including user grants.
          return deny(DENY.SELF_APPROVAL, 'You cannot approve or decide your own request.');
        }
      }
      return allow({ basis: gr.basis, scope: gr.scope, src: gr.src, filter: null });
    }

    if (collectionFilters.length > 0 || unrestricted) {
      return allow({ basis: matched.basis, scope: matched.scope, src: matched.src, filter: unrestricted ? null : collectionFilters });
    }
    return lastDeny ?? deny(DENY.NO_GRANT, `Role ${p.role} has no ${level} access to ${fn}.`);
  }

  function managementChecks(p, op, ctx) {
    if (p.status !== 'active') return deny(DENY.ACCOUNT_INACTIVE, 'The management account is not active.');
    const mfaRequired = MFA_MANDATORY_ROLES.includes(p.role) || p.mfaRequired === true;
    if (mfaRequired && p.mfaVerified !== true && op.preMfa !== true) {
      return deny(DENY.MFA_REQUIRED, 'Multi-factor authentication must be completed for this session.');
    }
    // Tier: ctx.sensitive (permission changes) and op.stepUp === 'critical' use the critical window; op.stepUp === true the standard one.
    const forManagement = !op.stepUpFor || op.stepUpFor === 'management';
    const tier =
      ctx.sensitive === true || (op.stepUp === 'critical' && forManagement)
        ? 'critical'
        : op.stepUp === true && forManagement
          ? 'standard'
          : null;
    if (tier) {
      const windowSeconds = tier === 'critical' ? criticalStepUpMaxAgeSeconds : stepUpMaxAgeSeconds;
      const age = clock() - p.recentAuthAt;
      if (!Number.isFinite(age) || age < 0 || age > windowSeconds * 1000) {
        return deny(DENY.STEP_UP_REQUIRED, 'Recent re-authentication is required for this action.', {
          stepUpRequired: true,
          stepUpTier: tier,
        });
      }
    }
    return null;
  }

  function customerChecks(p, op, ctx) {
    if (!isStr(p.id) || !Object.hasOwn(CUSTOMER_STATUS_ACCESS, p.status)) {
      return deny(DENY.CUSTOMER_STATUS, 'The customer account status is not recognised.');
    }
    if (!CUSTOMER_STATUS_ACCESS[p.status].includes(op.gate)) {
      return deny(DENY.CUSTOMER_STATUS, `Account status ${p.status} cannot use this operation.`, { accountStatus: p.status });
    }
    if (op.purposes && !op.purposes.includes(ctx.purpose)) {
      return deny(DENY.PURPOSE_UNMAPPED, 'This upload purpose is not available to customers.');
    }
    return null;
  }

  function ownership(p, op, ctx) {
    if (!op.owned) return null;
    if (!isObj(ctx.resource) || !isStr(ctx.resource.ownerId)) {
      return deny(DENY.RESOURCE_REQUIRED, 'The record must be loaded to confirm ownership.');
    }
    if (ctx.resource.ownerId !== p.id) return deny(DENY.OBJECT_NOT_OWNED, 'No such record.');
    return null;
  }

  function authorize(principalIn, operationId, ctxIn = {}) {
    const ctx = isObj(ctxIn) ? ctxIn : {};
    let op = opOf(operationId);
    const tag = { operationId };
    const wrap = (d) => Object.freeze({ ...d, ...tag });
    if (!op) return wrap(deny(DENY.UNKNOWN_OPERATION, 'Operation is not in the authorisation map.'));
    if (op.kind === 'deprecated') return wrap(deny(DENY.DEPRECATED_OPERATION, 'This operation is deprecated and disabled.'));
    if (op.kind === 'public') return wrap(allow({ authn: op.authn }));

    const p = isObj(principalIn) ? principalIn : { kind: 'anonymous' };
    const allowedKinds = op.principals ?? (op.kind === 'management' ? ['management'] : []);
    if (p.kind === 'anonymous' || !allowedKinds.includes(p.kind)) {
      return wrap(
        p.kind === 'anonymous' || !p.kind
          ? deny(DENY.UNAUTHENTICATED, 'Authentication is required.')
          : deny(DENY.WRONG_PRINCIPAL, `A ${p.kind} session cannot call this operation.`),
      );
    }

    if (p.kind === 'handoff') {
      if (!isStr(p.draftId) || p.active === false) return wrap(deny(DENY.HANDOFF_MISMATCH, 'No active hand-off session.'));
      if (isObj(ctx.resource) && ctx.resource.draftId !== undefined && ctx.resource.draftId !== p.draftId) {
        return wrap(deny(DENY.HANDOFF_MISMATCH, 'The hand-off session does not belong to this draft.'));
      }
      return wrap(allow({ scope: 'HANDOFF_DRAFT', filter: { kind: 'handoffDraft', draftId: p.draftId } }));
    }

    if (p.kind === 'customer') {
      const bad = customerChecks(p, op, ctx) || ownership(p, op, ctx);
      if (bad) return wrap(bad);
      return wrap(
        allow({
          scope: 'OWN_ACCOUNT',
          filter: op.filter === 'catalogue' ? { kind: 'catalogue', accountId: p.id } : { kind: 'owner', accountId: p.id },
        }),
      );
    }

    // management principal. A customer operation that lists `management` is read as the management operation it names (D-0067).
    const mp = normaliseManagement(p);
    if (!mp) return wrap(deny(DENY.INVALID_POLICY_INPUT, 'Management principal is malformed.'));
    if (op.kind === 'customer') {
      if (!isObj(op.management)) return wrap(deny(DENY.WRONG_PRINCIPAL, 'A management session cannot call this operation.'));
      op = { ...op, ...op.management, kind: 'management' };
    }
    const bad = managementChecks(mp, op, ctx);
    if (bad) return wrap(bad);

    if (op.kind === 'self') {
      const own = ownership(mp, op, ctx);
      return wrap(own ?? allow({ scope: 'OWN_ACCOUNT' }));
    }

    if (op.readByPurpose && ctx.resource?.purpose === 'TICKET_ATTACHMENT') {
      // Capability only: which ticket holds the file, and whether this user may see it, is for services/ticket-attachments.js.
      if (explicitlyDenied(mp, 'tickets', 'read')) return wrap(deny(DENY.EXPLICIT_DENY, 'Access to tickets.read has been withdrawn.'));
      const gr = candidateGrants(mp, 'tickets', 'read')[0];
      if (!gr) return wrap(deny(DENY.NO_GRANT, `Role ${mp.role} has no read access to tickets.`));
      return wrap(allow({ fn: 'tickets', level: 'read', scope: 'CAPABILITY_ONLY', basis: gr.basis, src: gr.src, filter: null }));
    }

    if (op.readByPurpose && ctx.resource?.purpose === 'STOCK_EVIDENCE') {
      // A photograph behind a stock adjustment: whoever may read stock (D-0313), not whoever may read the catalogue.
      if (explicitlyDenied(mp, 'inventory', 'read')) return wrap(deny(DENY.EXPLICIT_DENY, 'Access to inventory.read has been withdrawn.'));
      const gr = candidateGrants(mp, 'inventory', 'read')[0];
      if (!gr) return wrap(deny(DENY.NO_GRANT, `Role ${mp.role} has no read access to stock.`));
      return wrap(allow({ fn: 'inventory', level: 'read', scope: 'CAPABILITY_ONLY', basis: gr.basis, src: gr.src, filter: null }));
    }

    if (op.readByPurpose && ctx.resource?.purpose === 'CASH_EVIDENCE') {
      // A cash receipt photograph: whoever may read cash entries. The asset service narrows Marketing to its own uploads.
      if (explicitlyDenied(mp, 'cashCollection', 'read'))
        return wrap(deny(DENY.EXPLICIT_DENY, 'Access to cashCollection.read has been withdrawn.'));
      const gr = candidateGrants(mp, 'cashCollection', 'read')[0];
      if (!gr) return wrap(deny(DENY.NO_GRANT, `Role ${mp.role} has no read access to cash entries.`));
      return wrap(allow({ fn: 'cashCollection', level: 'read', scope: 'CAPABILITY_ONLY', basis: gr.basis, src: gr.src, filter: null }));
    }

    if (op.uploadOwner) {
      // Completing an upload: only the management user who started it, and only while its role may still upload that purpose.
      const own = ownership(mp, { owned: true }, ctx);
      if (own) return wrap(own);
      const purpose = ctx.resource.purpose;
      const fns = uploadFunctions(purpose);
      if (!fns) return wrap(deny(DENY.PURPOSE_UNMAPPED, 'This upload purpose is not available to management users.'));
      const fn = fns.find((f) => !explicitlyDenied(mp, f, 'create') && candidateGrants(mp, f, 'create').length > 0);
      if (!fn) return wrap(deny(DENY.NO_GRANT, `Role ${mp.role} may not upload for purpose ${purpose}.`));
      return wrap(allow({ fn, level: 'create', scope: 'OWN_UPLOAD', filter: { kind: 'owner', accountId: mp.id } }));
    }

    if (op.byPurpose) {
      const fns = uploadFunctions(ctx.purpose);
      if (!fns) return wrap(deny(DENY.PURPOSE_UNMAPPED, 'This upload purpose is not available to management users.'));
      // Capability only: the intent has no record yet. Record scope is enforced when the asset is attached to a record
      // (for example a draft or a ticket), by that record's own operation.
      let last = deny(DENY.NO_GRANT, `Role ${mp.role} may not upload for purpose ${ctx.purpose}.`);
      for (const fn of fns) {
        if (explicitlyDenied(mp, fn, 'create')) {
          last = deny(DENY.EXPLICIT_DENY, `Access to ${fn}.create has been withdrawn for this user.`);
          continue;
        }
        const gr = candidateGrants(mp, fn, 'create')[0];
        if (gr) return wrap(allow({ fn, level: 'create', scope: 'CAPABILITY_ONLY', basis: gr.basis, src: gr.src, filter: null }));
      }
      return wrap(last);
    }

    const decision = evaluate(mp, op.fn, op.level, op, ctx);
    if (decision.allow && op.preview) {
      // Management preview of a customer view: what a customer could see, never a customer's own data, drafts or benefits (D-0067).
      const filter =
        op.preview === 'catalogue' ? { kind: 'catalogue', mode: 'CUSTOMER_PREVIEW' } : { kind: 'basePricePreview', baseOnly: true };
      return wrap({ ...decision, filter, preview: op.preview, fn: op.fn, level: op.level });
    }
    // Owner decision 2026-12-08: counter cash entered by Super Admin needs no approval. The handler records the waiver in the audit event.
    const waived =
      decision.allow && Array.isArray(op.approvalWaivedFor) && op.approvalWaivedFor.includes(mp.role) ? { approvalWaived: true } : {};
    return wrap({ ...decision, ...waived, fn: op.fn, level: op.level });
  }

  // May `actor` give `target` the grant? (PRD 5.3/6.3 G-07: General Manager may change permission assignments below GM;
  // 6.6: Super Admin tunes scope.) A grantor can never hand out more than they hold, and nobody grants to themselves.
  function canGrant(actorIn, target, grant) {
    const ap = isObj(actorIn) && actorIn.kind === 'management' ? normaliseManagement(actorIn) : null;
    if (!ap) return deny(DENY.UNAUTHENTICATED, 'A management session is required.');
    const op = { p: '/admin/users/{id}', kind: 'management', preMfa: false };
    const bad = managementChecks(ap, op, { sensitive: true });
    if (bad) return bad;
    if (!isObj(target) || !isStr(target.id) || !ROLES.includes(target.role))
      return deny(DENY.INVALID_POLICY_INPUT, 'Target user is malformed.');
    if (target.id === ap.id) return deny(DENY.SELF_APPROVAL, 'You cannot change your own permissions.');
    const why = grantProblem(grant, target.role);
    if (why) return deny(DENY.NO_GRANT, `Grant refused: ${why}.`);
    if (ap.role === 'SUPER_ADMIN') return allow({ stepUpRequired: true });
    if (ap.role !== 'GENERAL_MANAGER') return deny(DENY.NO_GRANT, 'Only Super Admin or General Manager may change permissions.');
    if (!(ROLES.indexOf(target.role) > ROLES.indexOf(ap.role)))
      return deny(DENY.CONDITION_FAILED, 'General Manager may only change users below General Manager.');
    const held = candidateGrants(ap, grant.fn, grant.level).some(
      (g) => SCOPE_RANK[g.scope] >= SCOPE_RANK[grant.scope] && (g.scope === 'ALL' || g.scope === grant.scope),
    );
    if (!held || explicitlyDenied(ap, grant.fn, grant.level))
      return deny(DENY.NO_GRANT, 'You cannot grant access you do not hold yourself.');
    return allow({ stepUpRequired: true });
  }

  return Object.freeze({ authorize, canGrant });
}
