// Generates docs/AUTHZ_POLICY_REVIEW.md from packages/shared/src/authz (policy + operation map) and the v1.0 contract.
//   node tools/authz/generate-review.mjs          -> verify the committed file is current (exit 1 if not)
//   node tools/authz/generate-review.mjs --write  -> regenerate
import fs from 'node:fs';
import { rolesFor } from '../contract/authz-annotate.mjs';
import { authz } from '../../packages/shared/src/index.js';

const OUT = 'docs/AUTHZ_POLICY_REVIEW.md';
const { POLICY, OPERATIONS, ROLES, NON_GRANTABLE, UPLOAD_PURPOSE_FUNCTIONS, CUSTOMER_STATUS_ACCESS } = authz;
const SHORT = { SUPER_ADMIN: 'SA', GENERAL_MANAGER: 'GM', ASSISTANT_MANAGER: 'AM', MARKETING: 'MK' };
const sh = (roles) => (roles.length ? roles.map((r) => SHORT[r]).join(' ') : '-');

// Questions the PRD does not answer. Each is something the table had to decide (or deny) without a stated rule.
export const OPEN_QUESTIONS = [
  [
    'Q-01',
    'General Manager scope',
    'PRD 6.6 says GM may "create/edit within scope" end users and 6.3 says "view data within the General Manager permission scope", but no narrower scope is defined anywhere. The table uses ALL. Is there a regional or customer scope for GM?',
  ],
  [
    'Q-02',
    'Base price visibility',
    'PRD 6.6 gives GM "No" for base price create/edit but says nothing about reading; Assistant Manager is "Read-only" and 6.4 says AM sees only what GM sees. The table lets GM read base prices (INFERRED). Confirm, or tell me to deny GM and then AM-reads-more-than-GM must be accepted.',
  ],
  [
    'Q-03',
    'Who records cash at the farm counter',
    'PRD 6.6 lets only Marketing "collect and submit request". Super Admin and General Manager approve; Assistant Manager has "No approval". Nobody is allowed to create a cash request for a customer who pays at the farm (pickup is the only fulfilment). Denied for now. Who should record counter cash?',
  ],
  [
    'Q-04',
    'Inventory: Super Admin create/write',
    '6.6 gives Super Admin "Configure/approve" and GM "Create/approve". Super Admin create/write is INFERRED; opening balance is limited to Super Admin as "configure".',
  ],
  [
    'Q-05',
    'Archive means delete',
    'The API has no delete operation for products, categories or advertisements, only archive. The table treats archive as delete, so General Manager cannot archive products, categories or ads (PRD 6.3 "except delete operations", 6.6 ads "no delete"). Confirm.',
  ],
  [
    'Q-06',
    'CMS publish and restore',
    '6.6 says GM may "edit all CMS content". The table reads that as including publish and restore of legal pages. Confirm or require Super Admin for publish.',
  ],
  [
    'Q-07',
    'Customers who are not Active',
    'PRD 7.4: Pending users see only the Not Activated profile; 7.6: Deactivated users are blocked. Not defined: what a Suspended customer may do (table: sessions only), whether Draft or Pending-email-verification accounts can hold a session (table: no). CONFLICT to decide: the PRD lets Pending and Rejected customers do nothing else, but privacy requests and grievances are legal rights (PRD 19; CLAUDE.md says do not remove grievance handling). The table follows the PRD text, so a Pending or Rejected customer cannot file either. One line in CUSTOMER_STATUS_ACCESS changes this.',
  ],
  [
    'Q-08',
    'Changing permissions',
    'PRD 5.3/6.3 (G-07) lets GM change role, region and permission assignments "without Super Admin approval". 6.6 says Super Admin tunes scope. The table lets GM change users below GM and never hand out more than GM holds; nobody changes their own. Super Admin may grant anything grantable. Confirm.',
  ],
  [
    'Q-09',
    'Grievances and privacy requests',
    'PRD 19 requires a route but names no handling role. INFERRED: Super Admin handles and decides; GM reads and handles grievances; AM reads.',
  ],
  [
    'Q-10',
    'Settings, notification config, imports',
    'Only Super Admin has any access (6.2, 17). GM cannot even read settings. Say if any other role needs to read them.',
  ],
  [
    'Q-11',
    'Six customer operations also allow an admin session',
    'The contract lists adminSession as an alternative on /catalogue/categories, /catalogue/products, /catalogue/products/{id}, /catalogue/products/{id}/price, /assets/upload-intents and /assets/{id}/complete. Nothing defines what a management user would get (a price quote needs a customer address and type). The engine denies management users there. Decide: remove adminSession from those six, or define the behaviour.',
  ],
  [
    'Q-12',
    'Invoice uploads',
    'Upload purpose INVOICE has no role the PRD names as uploader. Denied for everyone (management and customer).',
  ],
  [
    'Q-13',
    'Re-authentication window',
    'The Blueprint requires re-authentication for price publication, permission changes, user deletion, refunds, sensitive ledger exports and key management but gives no time window. The engine has no default and refuses to start without one (D-0055). Which settings count as "critical" is also undefined, so the handler sets ctx.sensitive.',
  ],
  [
    'Q-14',
    'Refund and no self-approval',
    'Only Super Admin may create and execute refunds and there is one Super Admin, so a refund has no second approver. The engine cannot apply the self-approval rule to it (there is no separate requester record). PRD 13 says Super Admin alone approves and executes. Accept, or add a second approver?',
  ],
  [
    'Q-15',
    'Marketing and coupons',
    'Marketing may assign only GM-created offers. To pick one it must be able to read it, so the table lets Marketing list GM-created coupons (INFERRED). Offers created by Super Admin are not assignable by Marketing (literal PRD text).',
  ],
  [
    'Q-16',
    'Marketing onboarding PINs',
    'A Marketing user can create or edit a draft only when the address PIN is one of their assigned PINs (GAP-12 intersection).',
  ],
  [
    'Q-17',
    'Assistant Manager and the audit log',
    '6.4 lets AM read everything GM can see, but the 6.6 audit-log cell for AM is "No". The explicit cell wins; a grant by Super Admin is still possible.',
  ],
  [
    'Q-18',
    'Management user deactivation',
    'GM may deactivate/reactivate (7.6). The table lets GM do that only to users below GM, because GM "edit permitted users" was read as "below GM". Super Admin deactivates anyone.',
  ],
  [
    'Q-19',
    'Marketing and cash requests',
    'Marketing may read cash requests only for customers inside its scope (own customers AND assigned PINs).',
  ],
];

