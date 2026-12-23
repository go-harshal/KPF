// Role policy for the four management roles. This is the authority for management authorisation (D-0011):
// the OpenAPI `x-required-roles` lists are informational and are checked against this table by tests.
//
// Every grant carries a `basis` so the owner can review what was stated and what was filled in:
//   PRD              stated in PRD v2.0 (section in `src`)
//   PRD-INTERPRETED  stated, but a word needed a reading (e.g. "within scope", "permitted users"); reading in `src`
//   OWNER            decided or confirmed by the owner on 2026-12-08 (answers Q-01..Q-19). Where the owner changed a PRD cell
//                    the PRD file itself has NOT been edited; the change is recorded in D-0060.
//   INFERRED         not stated in the PRD; added because the operation would otherwise be unusable, or copied
//                    from PRD 6.4 ("Assistant Manager has read access to everything General Manager can see").
//                    Every INFERRED grant is listed in docs/AUTHZ_POLICY_REVIEW.md for owner confirmation.
// An omitted (function, role) pair is a DENY. There are no implicit wildcards.

const g = (levels, scope, basis, src, when) => Object.freeze({ levels, scope, basis, src, ...(when ? { when } : {}) });
const PRD = 'PRD';
const INT = 'PRD-INTERPRETED';
const INF = 'INFERRED';
const OWN = 'OWNER';

