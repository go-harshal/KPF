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
// Owner answers of 2026-12-08 (file QA_for_Builing_Poultry_App.txt), each with how it was applied.
// [id, topic, owner answer (verbatim), how it was applied]
export const OWNER_ANSWERS = [
  [
    'Q-01',
    'General Manager scope',
    '"No. GM can create/edit/view/read. No regional or customer scope for GM."',
    'Applied: General Manager scope is ALL for end users, ledgers and dashboard (basis OWNER). No regional scope exists.',
  ],
  [
    'Q-02',
    'Base price visibility',
    'First answer: "GM can create/edit/view/read. AM reads what GM reads." Confirmed the same day: "PRD Should change, GM can create/edit/view/read base prices."',
    'Applied: General Manager reads, creates and edits base prices; Assistant Manager reads them; Super Admin keeps read, create, edit and publish. I first kept publishing (the decide level) with Super Admin only; the owner then answered "General Manager should publish too the base prices" (2026-12-08 16:29 IST), so General Manager publishes as well. Nobody else can hold or be granted create, edit or publish. PRD 6.3, 6.4, 6.6 and related text were edited (D-0067, D-0073).',
  ],
  [
    'Q-03',
    'Who records cash at the farm counter',
    '"Super Admin."',
    'Applied: Super Admin may create cash collections. Revised later the same day: "Counter cash entered by Super Admin needs no approval." A counter-cash record entered by Super Admin takes effect without an approval step (decision flag approvalWaived). Cash entered by anyone else still needs approval, and nobody approves their own record.',
  ],
  [
    'Q-04',
    'Inventory: Super Admin create/write',
    '"Super Admin handle All."',
    'Applied: Super Admin holds create and write on inventory in addition to configure and approve.',
  ],
  [
    'Q-05',
    'Archive means delete',
    '"Yes, confirm. Super Admin has delete operation for products, categories or advertisements."',
    'Applied: archive of products, categories and advertisements is a delete-level operation, Super Admin only (unchanged), and now needs step-up (see Q-13).',
  ],
  [
    'Q-06',
    'CMS publish and restore',
    '"Confirm GM can publish/restore legal pages."',
    'Applied: General Manager edits, publishes and restores all CMS content including legal pages (basis OWNER).',
  ],
  [
    'Q-07',
    'Customers who are not Active',
    '"Follow this, CLAUDE.md says do not remove grievance handling."',
    'Applied as read; the owner confirmed this reading on 2026-12-08: Pending, Rejected and Suspended customers keep grievance and privacy-request operations (`rights` gate). Deactivated, Draft and Pending-email accounts have no access. Orders, catalogue and cart stay Active-only.',
  ],
  [
    'Q-08',
    'Changing permissions',
    '"Yes, Confirm."',
    'Applied: General Manager changes users below General Manager and cannot hand out more than it holds; nobody changes their own; Super Admin grants anything grantable.',
  ],
  [
    'Q-09',
    'Grievances and privacy requests',
    '"Confirm, Super Admin handles and decides; GM reads and handles grievances; AM reads."',
    'Applied: privacy requests: SA read+decide, GM read, AM read. Grievances: SA read+write, GM read+write, AM read.',
  ],
  [
    'Q-10',
    'Settings, notification config, imports',
    '"No, Only Super Admin has any access."',
    'Applied: unchanged. Only Super Admin has any access to settings, notification configuration, provider configuration and imports.',
  ],
  [
    'Q-11',
    'Six customer operations also allow an admin session',
    'First answer: "Confirm, The engine denies management users there." Revised the same day: "Confirm, do not remove adminSession from those six customer operations."',
    'Then asked me to define the behaviour: "Define the behaviour according to the best of your knowledge." Applied (my definition, D-0067): adminSession stays on the six operations. A management user gets a customer-view preview of the catalogue (Super Admin, General Manager and Assistant Manager; Marketing has no catalogue grant), a base-price preview with explicit previewCustomerType and previewPin (roles that may read base prices), and the normal admin upload rules for uploads (for example Marketing may upload a profile image or a ticket attachment but not a product image). Marketing has no catalogue or base-price grant, so it is denied those reads. Every other customer operation still denies management users.',
  ],
  [
    'Q-12',
    'Invoice uploads',
    '"Confirm. No uploader, Super Admin can upload."',
    'Applied as read; the owner confirmed this reading on 2026-12-08: only Super Admin may upload invoice files; no other role and no customer.',
  ],
  [
    'Q-13',
    'Re-authentication window',
    '"Confirm, Default Time Window is 24 Hours. Deletion count is critical."',
    'Confirmed 2026-12-08: allowed window range 60 to 86400 seconds; the owner left the definition of the critical setting to me and, on seeing my proposal, answered "Do the recommended" (16:29 IST), so the 15 minutes and the list below stand as owner-accepted. Applied: STEP_UP_MAX_AGE_SECONDS defaults to 86400 (24 hours) and is bounded 60..86400. A second, shorter window STEP_UP_CRITICAL_MAX_AGE_SECONDS (default 900 seconds, bounded 60..86400, never above the standard window) applies to 20 critical operations (my proposal, accepted by the owner): management account create, reactivate and delete; base-price publish; opening balances; refunds; ledger adjustments; exports; settings changes; archive of products, categories and advertisements; audit export; import commit; cash reversal and correction; notification provider configuration; MFA enrol and confirm; and any permission change (ctx.sensitive). Only logout-all and onboarding override approval use the standard window.',
  ],
  [
    'Q-14',
    'Refund and no self-approval',
    '"Accept."',
    'Applied: unchanged. Super Admin alone creates and executes refunds; no second approver.',
  ],
  [
    'Q-15',
    'Marketing and coupons',
    '"Marketing may assign both Super Admin/GM-created offers."',
    'Applied: Marketing may list and assign offers created by Super Admin or General Manager, for its own customers only. This widens the earlier PRD 6.6 wording ("GM-created offer only"); PRD 6.6 was edited to match (D-0067).',
  ],
  [
    'Q-16',
    'Marketing onboarding PINs',
    '"Yes, A Marketing user can create or edit a draft only when the address PIN is one of their assigned PINs."',
    'Applied: unchanged (intersection rule, GAP-12).',
  ],
  [
    'Q-17',
    'Assistant Manager and the audit log',
    '"Mark 6.6 audit-log cell for AM as "Yes"."',
    'Applied: Assistant Manager may read audit events (not export). Later the same day the owner ruled that "Assistant Manager and General Manager reads equal data, in every perspective", so General Manager reads audit events too (not export), and General Manager reads area and PIN data like Assistant Manager. This replaces the 2026-12-07 restriction (D-0042). PRD 6.4 and 6.6 were edited.',
  ],
  [
    'Q-18',
    'Management user deactivation',
    '"Confirm."',
    'Applied: General Manager deactivates and reactivates only users below General Manager; Super Admin deactivates anyone.',
  ],
  [
    'Q-19',
    'Marketing and cash requests',
    '"Confirm."',
    'Applied: Marketing reads cash requests only for customers inside its scope (own customers AND assigned PINs).',
  ],
  [
    'R3-1',
    'Draft and Pending-email customer accounts (was OPEN-8)',
    '"Do the recommended as per the best of your knowledge and security measures." (2026-12-08 16:42 IST)',
    'Recommended and applied (D-0077): both stay with no customer session and no customer operation of any kind. A Draft is completed only through the single-use hand-off link; a Pending-email account has no session until its verification link is used; verification, resend and password reset are public operations. Privacy and grievance requests from such a person go through the published privacy contact, handled manually (the business has not supplied that contact yet). A test covers every customer operation for both statuses and two mutants pin it.',
  ],
  [
    'R3-2',
    'Customer price-quote inputs (was OPEN-12)',
    '"Confirmed." to my reading that Super Admin configures the variants, units, types and addresses in the web application and the customer picks among them (2026-12-08 16:42 IST)',
    'Applied in contract draft.5 (D-0072, D-0076): the customer sends variantId, quantity, unitCode, addressId and customerType; the PIN comes from the saved address, the type must be one the account holds, and the response is the price quote. Management preview may also send variantId, quantity and unitCode. The server-side checks (address owned by the caller, type approved, no price gives 409) are handler duties that do not exist yet.',
  ],
  [
    'R4-1',
    'Counter cash against cash banked (was OPEN-13)',
    '"Cash entered by Super Admin is checked against cash banked by entering the transaction number manually by the Super Admin." (2026-12-08 17:08 IST)',
    'Applied in contract draft.6 (D-0079): a new Super Admin only operation POST /admin/cash-collections/{id}/bank-transaction-number records the bank transaction number against an approved counter-cash entry; the cash record shows reconciliationStatus (NOT_APPLICABLE, AWAITING_BANK_NUMBER, BANK_NUMBER_RECORDED) and the list can be filtered on it. It needs the standard re-authentication window (my choice) and is audited with old and new value. Honest limit: this is a record typed by the same person who entered the cash. The system does not check the number against the bank, so it makes an unbanked entry visible; it does not prove the money was banked.',
  ],
  [
    'R4-2',
    'Purge period for unverified registrations',
    '"Purge period for unverified registrations is 30 Days."',
    'Applied (D-0080): UNVERIFIED_REGISTRATION_PURGE_DAYS defaults to 30; the allowed range 1 to 365 is my bound. The purge job itself is not built.',
  ],
  [
    'R4-3',
    'Public routes: same answer, rate limits',
    '"Do the recommended according to the best of your knowledge."',
    'Recommended and applied in contract draft.6 (D-0080): register, verify, resend, password forgot and password reset answer the same whether or not an account exists; revealing statuses (401, 403, 404, 409, 410, 423, 412, 428) are removed from them; limits are 5 per hour per IP and 3 per hour per email for register, 10 per hour per IP for verify and reset, 10 per hour per IP plus 3 per hour per email plus a 60 second gap per email for resend and forgot. These numbers and the two link lifetimes (verification 1440 minutes, reset 30 minutes) are my recommendations, not owner or PRD values. The handlers do not exist, so equal work and equal timing are not yet tested.',
  ],
  [
    'R4-4',
    'Privacy and grievance contact',
    '"I\'ll supply the contact soon. Till then, keep the placeholder."',
    'Applied: the [Insert ...] placeholders in the privacy policy draft are unchanged. Until the owner supplies the contact, a person stuck in Draft or Pending-email has no named route to exercise privacy or grievance rights.',
  ],
  [
    'R4-5',
    'Stale text in other files',
    '"Update all the required files according to the decisions made."',
    'Applied (D-0081): the payment-ledger skill, the Blueprint, OpenAPI v1.0 (a banner that v1.1 supersedes it, and the stale base-price sentences corrected) and four design screen sentences now state the decisions of 2026-12-08. Not done: the v1.0 role lists, the layout of the design screens, the PNG contact sheets and the Figma zip. D-0081 lists exactly what changed and what was left alone.',
  ],
  [
    'R5-1',
    'My proposed numbers (rate limits, link lifetimes, bounds, re-authentication tier, number format)',
    '"Proceed with the numbers you have suggested." (2026-12-08 17:46 IST)',
    'Accepted (D-0082): register 5 per hour per IP and 3 per hour per email; verify and reset 10 per hour per IP; resend and forgot 10 per hour per IP, 3 per hour per email and 60 seconds between two requests per email; link lifetimes 1440 minutes (verification) and 30 minutes (reset); the standard re-authentication tier and a 4 to 64 character format for the bank transaction number; bounds of 1 to 365 days for the purge setting. They stay settings, not law.',
  ],
  [
    'R5-2',
    'One bank number on several cash entries (was OPEN-14)',
    '"No repeat number allowed."',
    'Applied in contract draft.7 (D-0083): a bank transaction number can be recorded once. A number already recorded on any entry, including one that was recorded and later replaced, is refused with 409; numbers that differ only in case, spaces or separators count as the same (my rule, so a typing trick cannot get round it); fewer than 4 letters or digits gives 422. Replaced numbers stay reserved on purpose: otherwise a number could be recorded on one entry, replaced, and reused on another. Needs a reservation record with a unique key when the handler is built; the shared function bankNumberKey defines the key.',
  ],
  [
    'R5-3',
    'Duplicate mobile numbers at registration (was OPEN-16)',
    '"No duplicate mobile numbers should be allowed."',
    'Applied (D-0084): this is what PRD 7.x and Blueprint 5.4 already said, so my earlier suggestion to accept duplicates and flag them at approval is withdrawn. A mobile number or email address that already belongs to an account creates no new account; the HTTP answer is still the identical 202 and the person is told by email at the address entered. Honest limit (SEC-044): a caller who owns a mailbox can still learn from that email whether a number is registered; the limits slow this down but do not stop it, because there is no OTP to prove who owns the number. The shared function mobileKey defines "same number"; it does not equate a number typed with and without its country code (OPEN-17).',
  ],
  [
    'R5-4',
    'Privacy and grievance contact',
    '"Wait for the route for now."',
    'Applied: nothing changes. The placeholders stay and the route stays unnamed until the owner supplies it (OPEN-15).',
  ],
  [
    'R6-1',
    'Which mobile numbers count as the same (was OPEN-17, part 1)',
    '"The app is for Indian numbers only (+91, 10 digits), so compare on the 10 digits."',
    'Applied in contract draft.8 (D-0086): every mobile input accepts 10 digits with an optional +91 and nothing else (no spaces, no other countries, no other lengths), and numbers are compared on the 10 digits, so "9876543210" and "+919876543210" are one number. This reverses the draft.1 to draft.7 rule "no country restriction", which had itself replaced the v1.0 pattern that forced +91. Not enforced, because you did not say it: that the first digit is 6 to 9.',
  ],
  [
    'R6-2',
    'Alternate mobile number (was OPEN-17, part 2)',
    '"No. Check only the main mobile number."',
    "Applied (D-0087): the alternate mobile number is not compared with any other account. Consequence, recorded: a person can enter another account's main number as their alternate number without any flag.",
  ],
];