function policyRows() {
  const rows = [];
  for (const [fn, byRole] of Object.entries(POLICY)) {
    for (const role of ROLES) {
      for (const g of byRole[role] || []) {
        rows.push({ fn, role, levels: g.levels.join(','), scope: g.scope, when: (g.when || []).join(', '), basis: g.basis, src: g.src });
      }
    }
  }
  return rows;
}

export function build() {
  // Frozen baseline: the role lists the contract carried before they were derived from the policy (v1.1.0-draft.1).
  const v10roles = JSON.parse(fs.readFileSync('docs/generated/contract-roles-v1.1.0-draft.1.json', 'utf8')).roles;
  const rows = policyRows();
  const kinds = {};
  for (const m of Object.values(OPERATIONS)) kinds[m.kind] = (kinds[m.kind] || 0) + 1;
  const basis = {};
  for (const r of rows) basis[r.basis] = (basis[r.basis] || 0) + 1;

  const L = [];
  L.push('# Authorisation policy review');
  L.push('');
  L.push('Generated by `node tools/authz/generate-review.mjs --write`. Do not edit by hand; a test fails if this file is stale.');
  L.push(
    'Source of truth: `packages/shared/src/authz/policy.js` (who may do what) and `operations.js` (234 operations). PRD v2.0 section 6 outranks the Blueprint and the contract (D-0011).',
  );
  L.push('');
  L.push('## 1. What this is and is not');
  L.push('');
  L.push(
    '- It is the first complete, machine-checked statement of who may call each of the 234 operations. Deny by default: a (function, role) pair not listed below is denied.',
  );
  L.push(
    '- It was written by me from the PRD text. Nobody has signed it off. The grants marked INFERRED and PRD-INTERPRETED in section 3 are my readings, not stated rules.',
  );
  L.push(
    '- The engine decides role, scope, state conditions, self-approval, MFA, step-up and customer ownership. It does not load records, validate bodies, or write audit events; the handlers must pass trusted, server-loaded facts into it.',
  );
  L.push('- Nothing here is wired into an HTTP server yet. No endpoint exists.');
  L.push('');
  L.push(
    `Operations by kind: ${Object.entries(kinds)
      .map(([k, n]) => `${k} ${n}`)
      .join(', ')}. Policy grants by basis: ${Object.entries(basis)
      .map(([k, n]) => `${k} ${n}`)
      .join(', ')}.`,
  );
  L.push('');
  L.push('## 2. Policy table');
  L.push('');
  L.push(
    "Levels: read, create, write (implies create), decide (approve/reject/reconcile/execute), override (implies decide), delete, export, configure. Scope: ALL; OWN_CREATED; MARKETING_SCOPE = onboarded by the user AND address PIN among the user's assigned PINs (intersection).",
  );
  L.push('');
  L.push('| Function | Role | Levels | Scope | Conditions | Basis | Source |');
  L.push('|---|---|---|---|---|---|---|');
  for (const r of rows)
    L.push(`| ${r.fn} | ${SHORT[r.role]} | ${r.levels} | ${r.scope} | ${r.when || ''} | ${r.basis} | ${r.src.replace(/\|/g, '/')} |`);
  L.push('');
  L.push(
    'Functions with no row for a role deny that role. `auditLog` has no General Manager row on purpose (PRD 6.6: "No unless explicitly granted"): a Super Admin grant adds it.',
  );
  L.push('');
  L.push(
    'Non-grantable (a per-user grant of these is ignored): ' +
      NON_GRANTABLE.map(
        (n) => `${n.fn}.${n.levels.join('/')} only for ${n.onlyRoles.length ? n.onlyRoles.map((r) => SHORT[r]).join(' ') : 'nobody'}`,
      ).join('; ') +
      '.',
  );
  L.push('');
  L.push(
    'Upload purposes (management): ' +
      Object.entries(UPLOAD_PURPOSE_FUNCTIONS)
        .map(([k, v]) => `${k} -> needs create on ${v.join(' or ')}`)
        .join('; ') +
      '; INVOICE unmapped.',
  );
  L.push('');
  L.push(
    'Customer account status access: ' +
      Object.entries(CUSTOMER_STATUS_ACCESS)
        .map(([k, v]) => `${k}: ${v.length ? v.join('+') : 'none'}`)
        .join('; ') +
      '.',
  );
  L.push('');
  L.push('## 3. Grants that need owner confirmation');
  L.push('');
  L.push(
    'These are not stated in the PRD as written. INFERRED = added because the operation would be unusable or to follow PRD 6.4; PRD-INTERPRETED = stated, but a word needed a reading.',
  );
  L.push('');
  L.push('| Function | Role | Levels | Basis | Reasoning |');
  L.push('|---|---|---|---|---|');
  for (const r of rows.filter((x) => x.basis !== 'PRD'))
    L.push(`| ${r.fn} | ${SHORT[r.role]} | ${r.levels} | ${r.basis} | ${r.src.replace(/\|/g, '/')} |`);
  L.push('');
  L.push('## 4. Open questions for the owner');
  L.push('');
  for (const [id, title, text] of OPEN_QUESTIONS) L.push(`- **${id} ${title}.** ${text}`);
  L.push('');
  L.push('## 5. Contract role lists that disagreed with the PRD');
  L.push('');
  L.push(
    '`x-required-roles` in v1.1.0-draft.1 versus the policy-derived roles (v1.1.0-draft.2 now carries the derived list; the draft.1 lists are frozen in `docs/generated/contract-roles-v1.1.0-draft.1.json`). "Too wide" = the old list allowed a role the PRD does not. These lists were not authoritative (D-0011); they would have been unsafe to implement as written.',
  );
  L.push('');
  L.push('| operationId | draft.1 roles | policy roles | difference |');
  L.push('|---|---|---|---|');
  let wide = 0,
    narrow = 0,
    diff = 0;
  for (const [id, m] of Object.entries(OPERATIONS)) {
    if (m.kind !== 'management' || m.byPurpose) continue;
    const old = v10roles[id] || [];
    const now = rolesFor(m.fn, m.level);
    if (JSON.stringify(old) === JSON.stringify(now)) continue;
    diff++;
    const tooWide = old.filter((r) => !now.includes(r));
    const tooNarrow = now.filter((r) => !old.includes(r));
    if (tooWide.length) wide++;
    if (tooNarrow.length) narrow++;
    L.push(
      `| ${id} | ${sh(old)} | ${sh(now)} | ${[tooWide.length ? `too wide: ${sh(tooWide)}` : '', tooNarrow.length ? `too narrow: ${sh(tooNarrow)}` : ''].filter(Boolean).join('; ')} |`,
    );
  }
  L.push('');
  L.push(
    `${diff} of ${Object.values(OPERATIONS).filter((m) => m.kind === 'management' && !m.byPurpose).length} management operations differ: ${wide} had a role the PRD does not give, ${narrow} lacked a role the PRD gives.`,
  );
  L.push('');
  L.push('## 6. Operation matrix');
  L.push('');
  L.push('| operationId | kind | function.level | roles (before scope) | flags |');
  L.push('|---|---|---|---|---|');
  for (const [id, m] of Object.entries(OPERATIONS)) {
    const roles =
      m.kind === 'management' && !m.byPurpose
        ? sh(rolesFor(m.fn, m.level))
        : m.byPurpose
          ? 'by purpose'
          : m.kind === 'self'
            ? 'any session'
            : m.kind === 'customer'
              ? `customer (${m.gate})`
              : m.kind;
    const flags = [
      m.approval && 'approval',
      m.stepUp && 'step-up',
      m.owned && 'owned',
      m.filter && `filter:${m.filter}`,
      m.preMfa && 'pre-MFA',
    ]
      .filter(Boolean)
      .join(' ');
    L.push(`| ${id} | ${m.kind} | ${m.fn ? `${m.fn}.${m.level}` : ''} | ${roles} | ${flags} |`);
  }
  L.push('');
  return L.join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const text = build();
  if (process.argv.includes('--write')) {
    fs.writeFileSync(OUT, text);
    console.log(`wrote ${OUT} (${text.length} bytes)`);
  } else if (!fs.existsSync(OUT) || fs.readFileSync(OUT, 'utf8') !== text) {
    console.error(`${OUT} is stale; run: node tools/authz/generate-review.mjs --write`);
    process.exit(1);
  } else console.log(`${OUT} is current`);
}
