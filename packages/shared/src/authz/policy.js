// Role policy for the four management roles. This is the authority for management authorisation (D-0011):
// the OpenAPI `x-required-roles` lists are informational and are checked against this table by tests.
//
// Every grant carries a `basis` so the owner can review what was stated and what was filled in:
//   PRD              stated in PRD v2.0 (section in `src`)
//   PRD-INTERPRETED  stated, but a word needed a reading (e.g. "within scope", "permitted users"); reading in `src`
//   INFERRED         not stated in the PRD; added because the operation would otherwise be unusable, or copied
//                    from PRD 6.4 ("Assistant Manager has read access to everything General Manager can see").
//                    Every INFERRED grant is listed in docs/AUTHZ_POLICY_REVIEW.md for owner confirmation.
// An omitted (function, role) pair is a DENY. There are no implicit wildcards.

const g = (levels, scope, basis, src, when) => Object.freeze({ levels, scope, basis, src, ...(when ? { when } : {}) });
const PRD = 'PRD';
const INT = 'PRD-INTERPRETED';
const INF = 'INFERRED';

export const POLICY = Object.freeze({
  managementAccounts: {
    SUPER_ADMIN: [g(['read', 'create', 'write', 'delete'], 'ALL', PRD, '6.2; 6.6 row 1')],
    GENERAL_MANAGER: [
      g(['read'], 'ALL', PRD, '6.6 row 1'),
      g(
        ['create', 'write'],
        'ALL',
        INT,
        '6.3; 6.6 row 1 "create users below GM; edit permitted users" read as: target role must be below General Manager',
        ['targetBelowActor'],
      ),
    ],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', PRD, '6.6 row 1')],
  },
  endUsers: {
    SUPER_ADMIN: [g(['read', 'create', 'write'], 'ALL', PRD, '6.6 row 2')],
    GENERAL_MANAGER: [
      g(['read', 'create', 'write'], 'ALL', INT, '6.6 row 2 "within scope": no narrower scope is defined anywhere, read as ALL'),
    ],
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
    SUPER_ADMIN: [g(['read', 'create', 'write'], 'ALL', PRD, '6.6 area/PIN row; 8')],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', PRD, '6.6 area/PIN row')],
  },
  pinAssignments: {
    SUPER_ADMIN: [g(['create', 'write'], 'ALL', INT, '6.5 "cannot modify area master records"; Super Admin alone edits Area/PIN master')],
  },
  catalogue: {
    SUPER_ADMIN: [g(['read', 'create', 'write', 'delete'], 'ALL', PRD, '6.6 catalogue row')],
    GENERAL_MANAGER: [g(['read', 'create', 'write'], 'ALL', PRD, '6.6 catalogue row; price is the separate basePrice function')],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', PRD, '6.6 catalogue row')],
  },
  basePrice: {
    SUPER_ADMIN: [g(['read', 'create', 'write'], 'ALL', PRD, '6.6 base price row; 6.3 exclusive pricing rule')],
    GENERAL_MANAGER: [
      g(
        ['read'],
        'ALL',
        INF,
        '6.6 gives General Manager "No" for create/edit only; 6.4 lets Assistant Manager read whatever General Manager can see and the Assistant Manager cell is Read-only',
      ),
    ],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', PRD, '6.6 base price row')],
  },
  coupons: {
    SUPER_ADMIN: [g(['read', 'create', 'write', 'delete'], 'ALL', PRD, '6.6 coupons row')],
    GENERAL_MANAGER: [g(['read', 'create', 'write'], 'ALL', PRD, '6.6 coupons row; 6.3')],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', PRD, '6.6 coupons row')],
    MARKETING: [
      g(['read'], 'ALL', INF, '6.6 "assign/use GM-created offer only": the offer must be readable to be picked', ['gmCreatedOffer']),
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
      g(['create'], 'MARKETING_SCOPE', PRD, '6.5; 6.6 coupons row "assign GM-created offer only"', ['gmCreatedOffer']),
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
      g(['read', 'create', 'write'], 'ALL', INT, '6.6 "Edit all CMS content" read as including draft, publish and restore'),
    ],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', PRD, '6.6 CMS row')],
  },
  orders: {
    SUPER_ADMIN: [g(['read', 'write', 'decide'], 'ALL', PRD, '6.6 orders row')],
    GENERAL_MANAGER: [g(['read', 'write', 'decide'], 'ALL', PRD, '6.6 orders row; 6.3')],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', PRD, '6.6 orders row')],
    MARKETING: [g(['read'], 'MARKETING_SCOPE', PRD, '6.5; 6.6 orders row')],
  },
  inventory: {
    SUPER_ADMIN: [
      g(['read', 'decide', 'configure'], 'ALL', PRD, '6.6 inventory row "Configure/approve"'),
      g(
        ['create', 'write'],
        'ALL',
        INF,
        '6.6 gives Super Admin "Configure/approve" and General Manager "Create/approve"; Super Admin must be able to post stock to configure it (stock-count submit is a write)',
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
    ],
    GENERAL_MANAGER: [g(['read', 'decide'], 'ALL', PRD, '6.6 cash row "Approve"; 6.3')],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', INT, '6.6 "No approval" read as may see requests but not approve (owner-confirmed, D-0048)')],
    MARKETING: [
      g(['read'], 'MARKETING_SCOPE', INT, '6.5 own customers; 6.6 cash row'),
      g(['create'], 'MARKETING_SCOPE', PRD, '6.6 cash row "Collect and submit request"; 6.5 "collect cash only against an invoice"'),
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
    GENERAL_MANAGER: [g(['read'], 'ALL', INT, '6.3 view data within scope')],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', INT, '6.4')],
    MARKETING: [g(['read'], 'MARKETING_SCOPE', PRD, '6.5 "related customer ledger balances"')],
  },
  reports: {
    SUPER_ADMIN: [g(['read'], 'ALL', PRD, '6.2 "manage ... reports"')],
    GENERAL_MANAGER: [g(['read'], 'ALL', INF, '6.3 view data within scope')],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', INF, '6.4')],
  },
  dashboard: {
    SUPER_ADMIN: [g(['read'], 'ALL', PRD, '16.1')],
    GENERAL_MANAGER: [g(['read'], 'ALL', INT, '16.1 "Work Progress"; scope not further defined, read as ALL')],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', INT, '16.1 "Support Team Progress"; scope not further defined, read as ALL')],
    MARKETING: [g(['read'], 'MARKETING_SCOPE', PRD, '16.1 "Sales Progress"; 6.5')],
  },
  exports: {
    SUPER_ADMIN: [g(['read', 'create'], 'ALL', PRD, '14 "Financial exports are Excel only, available to Super Admin only"; 16')],
  },
  auditLog: {
    SUPER_ADMIN: [g(['read', 'export'], 'ALL', PRD, '6.6 audit row; 6.2')],
    // General Manager: "No unless explicitly granted" -> no default grant. Assistant Manager / Marketing: No.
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
    SUPER_ADMIN: [
      g(
        ['read', 'decide'],
        'ALL',
        INF,
        'PRD 19 requires an access/correction/erasure route but names no handling role; limited to Super Admin',
      ),
    ],
    GENERAL_MANAGER: [g(['read'], 'ALL', INF, 'read-only visibility')],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', INF, '6.4')],
  },
  grievances: {
    SUPER_ADMIN: [g(['read', 'write'], 'ALL', INF, 'PRD 19 requires a grievance/contact route but names no handling role')],
    GENERAL_MANAGER: [g(['read', 'write'], 'ALL', INF, '6.3 "handle tickets"; grievances treated like tickets')],
    ASSISTANT_MANAGER: [g(['read'], 'ALL', INF, '6.4')],
  },
  settings: {
    SUPER_ADMIN: [
      g(['read', 'write'], 'ALL', PRD, '6.2 "Configure advance-order and same-day settings, ticket workflow/SLA and campaign parameters"'),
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
  PROFILE_IMAGE: ['endUsers', 'onboardingDrafts', 'managementAccounts'],
  TICKET_ATTACHMENT: ['tickets'],
  IMPORT_FILE: ['imports'],
  // INVOICE: deliberately unmapped. No role is named as the uploader of an invoice file; owner decision needed.
});

// Ticket level ceiling is encoded in the `ticketLevelAtMost:N` conditions above (PRD 18.2: L1 AM, L2 GM, L3 SA).

// Levels that can never be added by a per-user grant, and the only roles allowed to hold them.
// `fn: '*'` applies to every function. A grant that would violate this is ignored (never widens access).
export const NON_GRANTABLE = Object.freeze([
  {
    fn: 'basePrice',
    levels: ['create', 'write', 'decide'],
    onlyRoles: ['SUPER_ADMIN'],
    src: '6.3 exclusive pricing rule; CLAUDE.md "Super Admin alone edits base prices"',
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
