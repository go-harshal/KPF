// Writes the authorisation map (packages/shared/src/authz) into the OpenAPI document as extensions, so the contract
// and the engine cannot drift apart silently. Called by migrate-v1.1.mjs. Pure function of (document, authz map).
import { authz } from '../../packages/shared/src/index.js';

const { OPERATIONS, POLICY, ROLES, LEVEL_IMPLIES, UPLOAD_PURPOSE_FUNCTIONS } = authz;
const METHODS = ['get', 'put', 'post', 'delete', 'patch'];
const satisfies = (granted, wanted) => granted === wanted || (LEVEL_IMPLIES[granted] || []).includes(wanted);

// Grants of `role` that satisfy (fn, level).
export function grantsFor(fn, role, level) {
  return (POLICY[fn]?.[role] || []).filter((g) => g.levels.some((l) => satisfies(l, level)));
}

export function rolesFor(fn, level) {
  return ROLES.filter((r) => grantsFor(fn, r, level).length > 0);
}

function scopeMap(fn, level) {
  const out = {};
  for (const r of ROLES) {
    const gs = grantsFor(fn, r, level);
    if (gs.length === 0) continue;
    out[r] = gs.some((g) => g.scope === 'ALL') ? 'ALL' : [...new Set(gs.map((g) => g.scope))].sort().join('+');
  }
  return out;
}

function conditionsFor(fn, level) {
  const set = new Set();
  for (const r of ROLES) for (const g of grantsFor(fn, r, level)) for (const c of g.when || []) set.add(c);
  return [...set].sort();
}

export function annotateAuthz(d) {
  const seen = new Set();
  const stats = { management: 0, customer: 0, self: 0, public: 0, handoff: 0, deprecated: 0, rolesChanged: 0, selfApprovalOps: 0 };
  for (const [path, item] of Object.entries(d.paths)) {
    for (const m of METHODS) {
      const op = item[m];
      if (!op) continue;
      const id = op.operationId;
      const meta = OPERATIONS[id];
      if (!meta) throw new Error(`authz map has no entry for ${id}`);
      if (meta.m !== m.toUpperCase() || meta.p !== path) throw new Error(`authz map disagrees on method/path for ${id}`);
      seen.add(id);
      stats[meta.kind]++;
      op['x-authz-kind'] = meta.kind;
      if (meta.principals) op['x-authz-principals'] = [...meta.principals];
      if (meta.stepUp) {
        op['x-authz-step-up'] = true;
        op['x-authz-step-up-tier'] = meta.stepUp === 'critical' ? 'critical' : 'standard'; // windows are configuration, not contract values
      }
      if (meta.approvalWaivedFor) op['x-approval-waived-for'] = [...meta.approvalWaivedFor];
      if (meta.approval) {
        op['x-self-approval-policy'] = false;
        stats.selfApprovalOps++;
      }

      if (meta.kind === 'management') {
        let fns = [meta.fn];
        let roles;
        if (meta.byPurpose) {
          op['x-authz-function'] = 'uploads';
          op['x-authz-level'] = meta.level;
          op['x-authz-purpose-functions'] = Object.fromEntries(Object.entries(UPLOAD_PURPOSE_FUNCTIONS).map(([k, v]) => [k, [...v]]));
          fns = Object.values(UPLOAD_PURPOSE_FUNCTIONS).flat();
          roles = ROLES.filter((r) => fns.some((fn) => grantsFor(fn, r, meta.level).length > 0));
        } else {
          op['x-authz-function'] = meta.fn;
          op['x-authz-level'] = meta.level;
          roles = rolesFor(meta.fn, meta.level);
          op['x-authz-scope'] = scopeMap(meta.fn, meta.level);
          const conds = conditionsFor(meta.fn, meta.level);
          if (conds.length) op['x-authz-conditions'] = conds;
        }
        if (roles.length === 0) throw new Error(`policy grants no role ${meta.level} on ${meta.fn} (${id})`);
        if (JSON.stringify(op['x-required-roles'] || []) !== JSON.stringify(roles)) stats.rolesChanged++;
        op['x-required-roles'] = roles;
        op['x-record-scope'] = roles.length === 1 && roles[0] === 'SUPER_ADMIN' ? 'global' : 'role-policy';
      } else if (meta.kind === 'self') {
        if (!meta.principals.includes('customer')) op['x-record-scope'] = 'own-account';
      } else if (meta.kind === 'customer') {
        op['x-authz-gate'] = meta.gate;
        if (meta.owned) op['x-authz-owned-object'] = true;
        if (meta.filter) op['x-authz-filter'] = meta.filter;
        if (meta.purposes) op['x-authz-customer-purposes'] = [...meta.purposes];
        if (meta.management) {
          // Owner Q-11 (2026-12-08, D-0067): what a management session gets from this customer operation. Roles come from the policy.
          const m = meta.management;
          const purposeFns = Object.fromEntries(Object.entries(UPLOAD_PURPOSE_FUNCTIONS).map(([k, v]) => [k, [...v]]));
          const uploads = m.byPurpose || m.uploadOwner;
          const roles = uploads
            ? ROLES.filter((r) =>
                Object.values(UPLOAD_PURPOSE_FUNCTIONS)
                  .flat()
                  .some((fn) => grantsFor(fn, r, 'create').length > 0),
              )
            : rolesFor(m.fn, m.level);
          op['x-authz-management'] = uploads
            ? { rule: m.byPurpose ? 'same-as-admin-upload-intents' : 'own-upload-only', roles, purposeFunctions: purposeFns }
            : { rule: 'capability', function: m.fn, level: m.level, preview: m.preview, roles };
        }
      } else if (meta.kind === 'deprecated') {
        // v1.0 declared this staff operation with `security: []` (public) and all four roles. It is disabled; the
        // contract must not advertise it as unauthenticated.
        op.security = [{ adminSession: [] }];
        op['x-required-roles'] = [];
        op['x-record-scope'] = 'deprecated-disabled';
      }
    }
  }
  for (const id of Object.keys(OPERATIONS)) if (!seen.has(id)) throw new Error(`authz map lists ${id} which is not in the contract`);
  return stats;
}