export const POLICY = Object.freeze({
  managementAccounts: {
    SUPER_ADMIN: [g(['read', 'create', 'write', 'delete'], 'ALL', PRD, '6.2; 6.6 row 1')],
    GENERAL_MANAGER: [
      g(['read'], 'ALL', PRD, '6.6 row 1'),
      g(
        ['create', 'write'],
        'ALL',
        OWN,
        'Q-08, Q-18: General Manager creates, changes and deactivates users whose role is below General Manager only (6.3; 6.6 row 1)',
        ['targetBelowActor'],
      ),
    ],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', PRD, '6.6 row 1')],
  },
  customerClassification: {
    SUPER_ADMIN: [g(['write'], 'ALL', PRD, '7.5 "Super Admin manages the account\'s allowed types"; 10.1 classification eligibility')],
  },
  endUsers: {
    SUPER_ADMIN: [g(['read', 'create', 'write', 'delete'], 'ALL', PRD, '6.6 row 2; 7.6 deletion (D-0266)')],
    GENERAL_MANAGER: [g(['read', 'create', 'write'], 'ALL', OWN, 'Q-01: no regional or customer scope for General Manager (6.6 row 2)')],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', PRD, '6.4; 6.6 row 2')],
    MARKETING: [g(['read'], 'MARKETING_SCOPE', PRD, '6.5 last bullet; GAP-12 intersection')],
  },
  onboardingDrafts: {
    SUPER_ADMIN: [g(['read', 'create', 'write'], 'ALL', INT, '6.6 row 2 "Full" applied to the draft record')],
    GENERAL_MANAGER: [g(['read', 'create', 'write'], 'ALL', INT, '6.6 row 2 applied to the draft record')],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', INT, '6.4 read-only')],
    MARKETING: [
      g(['read', 'create'], 'MARKETING_SCOPE', PRD, '6.5 first bullets; 7.3'),
      g(['write'], 'MARKETING_SCOPE', PRD, '6.6 row 2 "no edits after submit"; 7.3 step 4', ['recordStatus:DRAFT']),
    ],
  },
  onboardingApproval: {
    SUPER_ADMIN: [g(['decide', 'override'], 'ALL', PRD, '6.6 row 3; 6.2')],
    GENERAL_MANAGER: [g(['decide'], 'ALL', PRD, '6.6 row 3; 6.3')],
  },
  areaPin: {
    SUPER_ADMIN: [g(['read', 'create', 'write', 'delete'], 'ALL', PRD, '6.6 area/PIN row; 8; removal of an unused place (D-0305)')],
    GENERAL_MANAGER: [
      g(
        ['read'],
        'ALL',
        OWN,
        'Owner parity ruling (2026-12-08): Assistant Manager and General Manager read equal data in every respect; 6.6 area/PIN row amended',
      ),
    ],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', PRD, '6.6 area/PIN row')],
  },
  pinAssignments: {
    SUPER_ADMIN: [g(['create', 'write'], 'ALL', INT, '6.5 "cannot modify area master records"; Super Admin alone edits Area/PIN master')],
  },
  catalogue: {
    SUPER_ADMIN: [g(['read', 'create', 'write', 'delete', 'override'], 'ALL', PRD, '6.6 catalogue row; 9.4 restore (D-0275)')],
    GENERAL_MANAGER: [g(['read', 'create', 'write'], 'ALL', PRD, '6.6 catalogue row; price is the separate basePrice function')],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', PRD, '6.6 catalogue row')],
  },
  basePrice: {
    SUPER_ADMIN: [
      g(
        ['read', 'create', 'write', 'decide'],
        'ALL',
        OWN,
        'Q-02 (2026-12-08): Super Admin creates, edits and publishes base prices (publish is the decide level). PRD 6.3, 6.6, 10.1 amended by the owner',
      ),
    ],
    GENERAL_MANAGER: [
      g(
        ['read', 'create', 'write', 'decide'],
        'ALL',
        OWN,
        'Q-02 (2026-12-08): the owner confirmed General Manager creates, edits, views and reads base prices; PRD 6.3, 6.6, 10.1 amended. Owner, 2026-12-08 16:29 IST: General Manager publishes base prices too (decide level, D-0073)',
      ),
    ],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', PRD, '6.6 base price row; Q-02 Assistant Manager reads what General Manager reads')],
  },
  coupons: {
    SUPER_ADMIN: [g(['read', 'create', 'write', 'delete'], 'ALL', PRD, '6.6 coupons row')],
    GENERAL_MANAGER: [g(['read', 'create', 'write'], 'ALL', PRD, '6.6 coupons row; 6.3')],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', PRD, '6.6 coupons row')],
    MARKETING: [
      g(['read'], 'ALL', OWN, 'Q-15: Marketing may read offers created by Super Admin or General Manager so it can assign them', [
        'adminOffer',
      ]),
    ],
  },
  couponAssignments: {
    SUPER_ADMIN: [g(['read', 'create', 'write', 'decide'], 'ALL', PRD, '6.6 coupons row "Full"')],
    GENERAL_MANAGER: [
      g(
        ['read', 'create', 'write', 'decide'],
        'ALL',
        INT,
        '6.3 "create and manage promotions/coupons"; assignment and revocation are part of managing them',
      ),
    ],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', PRD, '6.6 coupons row')],
    MARKETING: [
      g(['read'], 'MARKETING_SCOPE', INT, '6.5 own customers only'),
      g(
        ['create'],
        'MARKETING_SCOPE',
        OWN,
        'Q-15 widens 6.6 coupons row ("GM-created offer only") to offers created by Super Admin or General Manager; 6.5 own customers only',
        ['adminOffer'],
      ),
    ],
  },
  advertisements: {
    SUPER_ADMIN: [g(['read', 'create', 'write', 'delete'], 'ALL', PRD, '6.6 advertisement row "including delete"')],
    GENERAL_MANAGER: [g(['read', 'create', 'write'], 'ALL', PRD, '6.6 advertisement row "no delete"')],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', PRD, '6.6 advertisement row')],
  },
  cms: {
    SUPER_ADMIN: [g(['read', 'create', 'write'], 'ALL', PRD, '6.6 CMS row')],
    GENERAL_MANAGER: [
      g(
        ['read', 'create', 'write'],
        'ALL',
        OWN,
        'Q-06: General Manager edits, publishes and restores all CMS content including legal pages (6.6)',
      ),
    ],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', PRD, '6.6 CMS row')],
  },
  orders: {
    SUPER_ADMIN: [g(['read', 'write', 'decide'], 'ALL', PRD, '6.6 orders row')],
    GENERAL_MANAGER: [g(['read', 'write', 'decide'], 'ALL', PRD, '6.6 orders row; 6.3')],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', PRD, '6.6 orders row')],
    MARKETING: [g(['read'], 'MARKETING_SCOPE', PRD, '6.5; 6.6 orders row')],
  },
  // The measured weight or quantity of an order line. PRD 10.4 and G-13 name Super Admin as the role that records it, unlike other
  // order changes (D-0006, D-0311).
  actualWeight: {
    SUPER_ADMIN: [g(['write'], 'ALL', PRD, '10.4 "Super Admin is the responsible role for recording the actual measured weight"; G-13')],
  },
  inventory: {
    SUPER_ADMIN: [
      g(['read', 'decide', 'configure'], 'ALL', PRD, '6.6 inventory row "Configure/approve"'),
      g(
        ['create', 'write'],
        'ALL',
        OWN,
        'Q-04: Super Admin handles all inventory actions (6.6 inventory row); no self-approval still applies',
      ),
    ],
    GENERAL_MANAGER: [
      g(['read', 'create', 'write', 'decide'], 'ALL', PRD, '6.6 inventory row "Create/approve subject to no self-approval"; 6.3'),
    ],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', PRD, '6.6 inventory row')],
  },
  cashCollection: {
    SUPER_ADMIN: [
      g(['read', 'decide'], 'ALL', PRD, '6.6 cash row "Approve"'),
      g(['override'], 'ALL', INF, 'cash correction is not mentioned in the PRD; limited to the one Super Admin'),
      g(
        ['create'],
        'ALL',
        OWN,
        'Q-03 + owner counter-cash ruling (2026-12-08): Super Admin records counter cash received at the farm and it needs no approval (operation flag approvalWaivedFor); the customer in-app confirmation is not waived',
      ),
    ],
    GENERAL_MANAGER: [g(['read', 'decide'], 'ALL', PRD, '6.6 cash row "Approve"; 6.3')],
    ASSISTANT_MANAGER: [
      g(['read'], 'ALL', OWN, 'D-0048 (owner, 2026-12-07): 6.6 "No approval" means may see cash requests, cannot approve'),
    ],
    MARKETING: [
      g(['read'], 'MARKETING_SCOPE', OWN, 'Q-19: Marketing reads cash requests for its own customers in its assigned PINs only (6.5)'),
      g(['create'], 'MARKETING_SCOPE', PRD, '6.6 cash row "Collect and submit request"; 6.5 "collect cash only against an invoice"'),
    ],
  },
  // Counter cash entered by Super Admin is checked against cash banked by Super Admin typing the bank transaction number by hand
  // (owner, 2026-12-08 17:08 IST, OPEN-13). Reading the number follows cashCollection read; only writing it is a separate function.
  cashBankReference: {
    SUPER_ADMIN: [
      g(
        ['write'],
        'ALL',
        OWN,
        'Owner 2026-12-08 17:08 IST (OPEN-13): Super Admin enters the bank transaction number against counter cash by hand; it is a record, not a bank check',
      ),
    ],
  },
  // Resetting another management user's two-step verification (a lost authenticator). Super Admin is the custodian (owner,
  // 2026-12-08 19:08 IST, OPEN-18). General Manager can edit lower roles under managementAccounts, so this is its own function:
  // that way "may edit a lower user" never includes "may remove that user's second factor".
  managementMfaReset: {
    SUPER_ADMIN: [
      g(
        ['write'],
        'ALL',
        OWN,
        "Owner 2026-12-08 19:08 IST (OPEN-18): Super Admin is the custodian who resets a management user's MFA; no per-user grant can add anyone else",
      ),
    ],
  },
  // Requiring two-step verification of an Assistant Manager or Marketing user (PRD 7.2). Its own function, like the reset: General Manager can
  // edit lower users under managementAccounts, and that must never include changing their second-step rule.
  managementMfaRequirement: {
    SUPER_ADMIN: [
      g(
        ['write'],
        'ALL',
        PRD,
        '7.2 "MFA for Assistant Manager and Marketing Team can be enabled by Super Admin"; no per-user grant can add anyone else',
      ),
    ],
  },
  refunds: {
    SUPER_ADMIN: [g(['read', 'decide'], 'ALL', PRD, '6.6 refund row; 13 "Super Admin alone approves and executes"')],
  },
  payments: {
    SUPER_ADMIN: [g(['read', 'decide'], 'ALL', PRD, '6.2 "payment reconciliation"')],
    GENERAL_MANAGER: [g(['read'], 'ALL', INF, '6.3 "view data within the General Manager permission scope"')],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', INF, '6.4 reads what General Manager can see')],
  },
  ledgers: {
    SUPER_ADMIN: [g(['read', 'configure'], 'ALL', PRD, 'G-35 "Super Admin controls transaction posting, opening balances"')],
    GENERAL_MANAGER: [g(['read'], 'ALL', OWN, 'Q-01: no scope limit for General Manager (6.3)')],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', OWN, 'Q-02: Assistant Manager reads what General Manager reads (6.4)')],
    MARKETING: [g(['read'], 'MARKETING_SCOPE', PRD, '6.5 "related customer ledger balances"')],
  },
  // The business's own cash, bank, expense and supplier statements (D-0290). Nobody but the Super Admin is given them: PRD 6 names
  // no other role for the business's money (the customer statements above are a separate function).
  books: {
    SUPER_ADMIN: [
      g(['read', 'configure'], 'ALL', INT, '14.2 "Super Admin manages ... opening balances, supplier historical balance treatment"'),
    ],
  },
  reports: {
    SUPER_ADMIN: [g(['read'], 'ALL', PRD, '6.2 "manage ... reports"')],
    GENERAL_MANAGER: [g(['read'], 'ALL', INF, '6.3 view data within scope')],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', INF, '6.4')],
  },
  dashboard: {
    SUPER_ADMIN: [g(['read'], 'ALL', PRD, '16.1')],
    GENERAL_MANAGER: [g(['read'], 'ALL', OWN, 'Q-01: no scope limit for General Manager; 16.1 "Work Progress"')],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', OWN, 'Q-02: Assistant Manager reads what General Manager reads; 16.1 "Support Team Progress"')],
    MARKETING: [g(['read'], 'MARKETING_SCOPE', PRD, '16.1 "Sales Progress"; 6.5')],
  },
  exports: {
    SUPER_ADMIN: [g(['read', 'create'], 'ALL', PRD, '14 "Financial exports are Excel only, available to Super Admin only"; 16')],
  },
  auditLog: {
    SUPER_ADMIN: [g(['read', 'export'], 'ALL', PRD, '6.6 audit row; 6.2')],
    ASSISTANT_MANAGER: [
      g(
        ['read'],
        'ALL',
        OWN,
        'Q-17: owner changed the 6.6 audit-log cell for Assistant Manager from "No" to "Yes" (read only; export stays Super Admin)',
      ),
    ],
    GENERAL_MANAGER: [
      g(
        ['read'],
        'ALL',
        OWN,
        'Owner parity ruling (2026-12-08): Assistant Manager and General Manager read equal data in every respect, so General Manager reads the audit log like Assistant Manager (Q-17); 6.6 audit row amended. No export',
      ),
    ],
    // Marketing: No.
  },
  tickets: {
    SUPER_ADMIN: [g(['read', 'create', 'write', 'decide'], 'ALL', PRD, '18.2 L3; 6.6 ticket row')],
    GENERAL_MANAGER: [
      g(['read', 'create', 'decide'], 'ALL', PRD, '18.2 "General Manager can reassign tickets"'),
      g(['write'], 'ALL', PRD, '18.2 L2', ['ticketLevelAtMost:2']),
    ],
    ASSISTANT_MANAGER: [
      g(['read', 'create'], 'ALL', PRD, '6.4; 18.1'),
      g(['write'], 'ALL', PRD, '18.2 L1; 6.4 "may re-open tickets"', ['ticketLevelAtMost:1']),
    ],
    MARKETING: [g(['read', 'create'], 'OWN_CREATED', PRD, '6.6 ticket row "Create/view own tickets"')],
  },
  privacyRequests: {
    SUPER_ADMIN: [g(['read', 'decide'], 'ALL', OWN, 'Q-09: Super Admin handles and decides privacy requests (PRD 19)')],
    GENERAL_MANAGER: [g(['read'], 'ALL', OWN, 'Q-09: General Manager reads privacy requests')],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', OWN, 'Q-09: Assistant Manager reads privacy requests')],
  },
  grievances: {
    SUPER_ADMIN: [g(['read', 'write'], 'ALL', OWN, 'Q-09: Super Admin handles and decides grievances (PRD 19)')],
    GENERAL_MANAGER: [g(['read', 'write'], 'ALL', OWN, 'Q-09: General Manager reads and handles grievances')],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', OWN, 'Q-09: Assistant Manager reads grievances')],
  },
  invoices: {
    SUPER_ADMIN: [g(['create'], 'ALL', OWN, 'Q-12: only Super Admin may upload invoice files; nobody else is an uploader')],
  },
  settings: {
    SUPER_ADMIN: [
      g(['read', 'write'], 'ALL', PRD, '6.2 "Configure advance-order and same-day settings, ticket workflow/SLA and campaign parameters"'),
    ],
    // PRD 6.6: low-stock thresholds are Super Admin or General Manager. The engine grants the whole settings function, so the service
    // lets General Manager reach only the keys that list General Manager (today only LOW_STOCK_THRESHOLD).
    GENERAL_MANAGER: [g(['read', 'write'], 'ALL', PRD, '6.6 settings table "Low-stock/reorder thresholds: Super Admin / General Manager"')],
    // Owner rule (2026-12-08): Assistant Manager reads what General Manager reads. The service still shows Assistant Manager no key.
    ASSISTANT_MANAGER: [
      g(['read'], 'ALL', OWN, 'Q-02: Assistant Manager reads what General Manager reads (6.4); the service lists no key for this role'),
    ],
  },
  notificationConfig: {
    SUPER_ADMIN: [
      g(['read', 'write'], 'ALL', PRD, '17 "Super Admin manages providers, sender details, templates, and event-to-role routing"'),
    ],
  },
  providerConfig: {
    SUPER_ADMIN: [g(['write'], 'ALL', PRD, '17 "Super Admin manages providers"; Blueprint re-authentication list: key management')],
  },
  imports: {
    SUPER_ADMIN: [
      g(
        ['read', 'create', 'write'],
        'ALL',
        INF,
        'PRD requires CSV/Excel import and Super Admin validation of templates (19; Appendix B item 11) but names no other role',
      ),
    ],
  },
});