// Items the owner answers did not settle, or where my reading needs a yes or no.
export const STILL_OPEN = [
  [
    'OPEN-15',
    'Privacy and grievance contact',
    'The owner will supply the contact and said to wait; the placeholders stay. Until then, a person in Draft or Pending-email status has no named route to their rights. This is a business input, not a build decision.',
  ],
];
export const OPEN_QUESTIONS = [...OWNER_ANSWERS.map((x) => [x[0], x[1], `${x[2]} ${x[3]}`]), ...STILL_OPEN];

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
    'Source of truth: `packages/shared/src/authz/policy.js` (who may do what) and `operations.js` (235 operations). PRD v2.0 section 6 outranks the Blueprint and the contract (D-0011).',
  );
  L.push('');
  L.push('## 1. What this is and is not');
  L.push('');
  L.push(
    '- It is the first complete, machine-checked statement of who may call each of the 235 operations. Deny by default: a (function, role) pair not listed below is denied.',
  );
  L.push(
    '- It was written by me from the PRD text and then changed by the owner answers of 2026-12-08 (basis OWNER). The grants marked INFERRED and PRD-INTERPRETED in section 3 are my readings, not stated rules. The PRD file was edited on 2026-12-08 on the owner instruction (see its amendment log).',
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
      '.',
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
  for (const r of rows.filter((x) => x.basis === 'INFERRED' || x.basis === 'PRD-INTERPRETED'))
    L.push(`| ${r.fn} | ${SHORT[r.role]} | ${r.levels} | ${r.basis} | ${r.src.replace(/\|/g, '/')} |`);
  L.push('');
  L.push('### 3b. Grants decided or confirmed by the owner (2026-12-08)');
  L.push('');
  L.push('| Function | Role | Levels | Scope | Reasoning |');
  L.push('|---|---|---|---|---|');
  for (const r of rows.filter((x) => x.basis === 'OWNER'))
    L.push(`| ${r.fn} | ${SHORT[r.role]} | ${r.levels} | ${r.scope} | ${r.src.replace(/\|/g, '/')} |`);
  L.push('');
  L.push('## 4. Owner answers (2026-12-08) and what is still open');
  L.push('');
  L.push('### 4a. Answers applied');
  L.push('');
  for (const [id, title, answer, applied] of OWNER_ANSWERS) L.push(`- **${id} ${title}.** Owner: ${answer} ${applied}`);
  L.push('');
  L.push('### 4b. Still open: need your yes or no');
  L.push('');
  for (const [id, title, text] of STILL_OPEN) L.push(`- **${id} ${title}.** ${text}`);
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
    if (!(id in v10roles)) continue; // added after draft.1: nothing to compare
    const old = v10roles[id];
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
    `${diff} of ${Object.entries(OPERATIONS).filter(([id, m]) => m.kind === 'management' && !m.byPurpose && id in v10roles).length} management operations that existed in draft.1 differ: ${wide} had a role the PRD does not give, ${narrow} lacked a role the PRD gives.`,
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