// Upload purposes (FileUploadIntentRequest.purpose) -> the function whose `create` level the uploader must hold.
// A purpose absent from this map is denied for management users (PURPOSE_UNMAPPED).
export const UPLOAD_PURPOSE_FUNCTIONS = Object.freeze({
  PRODUCT_IMAGE: ['catalogue'],
  AD_BANNER: ['advertisements'],
  BRAND_LOGO: ['settings'], // General Manager may send the file; only the Super Admin can make it the logo
  PROFILE_IMAGE: ['endUsers', 'onboardingDrafts', 'managementAccounts'],
  TICKET_ATTACHMENT: ['tickets'],
  IMPORT_FILE: ['imports'],
  STOCK_EVIDENCE: ['inventory'], // PRD 11.4: whoever may ask for an adjustment may photograph what it is about
  CASH_EVIDENCE: ['cashCollection'], // PRD 13.3: whoever records a cash collection
  INVOICE: ['invoices'], // Q-12: Super Admin only
});

// Ticket level ceiling is encoded in the `ticketLevelAtMost:N` conditions above (PRD 18.2: L1 AM, L2 GM, L3 SA).

// Levels that can never be added by a per-user grant, and the only roles allowed to hold them.
// `fn: '*'` applies to every function. A grant that would violate this is ignored (never widens access).
export const NON_GRANTABLE = Object.freeze([
  {
    fn: 'basePrice',
    levels: ['create', 'write'],
    onlyRoles: ['SUPER_ADMIN', 'GENERAL_MANAGER'],
    src: '6.3, 6.6, 10.1 as amended 2026-12-08 (Q-02): only Super Admin and General Manager create or edit base prices; no per-user grant can add anyone else',
  },
  {
    fn: 'basePrice',
    levels: ['decide'],
    onlyRoles: ['SUPER_ADMIN', 'GENERAL_MANAGER'],
    src: 'Owner 2026-12-08 16:29 IST (D-0073): only Super Admin and General Manager publish base prices; no per-user grant can add anyone else',
  },
  {
    fn: 'actualWeight',
    levels: ['create', 'write', 'decide', 'override'],
    onlyRoles: ['SUPER_ADMIN'],
    src: '10.4, G-13: only Super Admin records the actual measured weight; no per-user grant can add anyone else (D-0006, D-0311)',
  },
  {
    fn: 'cashBankReference',
    levels: ['create', 'write', 'decide', 'override'],
    onlyRoles: ['SUPER_ADMIN'],
    src: 'Owner 2026-12-08 (OPEN-13): only Super Admin enters the bank transaction number against counter cash; no per-user grant can add anyone else',
  },
  {
    fn: 'managementMfaReset',
    levels: ['create', 'write', 'decide', 'override'],
    onlyRoles: ['SUPER_ADMIN'],
    src: "Owner 2026-12-08 19:08 IST (OPEN-18): only Super Admin resets a management user's MFA; no per-user grant can add anyone else",
  },
  {
    fn: 'managementMfaRequirement',
    levels: ['create', 'write', 'decide', 'override'],
    onlyRoles: ['SUPER_ADMIN'],
    src: "PRD 7.2: only Super Admin switches a management user's two-step verification on or off; no per-user grant can add anyone else",
  },
  {
    fn: 'refunds',
    levels: ['read', 'create', 'decide'],
    onlyRoles: ['SUPER_ADMIN'],
    src: '13 "Super Admin alone approves and executes customer refunds"',
  },
  { fn: 'exports', levels: ['read', 'create'], onlyRoles: ['SUPER_ADMIN'], src: '14; 16 financial exports "Super Admin only"' },
  {
    fn: 'auditLog',
    levels: ['create', 'write', 'decide', 'override', 'delete'],
    onlyRoles: [],
    src: '6.2/7.6 nobody, including Super Admin, edits or deletes audit logs',
  },
  { fn: '*', levels: ['delete'], onlyRoles: ['SUPER_ADMIN'], src: '6.3 General Manager "except delete operations"; 6.6 delete rows' },
  { fn: '*', levels: ['configure'], onlyRoles: ['SUPER_ADMIN'], src: '6.6 "Configure" and G-35 are Super Admin controls' },
]);

// Functions in which the Marketing intersection predicate is evaluated (record must carry onboardedBy + pins).
export const MARKETING_SCOPED_FUNCTIONS = Object.freeze(
  Object.entries(POLICY)
    .filter(([, byRole]) => (byRole.MARKETING || []).some((x) => x.scope === 'MARKETING_SCOPE'))
    .map(([fn]) => fn),
);
