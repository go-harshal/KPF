import test from 'node:test';
import assert from 'node:assert/strict';
import { authz } from '../src/index.js';

const {
  createAuthorizer,
  POLICY,
  UPLOAD_PURPOSE_FUNCTIONS,
  OPERATIONS,
  ROLES,
  LEVELS,
  SCOPES,
  NON_GRANTABLE,
  CUSTOMER_STATUS_ACCESS,
  LEVEL_IMPLIES,
} = authz;

// 300 s is a TEST value only. Production must supply a configured value (D-0055).
const STEP_UP = 300; // standard window used by the tests (the owner default is 86400 s)
const CRITICAL = 120; // critical window used by the tests (default 900 s)
const NOW = 1_800_000_000_000;
const az = createAuthorizer({ stepUpMaxAgeSeconds: STEP_UP, criticalStepUpMaxAgeSeconds: CRITICAL, clock: () => NOW });

const mgmt = (role, extra = {}) => ({
  kind: 'management',
  id: `u-${role}`,
  role,
  status: 'active',
  mfaVerified: true,
  recentAuthAt: NOW - 10_000,
  assignedPins: ['452001', '452002'],
  ...extra,
});
const SA = mgmt('SUPER_ADMIN'),
  GM = mgmt('GENERAL_MANAGER'),
  AM = mgmt('ASSISTANT_MANAGER'),
  MK = mgmt('MARKETING');
const customer = (status = 'ACTIVE', id = 'c-1') => ({ kind: 'customer', id, status });
const ok = (d, msg) => assert.equal(d.allow, true, `${msg ?? ''} ${d.code} ${d.reason ?? ''}`);
const no = (d, code, msg) => {
  assert.equal(d.allow, false, `${msg ?? ''} expected deny`);
  if (code) assert.equal(d.code, code, `${msg ?? ''} ${d.reason}`);
};
const inScope = { onboardedBy: 'u-MARKETING', pins: ['452001'] };

test('createAuthorizer refuses to run without a configured step-up window (no invented default)', () => {
  assert.throws(() => createAuthorizer({}), /stepUpMaxAgeSeconds/);
  assert.throws(() => createAuthorizer({ stepUpMaxAgeSeconds: 0 }), /stepUpMaxAgeSeconds/);
  assert.throws(() => createAuthorizer({ stepUpMaxAgeSeconds: 1.5 }), /stepUpMaxAgeSeconds/);
  // the critical window has no default either, and may not be longer than the standard one (D-0066)
  assert.throws(() => createAuthorizer({ stepUpMaxAgeSeconds: 300 }), /criticalStepUpMaxAgeSeconds/);
  assert.throws(() => createAuthorizer({ stepUpMaxAgeSeconds: 300, criticalStepUpMaxAgeSeconds: 301 }), /criticalStepUpMaxAgeSeconds/);
  assert.throws(() => createAuthorizer({ stepUpMaxAgeSeconds: 300, criticalStepUpMaxAgeSeconds: 0 }), /criticalStepUpMaxAgeSeconds/);
  assert.doesNotThrow(() => createAuthorizer({ stepUpMaxAgeSeconds: 300, criticalStepUpMaxAgeSeconds: 300 }));
});

test('deny by default: unknown, deprecated, anonymous and wrong principal', () => {
  no(az.authorize(SA, 'not_an_operation'), 'UNKNOWN_OPERATION');
  no(az.authorize(SA, 'post_admin_onboarding_drafts_id_submit'), 'DEPRECATED_OPERATION');
  no(az.authorize(undefined, 'get_admin_orders'), 'UNAUTHENTICATED');
  assert.equal(az.authorize(null, 'get_admin_orders').status, 401);
  no(az.authorize({ kind: 'anonymous' }, 'get_orders'), 'UNAUTHENTICATED');
  no(az.authorize(customer(), 'get_admin_orders'), 'WRONG_PRINCIPAL');
  no(az.authorize(SA, 'get_orders'), 'WRONG_PRINCIPAL');
  no(az.authorize({ kind: 'something-else', id: 'x' }, 'get_admin_orders'), 'WRONG_PRINCIPAL');
  ok(az.authorize(undefined, 'post_auth_login'));
  ok(az.authorize(undefined, 'get_health'));
  assert.equal(az.authorize(undefined, 'post_webhooks_razorpay').authn, 'webhook-signature');
});

test('management session gates: inactive account, MFA, step-up', () => {
  no(az.authorize({ ...SA, status: 'deactivated' }, 'get_admin_orders'), 'ACCOUNT_INACTIVE');
  no(az.authorize({ ...GM, mfaVerified: false }, 'get_admin_orders'), 'MFA_REQUIRED'); // PRD 7.2 mandatory for SA and GM
  no(az.authorize({ ...SA, mfaVerified: undefined }, 'get_admin_orders'), 'MFA_REQUIRED');
  ok(az.authorize({ ...AM, mfaVerified: false }, 'get_admin_orders')); // optional for AM/MK unless Super Admin enabled it
  no(az.authorize({ ...AM, mfaRequired: true, mfaVerified: false }, 'get_admin_orders'), 'MFA_REQUIRED');
  ok(az.authorize({ ...GM, mfaVerified: false }, 'get_me'), 'identity is reachable before MFA');
  ok(az.authorize({ ...GM, mfaVerified: false }, 'post_auth_admin_mfa_enrol'));
  no(az.authorize({ ...GM, mfaVerified: false }, 'get_admin_ledgers'), 'MFA_REQUIRED');

  const refundCtx = {};
  ok(az.authorize(SA, 'post_admin_refunds', refundCtx));
  no(az.authorize({ ...SA, recentAuthAt: undefined }, 'post_admin_refunds'), 'STEP_UP_REQUIRED');
  no(az.authorize({ ...SA, recentAuthAt: NOW - (CRITICAL + 1) * 1000 }, 'post_admin_refunds'), 'STEP_UP_REQUIRED');
  no(az.authorize({ ...SA, recentAuthAt: NOW + 60_000 }, 'post_admin_refunds'), 'STEP_UP_REQUIRED'); // clock in the future is not "recent"
  ok(az.authorize({ ...SA, recentAuthAt: NOW - CRITICAL * 1000 }, 'post_admin_refunds'));
  no(az.authorize({ ...SA, recentAuthAt: undefined }, 'get_admin_orders', { sensitive: true }), 'STEP_UP_REQUIRED');
});

test('re-authentication tiers (Q-13, D-0066): critical actions use the short window, standard ones the long window, sensitive calls are critical', () => {
  const between = { ...SA, recentAuthAt: NOW - (CRITICAL + 30) * 1000 }; // older than critical, newer than standard
  const stale = { ...SA, recentAuthAt: NOW - (STEP_UP + 30) * 1000 }; // older than both
  const critical = Object.entries(OPERATIONS).filter(([, o]) => o.kind === 'management' && o.stepUp === 'critical');
  assert.ok(critical.length >= 15, 'the critical list should not silently shrink');
  for (const [id, o] of critical) {
    const ctx = o.approval ? { resource: { createdBy: 'someone-else' } } : { resource: {} };
    const d = az.authorize(between, id, ctx);
    assert.equal(d.code, 'STEP_UP_REQUIRED', `${id} must refuse an authentication older than the critical window`);
    assert.equal(d.stepUpTier, 'critical', id);
  }
  // standard tier: the long window still applies
  ok(az.authorize(between, 'post_admin_onboarding_id_override_approve', { resource: { createdBy: 'someone-else' } }));
  const d = az.authorize(stale, 'post_admin_onboarding_id_override_approve', { resource: { createdBy: 'someone-else' } });
  assert.equal(d.code, 'STEP_UP_REQUIRED');
  assert.equal(d.stepUpTier, 'standard');
  // a permission change flagged sensitive is critical even on an ordinary read operation
  assert.equal(az.authorize(between, 'get_admin_orders', { sensitive: true }).code, 'STEP_UP_REQUIRED');
  assert.equal(
    az.canGrant(between, { id: 'u-gm', role: 'GENERAL_MANAGER' }, { fn: 'auditLog', level: 'read', scope: 'ALL' }).code,
    'STEP_UP_REQUIRED',
  );
  // every delete-level, export and money-out operation is critical
  for (const [id, o] of Object.entries(OPERATIONS)) {
    if (o.kind !== 'management') continue;
    if (o.level === 'delete' || o.level === 'export' || id === 'post_admin_refunds' || id === 'post_admin_exports')
      assert.equal(o.stepUp, 'critical', `${id} should be critical`);
  }
});

// ---- PRD 6.6 matrix, row by row -------------------------------------------------------------------------------
test('6.6 management accounts', () => {
  ok(az.authorize(SA, 'post_admin_users', { target: { role: 'GENERAL_MANAGER' } }));
  ok(az.authorize(SA, 'post_admin_users_id_delete', { resource: { role: 'MARKETING' } }));
  ok(az.authorize(GM, 'post_admin_users', { target: { role: 'ASSISTANT_MANAGER' } }));
  no(az.authorize(GM, 'post_admin_users', { target: { role: 'GENERAL_MANAGER' } }), 'CONDITION_FAILED');
  no(az.authorize(GM, 'post_admin_users', { target: { role: 'SUPER_ADMIN' } }), 'CONDITION_FAILED');
  no(az.authorize(GM, 'post_admin_users'), 'CONDITION_FAILED'); // target role unknown -> fail closed
  ok(az.authorize(GM, 'patch_admin_users_id', { resource: { role: 'MARKETING' }, target: { role: 'MARKETING' } }));
  no(
    az.authorize(GM, 'patch_admin_users_id', { resource: { role: 'MARKETING' }, target: { role: 'GENERAL_MANAGER' } }),
    'CONDITION_FAILED',
  ); // cannot promote to GM
  no(az.authorize(GM, 'post_admin_users_id_delete', { resource: { role: 'MARKETING' } }), 'NO_GRANT');
  ok(az.authorize(AM, 'get_admin_users'));
  no(az.authorize(AM, 'post_admin_users', { target: { role: 'MARKETING' } }), 'NO_GRANT');
  no(az.authorize(MK, 'get_admin_users'), 'NO_GRANT');
});

test('6.6 end users, onboarding drafts and onboarding approval', () => {
  ok(az.authorize(SA, 'patch_admin_customers_id'));
  ok(az.authorize(GM, 'patch_admin_customers_id'));
  no(az.authorize(AM, 'patch_admin_customers_id'), 'NO_GRANT');
  no(az.authorize(MK, 'patch_admin_customers_id'), 'NO_GRANT');
  // Marketing: own customers AND assigned PINs
  const list = az.authorize(MK, 'get_admin_customers');
  ok(list);
  assert.deepEqual(list.filter, [[{ kind: 'marketingScope', onboardedBy: 'u-MARKETING', pins: ['452001', '452002'] }]]);
  ok(az.authorize(MK, 'get_admin_customers_id', { resource: inScope }));
  no(az.authorize(MK, 'get_admin_customers_id', { resource: { onboardedBy: 'someone-else', pins: ['452001'] } }), 'SCOPE_DENIED');
  no(az.authorize(MK, 'get_admin_customers_id', { resource: { onboardedBy: 'u-MARKETING', pins: ['999999'] } }), 'SCOPE_DENIED');
  no(az.authorize(MK, 'get_admin_customers_id', { resource: { onboardedBy: 'u-MARKETING', pins: [] } }), 'SCOPE_DENIED');
  no(az.authorize(MK, 'get_admin_customers_id'), 'RESOURCE_REQUIRED');
  no(az.authorize({ ...MK, assignedPins: [] }, 'get_admin_customers_id', { resource: inScope }), 'SCOPE_DENIED');
  no(az.authorize({ ...MK, assignedPins: undefined }, 'get_admin_customers_id', { resource: inScope }), 'SCOPE_DENIED');
  // draft: create/save, edit only while DRAFT, never after submit
  ok(az.authorize(MK, 'post_admin_onboarding_drafts', { scopeRecord: inScope }));
  no(az.authorize(MK, 'post_admin_onboarding_drafts', { scopeRecord: { onboardedBy: 'u-MARKETING', pins: ['999999'] } }), 'SCOPE_DENIED');
  no(az.authorize(MK, 'post_admin_onboarding_drafts'), 'SCOPE_DENIED');
  ok(az.authorize(MK, 'patch_admin_onboarding_drafts_id', { resource: { ...inScope, status: 'DRAFT' } }));
  no(az.authorize(MK, 'patch_admin_onboarding_drafts_id', { resource: { ...inScope, status: 'PENDING_APPROVAL' } }), 'CONDITION_FAILED');
  no(
    az.authorize(MK, 'patch_admin_onboarding_drafts_id', { resource: { onboardedBy: 'other', pins: ['452001'], status: 'DRAFT' } }),
    'SCOPE_DENIED',
  );
  // approval
  ok(az.authorize(SA, 'post_admin_onboarding_id_approve', { resource: { createdBy: 'u-MARKETING' } }));
  ok(az.authorize(GM, 'post_admin_onboarding_id_approve', { resource: { createdBy: 'u-MARKETING' } }));
  ok(az.authorize(GM, 'post_admin_onboarding_id_reject', { resource: { createdBy: 'u-MARKETING' } }));
  ok(az.authorize(SA, 'post_admin_onboarding_id_override_approve', { resource: { createdBy: 'u-MARKETING' } }));
  no(az.authorize(GM, 'post_admin_onboarding_id_override_approve', { resource: { createdBy: 'u-MARKETING' } }), 'NO_GRANT');
  no(az.authorize(AM, 'post_admin_onboarding_id_approve', { resource: { createdBy: 'x' } }), 'NO_GRANT');
  no(az.authorize(MK, 'post_admin_onboarding_id_approve', { resource: { createdBy: 'x' } }), 'NO_GRANT');
  no(az.authorize(GM, 'post_admin_onboarding_id_approve', { resource: { createdBy: 'u-GENERAL_MANAGER' } }), 'SELF_APPROVAL');
  no(az.authorize(GM, 'post_admin_onboarding_id_approve'), 'RESOURCE_REQUIRED');
});

test('base prices (Q-02, D-0073): Super Admin and General Manager create, edit and publish; nobody else can hold or be granted any of it', () => {
  ok(az.authorize(SA, 'post_admin_pricing_rules'));
  ok(az.authorize(SA, 'post_admin_pricing_rules_id_publish', { resource: { createdBy: 'someone-else' } }));
  ok(az.authorize(SA, 'post_admin_pricing_rules_id_publish', { resource: { createdBy: SA.id } })); // no maker-checker flag: Super Admin may publish its own draft
  ok(az.authorize(GM, 'post_admin_pricing_rules'));
  ok(az.authorize(GM, 'patch_admin_pricing_rules_id', { resource: {} }));
  ok(az.authorize(GM, 'post_admin_pricing_classes'));
  ok(az.authorize(GM, 'get_admin_pricing_history'));
  ok(az.authorize(GM, 'post_admin_pricing_rules_id_publish', { resource: {} })); // owner 2026-12-08 16:29 IST: General Manager publishes too (D-0073)
  ok(az.authorize(GM, 'post_admin_pricing_rules_id_publish', { resource: { createdBy: GM.id } })); // no maker-checker: the owner chose it, SEC-038
  no(az.authorize(AM, 'post_admin_pricing_rules_id_publish', { resource: {} }), 'NO_GRANT');
  no(az.authorize(MK, 'post_admin_pricing_rules_id_publish', { resource: {} }), 'NO_GRANT');
  no(
    az.authorize({ ...GM, recentAuthAt: NOW - (CRITICAL + 30) * 1000 }, 'post_admin_pricing_rules_id_publish', { resource: {} }),
    'STEP_UP_REQUIRED',
  ); // critical tier applies to General Manager too
  no(az.authorize(AM, 'post_admin_pricing_rules'), 'NO_GRANT');
  no(az.authorize(AM, 'patch_admin_pricing_rules_id', { resource: {} }), 'NO_GRANT');
  no(az.authorize(MK, 'get_admin_pricing_rules'), 'NO_GRANT');
  ok(az.authorize(AM, 'get_admin_pricing_rules'));
  const withGrant = {
    ...AM,
    grants: [
      { fn: 'basePrice', level: 'write', scope: 'ALL' },
      { fn: 'basePrice', level: 'create', scope: 'ALL' },
      { fn: 'basePrice', level: 'decide', scope: 'ALL' },
    ],
  };
  no(az.authorize(withGrant, 'post_admin_pricing_rules'), 'NO_GRANT'); // per-user grants cannot widen base-price editing
  no(az.authorize(withGrant, 'post_admin_pricing_rules_id_publish', { resource: {} }), 'NO_GRANT');
  const mkGrantsPublish = { ...MK, grants: [{ fn: 'basePrice', level: 'decide', scope: 'ALL' }] };
  no(az.authorize(mkGrantsPublish, 'post_admin_pricing_rules_id_publish', { resource: {} }), 'NO_GRANT');
  assert.equal(az.authorize(withGrant, 'get_admin_orders').allow, true);
  // price publication needs fresh authentication (Blueprint 7.x)
  no(az.authorize({ ...SA, recentAuthAt: NOW - 3_600_000 }, 'post_admin_pricing_rules_id_publish', { resource: {} }), 'STEP_UP_REQUIRED');
});

test('6.6 catalogue, coupons, advertisements, CMS, area/PIN', () => {
  ok(az.authorize(GM, 'post_admin_catalogue_products'));
  ok(az.authorize(GM, 'post_admin_catalogue_products_id_publish', { resource: {} }));
  no(az.authorize(GM, 'post_admin_catalogue_products_id_archive', { resource: {} }), 'NO_GRANT'); // GM has no delete operations
  ok(az.authorize(SA, 'post_admin_catalogue_products_id_archive', { resource: {} }));
  // Q-05, Q-13: archive is the delete operation, Super Admin only, and needs recent re-authentication
  no(
    az.authorize({ ...SA, recentAuthAt: NOW - (STEP_UP + 1) * 1000 }, 'post_admin_catalogue_products_id_archive', { resource: {} }),
    'STEP_UP_REQUIRED',
  );
  no(az.authorize({ ...SA, recentAuthAt: undefined }, 'post_admin_catalogue_categories_id_archive', { resource: {} }), 'STEP_UP_REQUIRED');
  no(az.authorize(AM, 'post_admin_catalogue_products'), 'NO_GRANT');
  ok(az.authorize(AM, 'get_admin_catalogue_products'));
  no(az.authorize(MK, 'get_admin_catalogue_products'), 'NO_GRANT');
  // Waiting changes and earlier versions (D-0275): the writers discard, every reader sees history, only the Super Admin restores.
  for (const kind of ['products', 'categories']) {
    ok(az.authorize(GM, `post_admin_catalogue_${kind}_id_discard`, { resource: {} }));
    no(az.authorize(AM, `post_admin_catalogue_${kind}_id_discard`, { resource: {} }), 'NO_GRANT');
    ok(az.authorize(AM, `get_admin_catalogue_${kind}_id_history`, { resource: {} }));
    no(az.authorize(MK, `get_admin_catalogue_${kind}_id_history`, { resource: {} }), 'NO_GRANT');
    ok(az.authorize(SA, `post_admin_catalogue_${kind}_id_restore`, { resource: {} }));
    no(az.authorize(GM, `post_admin_catalogue_${kind}_id_restore`, { resource: {} }), 'NO_GRANT');
  }

  ok(az.authorize(GM, 'post_admin_coupons'));
  no(az.authorize(MK, 'post_admin_coupons'), 'NO_GRANT');
  no(az.authorize(MK, 'patch_admin_coupons_id', { resource: { createdByRole: 'GENERAL_MANAGER' } }), 'NO_GRANT');
  const offers = az.authorize(MK, 'get_admin_coupons');
  ok(offers);
  assert.deepEqual(offers.filter, [[{ kind: 'field', field: 'createdByRole', in: ['SUPER_ADMIN', 'GENERAL_MANAGER'] }]]); // Q-15
  const gmOffer = { createdByRole: 'GENERAL_MANAGER' };
  ok(az.authorize(MK, 'post_admin_coupons_id_assign', { resource: gmOffer, scopeRecord: inScope }));
  ok(az.authorize(MK, 'post_admin_coupons_id_assign', { resource: { createdByRole: 'SUPER_ADMIN' }, scopeRecord: inScope })); // Q-15
  for (const createdByRole of ['MARKETING', 'ASSISTANT_MANAGER', undefined, 'super_admin'])
    no(
      az.authorize(MK, 'post_admin_coupons_id_assign', { resource: { createdByRole }, scopeRecord: inScope }),
      'CONDITION_FAILED',
      String(createdByRole),
    );
  no(
    az.authorize(MK, 'post_admin_coupons_id_assign', { resource: gmOffer, scopeRecord: { onboardedBy: 'u-MARKETING', pins: ['999999'] } }),
    'SCOPE_DENIED',
  );
  no(az.authorize(MK, 'post_admin_coupons_id_assign', { resource: gmOffer }), 'SCOPE_DENIED');
  no(az.authorize(MK, 'post_admin_coupons_id_assignments_assignmentId_revoke', { resource: {} }), 'NO_GRANT');
  ok(az.authorize(GM, 'post_admin_coupons_id_assignments_assignmentId_revoke', { resource: {} }));

  ok(az.authorize(GM, 'post_admin_ads'));
  ok(az.authorize(GM, 'post_admin_ads_id_pause', { resource: {} }));
  no(az.authorize(GM, 'post_admin_ads_id_archive', { resource: {} }), 'NO_GRANT');
  ok(az.authorize(SA, 'post_admin_ads_id_archive', { resource: {} }));
  no(az.authorize(MK, 'get_admin_ads'), 'NO_GRANT');

  ok(az.authorize(GM, 'post_admin_cms_key_publish', { resource: {} }));
  no(az.authorize(AM, 'post_admin_cms_key_draft', { resource: {} }), 'NO_GRANT');
  ok(az.authorize(AM, 'get_admin_cms_key_versions'));

  ok(az.authorize(SA, 'post_admin_geo_nodes'));
  no(az.authorize(GM, 'post_admin_geo_nodes'), 'NO_GRANT');
  ok(az.authorize(GM, 'get_admin_geo_nodes')); // equal read data for General Manager and Assistant Manager (2026-12-08)
  ok(az.authorize(AM, 'get_admin_geo_nodes'));
  no(az.authorize(MK, 'post_admin_marketing_pin_assignments'), 'NO_GRANT');
  no(az.authorize(GM, 'patch_admin_marketing_pin_assignments_id', { resource: {} }), 'NO_GRANT');
});

test('6.6 orders and inventory (including no self-approval)', () => {
  ok(az.authorize(GM, 'post_admin_orders_id_approve', { resource: { createdBy: 'c-9' } }));
  ok(az.authorize(SA, 'post_admin_orders_id_processing', { resource: { createdBy: 'c-9' } }));
  no(az.authorize(AM, 'post_admin_orders_id_approve', { resource: { createdBy: 'c-9' } }), 'NO_GRANT');
  ok(az.authorize(AM, 'get_admin_orders'));
  no(az.authorize(AM, 'post_admin_orders_id_hold', { resource: {} }), 'NO_GRANT');
  const ol = az.authorize(MK, 'get_admin_orders');
  assert.equal(ol.filter[0][0].kind, 'marketingScope');
  ok(az.authorize(MK, 'get_admin_orders_id', { resource: inScope }));
  no(az.authorize(MK, 'get_admin_orders_id', { resource: { onboardedBy: 'u-MARKETING', pins: ['999999'] } }), 'SCOPE_DENIED');
  no(az.authorize(MK, 'post_admin_orders_id_cancel', { resource: inScope }), 'NO_GRANT');
  no(az.authorize(GM, 'post_admin_orders_id_approve', { resource: { requestedBy: 'u-GENERAL_MANAGER' } }), 'SELF_APPROVAL');

  ok(az.authorize(GM, 'post_admin_inventory_adjustments'));
  ok(az.authorize(GM, 'post_admin_inventory_adjustments_id_approve', { resource: { createdBy: 'u-SUPER_ADMIN' } }));
  no(az.authorize(GM, 'post_admin_inventory_adjustments_id_approve', { resource: { createdBy: 'u-GENERAL_MANAGER' } }), 'SELF_APPROVAL');
  no(az.authorize(SA, 'post_admin_inventory_adjustments_id_approve', { resource: { createdBy: 'u-SUPER_ADMIN' } }), 'SELF_APPROVAL');
  ok(az.authorize(SA, 'post_admin_inventory_opening_balance'));
  no(az.authorize(GM, 'post_admin_inventory_opening_balance'), 'NO_GRANT'); // "Configure" is Super Admin
  no(az.authorize(AM, 'post_admin_inventory_adjustments'), 'NO_GRANT');
  no(az.authorize(MK, 'get_admin_inventory_balances'), 'NO_GRANT');
});

test('6.6 cash collection, refunds, audit log', () => {
  ok(az.authorize(MK, 'post_admin_cash_collections', { scopeRecord: inScope }));
  no(az.authorize(MK, 'post_admin_cash_collections', { scopeRecord: { onboardedBy: 'other', pins: ['452001'] } }), 'SCOPE_DENIED');
  no(az.authorize(MK, 'post_admin_cash_collections_id_approve', { resource: { createdBy: 'x' } }), 'NO_GRANT');
  ok(az.authorize(GM, 'post_admin_cash_collections_id_approve', { resource: { createdBy: 'u-MARKETING' } }));
  ok(az.authorize(SA, 'post_admin_cash_collections_id_approve', { resource: { createdBy: 'u-MARKETING' } }));
  no(az.authorize(GM, 'post_admin_cash_collections_id_approve', { resource: { createdBy: 'u-GENERAL_MANAGER' } }), 'SELF_APPROVAL');
  no(az.authorize(AM, 'post_admin_cash_collections_id_approve', { resource: { createdBy: 'x' } }), 'NO_GRANT'); // "No approval"
  ok(az.authorize(AM, 'get_admin_cash_collections')); // D-0048: may see requests
  ok(az.authorize(SA, 'post_admin_cash_collections')); // Q-03: Super Admin records counter cash
  assert.equal(az.authorize(SA, 'post_admin_cash_collections').approvalWaived, true); // owner 2026-12-08: no approval for it
  assert.equal(az.authorize(MK, 'post_admin_cash_collections', { scopeRecord: inScope }).approvalWaived, undefined); // Marketing requests still need approval
  assert.equal(
    az.authorize(SA, 'post_admin_cash_collections_id_approve', { resource: { createdBy: 'u-MARKETING' } }).approvalWaived,
    undefined,
  );
  assert.equal(az.authorize(GM, 'post_admin_cash_collections_id_approve', { resource: { createdBy: 'u-MARKETING' } }).allow, true);
  no(az.authorize(GM, 'post_admin_cash_collections'), 'NO_GRANT');
  no(az.authorize(AM, 'post_admin_cash_collections'), 'NO_GRANT');
  ok(az.authorize(MK, 'get_admin_cash_collections')); // Q-19: own customers only (collection filter)
  no(az.authorize(SA, 'post_admin_cash_collections_id_approve', { resource: { createdBy: 'u-SUPER_ADMIN' } }), 'SELF_APPROVAL'); // Q-03 + no self-approval

  ok(az.authorize(SA, 'post_admin_refunds'));
  no(az.authorize(GM, 'post_admin_refunds'), 'NO_GRANT');
  no(az.authorize(AM, 'get_admin_refunds'), 'NO_GRANT');
  no(az.authorize(MK, 'post_admin_refunds'), 'NO_GRANT');
  const g = {
    ...GM,
    grants: [
      { fn: 'refunds', level: 'decide', scope: 'ALL' },
      { fn: 'refunds', level: 'read', scope: 'ALL' },
    ],
  };
  no(az.authorize(g, 'post_admin_refunds'), 'NO_GRANT');
  no(az.authorize(g, 'get_admin_refunds'), 'NO_GRANT');

  ok(az.authorize(SA, 'get_admin_audit_events'));
  ok(az.authorize(SA, 'post_admin_audit_events_export'));
  ok(az.authorize(AM, 'get_admin_audit_events')); // Q-17: owner changed the 6.6 cell for Assistant Manager to "Yes"
  ok(az.authorize(GM, 'get_admin_audit_events')); // equal read data for Assistant Manager and General Manager (2026-12-08)
  no(az.authorize(GM, 'post_admin_audit_events_export'), 'NO_GRANT');
  no(az.authorize(AM, 'post_admin_audit_events_export'), 'NO_GRANT'); // read only; export stays Super Admin (PRD 14)
  no(az.authorize(MK, 'get_admin_audit_events'), 'NO_GRANT');
  const granted = { ...GM, grants: [{ fn: 'auditLog', level: 'read', scope: 'ALL' }] };
  ok(az.authorize(granted, 'get_admin_audit_events'));
  no(az.authorize(granted, 'post_admin_audit_events_export'), 'NO_GRANT'); // read grant is not an export grant
  no(az.authorize({ ...granted, denies: [{ fn: 'auditLog', level: 'read' }] }, 'get_admin_audit_events'), 'EXPLICIT_DENY'); // deny wins
});

test('6.6 tickets: L1 Assistant Manager, L2 General Manager, L3 Super Admin', () => {
  const t = (level) => ({ resource: { level, createdBy: 'c-1' } });
  ok(az.authorize(AM, 'post_admin_tickets_id_resolve', t(1)));
  no(az.authorize(AM, 'post_admin_tickets_id_resolve', t(2)), 'CONDITION_FAILED');
  ok(az.authorize(AM, 'post_admin_tickets_id_escalate', t(1)));
  ok(az.authorize(GM, 'post_admin_tickets_id_resolve', t(2)));
  no(az.authorize(GM, 'post_admin_tickets_id_resolve', t(3)), 'CONDITION_FAILED');
  ok(az.authorize(SA, 'post_admin_tickets_id_resolve', t(3)));
  no(az.authorize(AM, 'post_admin_tickets_id_assign', t(1)), 'NO_GRANT');
  ok(az.authorize(GM, 'post_admin_tickets_id_assign', { resource: { level: 2, createdBy: 'u-GENERAL_MANAGER' } })); // reassigning is not an approval
  ok(az.authorize(MK, 'post_admin_tickets'));
  const own = az.authorize(MK, 'get_admin_tickets');
  assert.deepEqual(own.filter, [[{ kind: 'createdBy', userId: 'u-MARKETING' }]]);
  ok(az.authorize(MK, 'get_admin_tickets_id', { resource: { createdBy: 'u-MARKETING' } }));
  no(az.authorize(MK, 'get_admin_tickets_id', { resource: { createdBy: 'someone' } }), 'SCOPE_DENIED');
  no(az.authorize(MK, 'post_admin_tickets_id_resolve', t(1)), 'NO_GRANT');
});

test('ledgers, payments, reports, settings and other functions follow the policy table', () => {
  ok(az.authorize(SA, 'post_admin_ledger_adjustments'));
  no(az.authorize(GM, 'post_admin_ledger_adjustments'), 'NO_GRANT');
  no(az.authorize(MK, 'post_admin_ledgers_id_opening_balance'), 'NO_GRANT');
  assert.equal(az.authorize(MK, 'get_admin_ledgers').filter[0][0].kind, 'marketingScope');
  ok(az.authorize(SA, 'post_admin_payments_id_reconcile', { resource: { createdBy: 'system' } }));
  no(az.authorize(GM, 'post_admin_payments_id_reconcile', { resource: {} }), 'NO_GRANT');
  ok(az.authorize(SA, 'post_admin_exports'));
  no(az.authorize(GM, 'post_admin_exports'), 'NO_GRANT');
  no(az.authorize({ ...SA, recentAuthAt: undefined }, 'post_admin_exports'), 'STEP_UP_REQUIRED');
  ok(az.authorize(SA, 'patch_admin_settings_key', { resource: {} }));
  ok(az.authorize(GM, 'get_admin_settings')); // the service, not the engine, limits which keys (low-stock threshold only)
  ok(az.authorize(GM, 'patch_admin_settings_key', { resource: {} }));
  no(az.authorize(MK, 'get_admin_settings'), 'NO_GRANT');
  no(az.authorize(GM, 'put_admin_notification_providers_channel'), 'NO_GRANT');
  no(az.authorize({ ...SA, recentAuthAt: undefined }, 'put_admin_notification_providers_channel'), 'STEP_UP_REQUIRED'); // key management
  ok(az.authorize(MK, 'get_admin_dashboard'));
  assert.equal(az.authorize(MK, 'get_admin_dashboard').filter[0][0].kind, 'marketingScope');
  ok(az.authorize(MK, 'put_admin_dashboard_preferences'));
  no(az.authorize(customer(), 'put_admin_dashboard_preferences'), 'WRONG_PRINCIPAL');
});

test('upload intents: derived from the target function; INVOICE is Super Admin only; customers limited to two purposes', () => {
  ok(az.authorize(GM, 'post_admin_assets_upload_intents', { purpose: 'PRODUCT_IMAGE' }));
  no(az.authorize(MK, 'post_admin_assets_upload_intents', { purpose: 'PRODUCT_IMAGE' }), 'NO_GRANT');
  ok(az.authorize(MK, 'post_admin_assets_upload_intents', { purpose: 'PROFILE_IMAGE' }));
  ok(az.authorize(MK, 'post_admin_assets_upload_intents', { purpose: 'TICKET_ATTACHMENT' }));
  no(az.authorize(AM, 'post_admin_assets_upload_intents', { purpose: 'IMPORT_FILE' }), 'NO_GRANT');
  ok(az.authorize(SA, 'post_admin_assets_upload_intents', { purpose: 'IMPORT_FILE' }));
  ok(az.authorize(SA, 'post_admin_assets_upload_intents', { purpose: 'INVOICE' })); // Q-12
  for (const p of [GM, AM, MK]) no(az.authorize(p, 'post_admin_assets_upload_intents', { purpose: 'INVOICE' }), 'NO_GRANT', p.role);
  no(az.authorize(SA, 'post_admin_assets_upload_intents', { purpose: 'NOT_A_PURPOSE' }), 'PURPOSE_UNMAPPED');
  no(az.authorize(SA, 'post_admin_assets_upload_intents', {}), 'PURPOSE_UNMAPPED');
  no(
    az.authorize({ ...GM, denies: [{ fn: 'catalogue', level: 'create' }] }, 'post_admin_assets_upload_intents', {
      purpose: 'PRODUCT_IMAGE',
    }),
    'EXPLICIT_DENY',
  );
  ok(az.authorize(customer(), 'post_assets_upload_intents', { purpose: 'PROFILE_IMAGE' }));
  ok(az.authorize(customer(), 'post_assets_upload_intents', { purpose: 'TICKET_ATTACHMENT' }));
  for (const purpose of ['PRODUCT_IMAGE', 'AD_BANNER', 'IMPORT_FILE', 'INVOICE', undefined]) {
    no(az.authorize(customer(), 'post_assets_upload_intents', { purpose }), 'PURPOSE_UNMAPPED', String(purpose));
  }
});

// ---- customers ----------------------------------------------------------------------------------------------------
test('customer ownership is enforced per object and fails closed', () => {
  const mine = { ownerId: 'c-1' };
  ok(az.authorize(customer(), 'get_orders_id', { resource: mine }));
  const other = az.authorize(customer(), 'get_orders_id', { resource: { ownerId: 'c-2' } });
  no(other, 'OBJECT_NOT_OWNED');
  assert.equal(other.status, 404, 'do not reveal that another customer’s record exists');
  no(az.authorize(customer(), 'get_orders_id'), 'RESOURCE_REQUIRED');
  no(az.authorize(customer(), 'get_orders_id', { resource: {} }), 'RESOURCE_REQUIRED');
  no(az.authorize(customer(), 'get_orders_id', { resource: { ownerId: undefined } }), 'RESOURCE_REQUIRED');
  for (const id of [
    'get_invoices_id',
    'get_invoices_id_download',
    'get_payments_id',
    'post_orders_id_cancel',
    'post_orders_id_collected',
    'post_orders_id_payments_razorpay',
    'get_customers_me_ledgers_id_statement',
    'post_cash_collections_id_customer_confirmation',
    'get_tickets_id',
    'post_tickets_id_messages',
    'get_customers_me_grievances_id',
    'get_customers_me_privacy_requests_id',
    'patch_customers_me_addresses_id',
  ]) {
    no(az.authorize(customer(), id, { resource: { ownerId: 'c-2' } }), 'OBJECT_NOT_OWNED', id);
    ok(az.authorize(customer(), id, { resource: mine }), id);
  }
  // collection endpoints return an owner filter the repository must apply
  assert.deepEqual(az.authorize(customer(), 'get_orders').filter, { kind: 'owner', accountId: 'c-1' });
  assert.deepEqual(az.authorize(customer(), 'get_catalogue_products').filter, { kind: 'catalogue', accountId: 'c-1' });
  assert.deepEqual(az.authorize(customer(), 'get_catalogue_products_id_price', {}).filter, { kind: 'catalogue', accountId: 'c-1' });
});

test('customer account status gates (PRD 7.4, 7.6)', () => {
  const profile = 'get_customers_me',
    orders = 'post_orders',
    me = 'get_me',
    logout = 'post_auth_logout';
  const matrix = {
    ACTIVE: { profile: true, orders: true, me: true, logout: true },
    PENDING_APPROVAL: { profile: true, orders: false, me: true, logout: true, rights: true }, // Not Activated profile view only
    REJECTED: { profile: true, orders: false, me: true, logout: true, rights: true },
    SUSPENDED: { profile: false, orders: false, me: true, logout: true, rights: true }, // PRD silent: strictest reading + Q-07 rights
    DEACTIVATED: { profile: false, orders: false, me: false, logout: false, rights: false },
    DRAFT: { profile: false, orders: false, me: false, logout: false, rights: false },
    PENDING_EMAIL_VERIFICATION: { profile: false, orders: false, me: false, logout: false, rights: false },
  };
  const rightsOps = [
    'post_customers_me_grievances',
    'get_customers_me_grievances',
    'post_customers_me_privacy_requests',
    'get_customers_me_privacy_requests',
  ];
  for (const [status, want] of Object.entries(matrix)) {
    const c = customer(status);
    for (const id of rightsOps) assert.equal(az.authorize(c, id).allow, want.rights ?? true, `${status} ${id}`);
    assert.equal(az.authorize(c, profile).allow, want.profile, `${status} profile`);
    assert.equal(az.authorize(c, orders).allow, want.orders, `${status} orders`);
    assert.equal(az.authorize(c, me).allow, want.me, `${status} me`);
    assert.equal(az.authorize(c, logout).allow, want.logout, `${status} logout`);
    if (!want.orders)
      for (const id of ['post_orders_quote', 'get_catalogue_products', 'get_cart', 'put_cart', 'get_offers'])
        no(az.authorize(c, id), 'CUSTOMER_STATUS', `${status} ${id}`);
  }
  no(az.authorize(customer('NOT_A_STATUS'), 'get_customers_me'), 'CUSTOMER_STATUS');
  assert.deepEqual(Object.keys(CUSTOMER_STATUS_ACCESS).sort(), [
    'ACTIVE',
    'DEACTIVATED',
    'DRAFT',
    'PENDING_APPROVAL',
    'PENDING_EMAIL_VERIFICATION',
    'REJECTED',
    'SUSPENDED',
  ]);
  ok(az.authorize(customer(), 'delete_me_sessions_sessionId', { resource: { ownerId: 'c-1' } }));
  no(az.authorize(customer(), 'delete_me_sessions_sessionId', { resource: { ownerId: 'c-2' } }), 'OBJECT_NOT_OWNED');
});

test('Draft and Pending-email accounts (OPEN-8, D-0077): no customer operation of any kind; the way in is public or hand-off only', () => {
  for (const status of ['DRAFT', 'PENDING_EMAIL_VERIFICATION']) {
    const c = customer(status);
    for (const [id, o] of Object.entries(OPERATIONS)) {
      if (o.kind !== 'customer' && o.kind !== 'self') continue;
      assert.equal(
        az.authorize(c, id, { resource: { ownerId: c.id }, purpose: 'PROFILE_IMAGE' }).allow,
        false,
        `${status} must not use ${id}`,
      );
    }
  }
  // the routes such a person does have need no customer session
  const anon = { kind: 'anonymous' };
  for (const id of [
    'post_auth_customer_register',
    'post_auth_email_verify',
    'post_auth_email_resend',
    'post_auth_password_forgot',
    'post_auth_password_reset',
    'post_handoff_redeem',
  ])
    ok(az.authorize(anon, id), id);
  // a hand-off session reaches the hand-off operations only (checked more fully below)
  no(az.authorize({ kind: 'handoff', id: 'h1', draftId: 'd1' }, 'get_customers_me'), 'WRONG_PRINCIPAL');
});

test('a customer operation that admits management but defines no management behaviour is denied (defence in depth)', () => {
  const ops = {
    get_x_misconfigured: { m: 'GET', p: '/x', kind: 'customer', gate: 'active', principals: ['customer', 'management'] },
  };
  const custom = createAuthorizer({
    stepUpMaxAgeSeconds: STEP_UP,
    criticalStepUpMaxAgeSeconds: CRITICAL,
    clock: () => NOW,
    operations: ops,
  });
  for (const p of [SA, GM, AM, MK]) no(custom.authorize(p, 'get_x_misconfigured'), 'WRONG_PRINCIPAL', p.role);
});

test('management users cannot use customer operations, except the eight that define a management behaviour (Q-11, D-0067, D-0102)', () => {
  for (const id of ['get_orders', 'post_orders', 'get_customers_me_grievances', 'post_customers_me_privacy_requests', 'get_cart']) {
    if (!OPERATIONS[id]) continue;
    for (const p of [SA, GM, AM, MK]) no(az.authorize(p, id, { resource: { ownerId: p.id } }), 'WRONG_PRINCIPAL', `${p.role} ${id}`);
  }
  // exactly these eight carry a management definition (the seventh, the bytes of an upload, follows the same rule as completing it)
  assert.deepEqual(
    Object.entries(OPERATIONS)
      .filter(([, o]) => o.kind === 'customer' && o.management)
      .map(([id]) => id)
      .sort(),
    [
      'get_assets_id_content',
      'get_catalogue_categories',
      'get_catalogue_products',
      'get_catalogue_products_id',
      'get_catalogue_products_id_price',
      'post_assets_id_complete',
      'post_assets_upload_intents',
      'put_assets_id_content',
    ],
  );
});

test('management preview of the customer catalogue and of a base price (Q-11, D-0067)', () => {
  for (const id of ['get_catalogue_categories', 'get_catalogue_products', 'get_catalogue_products_id']) {
    for (const p of [SA, GM, AM]) {
      const d = az.authorize(p, id);
      assert.equal(d.allow, true, `${p.role} ${id}`);
      assert.deepEqual(d.filter, { kind: 'catalogue', mode: 'CUSTOMER_PREVIEW' }); // published view only, never drafts or a customer's data
      assert.equal(d.preview, 'catalogue');
    }
    no(az.authorize(MK, id), 'NO_GRANT'); // Marketing has no catalogue access in 6.6
  }
  for (const p of [SA, GM, AM]) {
    const d = az.authorize(p, 'get_catalogue_products_id_price');
    assert.equal(d.allow, true, p.role);
    assert.deepEqual(d.filter, { kind: 'basePricePreview', baseOnly: true }); // base price only: no coupon, no customer benefit
  }
  no(az.authorize(MK, 'get_catalogue_products_id_price'), 'NO_GRANT');
  // every management guard still applies on these customer operations
  no(az.authorize({ ...GM, mfaVerified: false }, 'get_catalogue_products'), 'MFA_REQUIRED');
  no(az.authorize({ ...AM, status: 'deactivated' }, 'get_catalogue_products'), 'ACCOUNT_INACTIVE');
  no(az.authorize({ ...AM, denies: [{ fn: 'basePrice', level: 'read' }] }, 'get_catalogue_products_id_price'), 'EXPLICIT_DENY');
  // customers keep their own behaviour and are never given the preview marker
  const c = az.authorize(customer(), 'get_catalogue_products');
  assert.equal(c.allow, true);
  assert.equal(c.preview, undefined);
  assert.equal(c.filter.kind, 'catalogue');
  assert.ok(c.filter.accountId);
  no(az.authorize(customer('PENDING_APPROVAL'), 'get_catalogue_products'), 'CUSTOMER_STATUS');
});

test('management uploads through the customer upload operations follow the admin upload rules exactly (Q-11, D-0067)', () => {
  for (const purpose of [...Object.keys(UPLOAD_PURPOSE_FUNCTIONS), 'NOT_A_PURPOSE', undefined]) {
    for (const p of [SA, GM, AM, MK]) {
      const viaCustomerOp = az.authorize(p, 'post_assets_upload_intents', { purpose });
      const viaAdminOp = az.authorize(p, 'post_admin_assets_upload_intents', { purpose });
      assert.equal(viaCustomerOp.allow, viaAdminOp.allow, `${p.role} ${purpose}`);
      assert.equal(viaCustomerOp.code, viaAdminOp.code, `${p.role} ${purpose}`);
    }
  }
  // completion: only the user who started the upload, and only for a purpose the role may still upload
  const mine = (p, purpose) => ({ resource: { ownerId: p.id, purpose } });
  ok(az.authorize(SA, 'post_assets_id_complete', mine(SA, 'INVOICE')));
  ok(az.authorize(GM, 'post_assets_id_complete', mine(GM, 'PRODUCT_IMAGE')));
  no(az.authorize(GM, 'post_assets_id_complete', mine(GM, 'INVOICE')), 'NO_GRANT'); // Q-12: Super Admin only
  no(az.authorize(SA, 'post_assets_id_complete', { resource: { ownerId: 'someone-else', purpose: 'INVOICE' } }), 'OBJECT_NOT_OWNED');
  no(az.authorize(SA, 'post_assets_id_complete', { resource: { purpose: 'INVOICE' } }), 'RESOURCE_REQUIRED');
  no(az.authorize(SA, 'post_assets_id_complete'), 'RESOURCE_REQUIRED');
  no(az.authorize(SA, 'post_assets_id_complete', mine(SA, 'NOT_A_PURPOSE')), 'PURPOSE_UNMAPPED');
  no(az.authorize(SA, 'post_assets_id_complete', mine(SA, undefined)), 'PURPOSE_UNMAPPED');
  no(az.authorize({ ...SA, denies: [{ fn: 'invoices', level: 'create' }] }, 'post_assets_id_complete', mine(SA, 'INVOICE')), 'NO_GRANT');
  no(az.authorize({ ...GM, mfaVerified: false }, 'post_assets_id_complete', mine(GM, 'PRODUCT_IMAGE')), 'MFA_REQUIRED');
  // customers are unchanged
  ok(az.authorize(customer(), 'post_assets_upload_intents', { purpose: 'PROFILE_IMAGE' }));
  no(az.authorize(customer(), 'post_assets_upload_intents', { purpose: 'INVOICE' }), 'PURPOSE_UNMAPPED');
});

test('hand-off sessions reach only hand-off operations and only their own draft', () => {
  const h = { kind: 'handoff', draftId: 'd-1', active: true };
  for (const id of ['get_handoff_draft', 'patch_handoff_draft', 'post_handoff_email_verify', 'post_handoff_submit'])
    ok(az.authorize(h, id), id);
  no(az.authorize(h, 'get_handoff_draft', { resource: { draftId: 'd-2' } }), 'HANDOFF_MISMATCH');
  no(az.authorize({ ...h, active: false }, 'post_handoff_submit'), 'HANDOFF_MISMATCH');
  no(az.authorize({ kind: 'handoff', active: true }, 'post_handoff_submit'), 'HANDOFF_MISMATCH');
  no(az.authorize(h, 'get_admin_orders'), 'WRONG_PRINCIPAL');
  no(az.authorize(h, 'get_orders'), 'WRONG_PRINCIPAL');
  no(az.authorize(SA, 'post_handoff_submit'), 'WRONG_PRINCIPAL'); // staff cannot submit on a customer's behalf (PRD 7.3)
  no(az.authorize(customer(), 'post_handoff_submit'), 'WRONG_PRINCIPAL');
});

// ---- grants, denies and the grant-giving rule ----------------------------------------------------------------------
test('per-user grants only ever add what the rules allow; malformed grants are ignored, never widened', () => {
  const bad = [
    { fn: 'orders', level: 'write' }, // no explicit scope
    { fn: 'nonsense', level: 'read', scope: 'ALL' },
    { fn: 'orders', level: 'read', scope: 'EVERYTHING' },
    { fn: 'orders', level: 'sudo', scope: 'ALL' },
    { fn: 'catalogue', level: 'delete', scope: 'ALL' }, // non-grantable to a non-Super-Admin
    { fn: 'settings', level: 'configure', scope: 'ALL' },
    null,
    'x',
  ];
  const p = { ...AM, grants: bad };
  no(az.authorize(p, 'post_admin_orders_id_hold', { resource: {} }), 'NO_GRANT');
  no(az.authorize(p, 'post_admin_catalogue_products_id_archive', { resource: {} }), 'NO_GRANT');
  ok(az.authorize({ ...AM, grants: [{ fn: 'orders', level: 'write', scope: 'ALL' }] }, 'post_admin_orders_id_hold', { resource: {} }));
  // a grant cannot turn Marketing's scope into ALL for operations it was never given
  const scoped = {
    ...AM,
    grants: [{ fn: 'endUsers', level: 'write', scope: 'MARKETING_SCOPE' }],
    assignedPins: ['452001'],
    id: 'u-MARKETING',
  };
  ok(az.authorize(scoped, 'patch_admin_customers_id', { resource: inScope }));
  no(az.authorize(scoped, 'patch_admin_customers_id', { resource: { onboardedBy: 'x', pins: ['452001'] } }), 'SCOPE_DENIED');
  // approval-controlled actions still refuse the requester even when the permission came from a grant
  const approver = { ...AM, id: 'u-AM', grants: [{ fn: 'cashCollection', level: 'decide', scope: 'ALL' }] };
  ok(az.authorize(approver, 'post_admin_cash_collections_id_approve', { resource: { createdBy: 'x' } }));
  no(az.authorize(approver, 'post_admin_cash_collections_id_approve', { resource: { createdBy: 'u-AM' } }), 'SELF_APPROVAL');
  // a deny removes the level and everything it implies
  const denied = { ...GM, denies: [{ fn: 'catalogue', level: 'write' }] };
  no(az.authorize(denied, 'patch_admin_catalogue_products_id', { resource: {} }), 'EXPLICIT_DENY');
  no(az.authorize(denied, 'post_admin_catalogue_products'), 'EXPLICIT_DENY'); // write implies create
  ok(az.authorize(denied, 'get_admin_catalogue_products'));
  no(az.authorize({ ...GM, denies: [{ fn: '*', level: 'read' }] }, 'get_admin_orders'), 'EXPLICIT_DENY');
});

test('no operation can ever edit or delete the audit log, even with an injected operation and a grant', () => {
  const fake = {
    w: { m: 'POST', p: '/admin/audit-events/{id}', kind: 'management', fn: 'auditLog', level: 'write' },
    d: { m: 'DELETE', p: '/admin/audit-events/{id}', kind: 'management', fn: 'auditLog', level: 'delete' },
  };
  const a = createAuthorizer({ stepUpMaxAgeSeconds: STEP_UP, criticalStepUpMaxAgeSeconds: CRITICAL, clock: () => NOW, operations: fake });
  for (const p of [
    SA,
    {
      ...SA,
      grants: [
        { fn: 'auditLog', level: 'write', scope: 'ALL' },
        { fn: 'auditLog', level: 'delete', scope: 'ALL' },
      ],
    },
  ]) {
    no(a.authorize(p, 'w', { resource: {} }), 'NO_GRANT');
    no(a.authorize(p, 'd', { resource: {} }), 'NO_GRANT');
  }
  for (const [id, o] of Object.entries(OPERATIONS)) {
    if (o.fn === 'auditLog') assert.ok(['read', 'export'].includes(o.level), id);
  }
});

test('canGrant: Super Admin and General Manager only, never above own rights, never to self', () => {
  const g = (fn, level, scope = 'ALL') => ({ fn, level, scope });
  ok(az.canGrant(SA, { id: 'u-gm', role: 'GENERAL_MANAGER' }, g('auditLog', 'read')));
  assert.equal(az.canGrant(SA, { id: 'u-gm', role: 'GENERAL_MANAGER' }, g('auditLog', 'read')).stepUpRequired, true);
  ok(az.canGrant(SA, { id: 'u-gm', role: 'GENERAL_MANAGER' }, g('basePrice', 'write'))); // GM holds it by role since Q-02
  ok(az.canGrant(SA, { id: 'u-gm', role: 'GENERAL_MANAGER' }, g('basePrice', 'decide'))); // General Manager holds publish by role since D-0073
  no(az.canGrant(SA, { id: 'u-am', role: 'ASSISTANT_MANAGER' }, g('basePrice', 'decide')), 'NO_GRANT');
  no(az.canGrant(SA, { id: 'u-am', role: 'ASSISTANT_MANAGER' }, g('basePrice', 'write')), 'NO_GRANT');
  no(az.canGrant(SA, { id: 'u-gm', role: 'GENERAL_MANAGER' }, g('refunds', 'decide')), 'NO_GRANT');
  no(az.canGrant(SA, { id: 'u-gm', role: 'GENERAL_MANAGER' }, g('auditLog', 'delete')), 'NO_GRANT');
  no(az.canGrant(SA, { id: 'u-gm', role: 'GENERAL_MANAGER' }, g('catalogue', 'delete')), 'NO_GRANT');
  no(az.canGrant(SA, { id: SA.id, role: 'SUPER_ADMIN' }, g('auditLog', 'read')), 'SELF_APPROVAL');
  ok(az.canGrant(GM, { id: 'u-am', role: 'ASSISTANT_MANAGER' }, g('orders', 'write'))); // GM holds orders.write
  no(az.canGrant(GM, { id: 'u-am', role: 'ASSISTANT_MANAGER' }, g('auditLog', 'export')), 'NO_GRANT'); // GM does not hold export
  no(az.canGrant(GM, { id: 'u-am', role: 'ASSISTANT_MANAGER' }, g('basePrice', 'write')), 'NO_GRANT');
  no(az.canGrant(GM, { id: 'u-gm2', role: 'GENERAL_MANAGER' }, g('orders', 'write')), 'CONDITION_FAILED');
  no(az.canGrant(GM, { id: 'u-sa', role: 'SUPER_ADMIN' }, g('orders', 'write')), 'CONDITION_FAILED');
  no(az.canGrant(GM, { id: GM.id, role: 'ASSISTANT_MANAGER' }, g('orders', 'write')), 'SELF_APPROVAL');
  no(az.canGrant(AM, { id: 'u-mk', role: 'MARKETING' }, g('orders', 'read')), 'NO_GRANT');
  no(az.canGrant(MK, { id: 'u-x', role: 'MARKETING' }, g('orders', 'read')), 'NO_GRANT');
  no(az.canGrant(customer(), { id: 'u-x', role: 'MARKETING' }, g('orders', 'read')), 'UNAUTHENTICATED');
  no(az.canGrant({ ...SA, recentAuthAt: undefined }, { id: 'u-gm', role: 'GENERAL_MANAGER' }, g('auditLog', 'read')), 'STEP_UP_REQUIRED');
  // a General Manager holding only Marketing-scope access cannot hand out ALL scope
  const narrow = { ...GM, grants: [], denies: [] };
  ok(az.canGrant(narrow, { id: 'u-mk', role: 'MARKETING' }, g('endUsers', 'read', 'MARKETING_SCOPE')));
});

// ---- the table itself -----------------------------------------------------------------------------------------------
test('policy table is well formed and every function is used by an operation', () => {
  const used = new Set([
    ...Object.values(OPERATIONS)
      .filter((o) => o.kind === 'management' && o.fn !== 'uploads')
      .map((o) => o.fn),
    ...Object.values(UPLOAD_PURPOSE_FUNCTIONS).flat(), // reached through upload-intent purposes (e.g. invoices, Q-12)
  ]);
  for (const [fn, byRole] of Object.entries(POLICY)) {
    assert.ok(used.has(fn), `policy function ${fn} is not used by any operation`);
    for (const [role, grants] of Object.entries(byRole)) {
      assert.ok(ROLES.includes(role), `${fn}: unknown role ${role}`);
      assert.ok(grants.length > 0);
      for (const gr of grants) {
        assert.ok(gr.levels.length > 0 && gr.levels.every((l) => LEVELS.includes(l)), `${fn}.${role} levels`);
        assert.ok(SCOPES.includes(gr.scope), `${fn}.${role} scope`);
        assert.ok(['PRD', 'PRD-INTERPRETED', 'INFERRED', 'OWNER'].includes(gr.basis), `${fn}.${role} basis`);
        assert.ok(typeof gr.src === 'string' && gr.src.length >= 3, `${fn}.${role} src`);
      }
    }
  }
  for (const [id, o] of Object.entries(OPERATIONS)) {
    if (o.kind === 'management' && !o.byPurpose) {
      assert.ok(POLICY[o.fn], `${id}: unknown function ${o.fn}`);
      assert.ok(LEVELS.includes(o.level), `${id}: level`);
    }
  }
});

test('Assistant Manager and General Manager have identical read grants for every function (owner, 2026-12-08)', () => {
  const reads = (fn, role) =>
    (POLICY[fn]?.[role] || [])
      .filter((g) => g.levels.includes('read'))
      .map((g) => `${g.scope}|${(g.when || []).join(',')}`)
      .sort();
  for (const fn of Object.keys(POLICY))
    assert.deepEqual(reads(fn, 'ASSISTANT_MANAGER'), reads(fn, 'GENERAL_MANAGER'), `${fn}: read grants differ`);
  // and on the wire: every management read operation allowed for one is allowed for the other
  for (const [id, o] of Object.entries(OPERATIONS)) {
    if (o.kind !== 'management' || o.level !== 'read' || o.stepUp) continue;
    const ctx = { resource: { createdBy: 'x' }, scopeRecord: inScope };
    assert.equal(az.authorize(AM, id, ctx).allow, az.authorize(GM, id, ctx).allow, `${id}: Assistant Manager and General Manager differ`);
  }
});

test('policy invariants from the PRD hold for every grant in the table', () => {
  const levelsOf = (fn, role) => (POLICY[fn]?.[role] || []).flatMap((g) => g.levels);
  assert.deepEqual(levelsOf('basePrice', 'GENERAL_MANAGER'), ['read', 'create', 'write', 'decide']);
  assert.ok(levelsOf('basePrice', 'SUPER_ADMIN').includes('decide'));
  for (const role of ROLES.filter((r) => r !== 'SUPER_ADMIN')) {
    for (const rule of NON_GRANTABLE) {
      for (const fn of rule.fn === '*' ? Object.keys(POLICY) : [rule.fn]) {
        for (const l of levelsOf(fn, role))
          assert.ok(!rule.levels.includes(l) || rule.onlyRoles.includes(role), `${role} holds ${fn}.${l} against ${rule.src}`);
      }
    }
  }
  // Assistant Manager is read-only except tickets (PRD 6.4)
  for (const [fn, byRole] of Object.entries(POLICY)) {
    for (const gr of byRole.ASSISTANT_MANAGER || []) {
      for (const l of gr.levels) assert.ok(l === 'read' || fn === 'tickets', `Assistant Manager holds ${fn}.${l}`);
    }
  }
  // Marketing never decides, overrides, deletes, configures or exports (PRD 6.5)
  for (const [fn, byRole] of Object.entries(POLICY)) {
    for (const gr of byRole.MARKETING || [])
      for (const l of gr.levels) assert.ok(['read', 'create', 'write'].includes(l), `Marketing holds ${fn}.${l}`);
  }
  // Marketing write is limited to its own draft (PRD 6.6 "no edits after submit")
  const mkWrites = Object.entries(POLICY).flatMap(([fn, b]) => (b.MARKETING || []).filter((g) => g.levels.includes('write')).map(() => fn));
  assert.deepEqual(mkWrites, ['onboardingDrafts']);
  // General Manager holds no delete, configure or export anywhere (PRD 6.3)
  for (const [fn] of Object.entries(POLICY))
    for (const l of levelsOf(fn, 'GENERAL_MANAGER')) assert.ok(!['delete', 'configure', 'export', 'override'].includes(l), `${fn}.${l}`);
  // audit log: Super Admin read/export; Assistant Manager read only (Q-17); nobody else by default
  assert.deepEqual(Object.keys(POLICY.auditLog).sort(), ['ASSISTANT_MANAGER', 'GENERAL_MANAGER', 'SUPER_ADMIN']);
  assert.deepEqual(POLICY.auditLog.SUPER_ADMIN.flatMap((g) => g.levels).sort(), ['export', 'read']);
  assert.deepEqual(levelsOf('auditLog', 'ASSISTANT_MANAGER'), ['read']);
  assert.deepEqual(levelsOf('auditLog', 'GENERAL_MANAGER'), ['read']);
  // every delete-level operation needs recent re-authentication (Q-13 reading: "deletion count is critical", D-0060)
  for (const [id, o] of Object.entries(OPERATIONS))
    if (o.kind === 'management' && o.level === 'delete')
      assert.equal(o.stepUp, 'critical', `${id} is a delete operation without critical step-up`);
  // the owner-confirmed list: only Super Admin holds delete, and the invoice uploader is Super Admin alone
  assert.deepEqual(Object.keys(POLICY.invoices), ['SUPER_ADMIN']);
  assert.deepEqual(levelsOf('cashCollection', 'SUPER_ADMIN').includes('create'), true);
  // LEVEL_IMPLIES only points at levels that exist
  for (const [a, bs] of Object.entries(LEVEL_IMPLIES)) for (const b of [a, ...bs]) assert.ok(LEVELS.includes(b));
});

// Exhaustive check: for every management operation and every role, the engine allows exactly when the policy table
// has a grant at that level, given a context that satisfies every scope and condition. Catches engine/table drift.
test('exhaustive: engine decision equals policy table for all management operations x roles', () => {
  let checked = 0;
  for (const [id, o] of Object.entries(OPERATIONS)) {
    if (o.kind !== 'management' || o.byPurpose) continue;
    for (const role of ROLES) {
      const p = mgmt(role);
      const rec = {
        ownerId: 'x',
        createdBy: o.approval ? 'someone-else' : p.id,
        requestedBy: o.approval ? 'someone-else' : p.id,
        status: 'DRAFT',
        level: 1,
        role: 'MARKETING',
        createdByRole: 'GENERAL_MANAGER',
        onboardedBy: p.id,
        pins: ['452001'],
      };
      const d = az.authorize(p, id, { resource: rec, scopeRecord: rec, target: { role: 'MARKETING' } });
      const sat = (g, l) => g === l || (LEVEL_IMPLIES[g] || []).includes(l);
      const has = (POLICY[o.fn]?.[role] || []).some((g) => g.levels.some((l) => sat(l, o.level)));
      assert.equal(d.allow, has, `${id} as ${role}: engine=${d.allow}/${d.code} table=${has}`);
      checked++;
    }
  }
  assert.ok(checked >= 4 * 140, `only ${checked} combinations checked`);
});

test('exhaustive: Marketing is never allowed an item operation on a foreign record', () => {
  const p = mgmt('MARKETING');
  const foreign = {
    ownerId: 'x',
    createdBy: 'someone-else',
    requestedBy: 'someone-else',
    status: 'SUBMITTED',
    level: 3,
    role: 'SUPER_ADMIN',
    createdByRole: 'SUPER_ADMIN',
    onboardedBy: 'someone-else',
    pins: ['999999'],
  };
  let checked = 0;
  for (const [id, o] of Object.entries(OPERATIONS)) {
    if (o.kind !== 'management' || o.byPurpose || !o.p.includes('{')) continue;
    const d = az.authorize(p, id, { resource: foreign, scopeRecord: foreign, target: { role: 'SUPER_ADMIN' } });
    assert.equal(d.allow, false, `${id} allowed Marketing against a foreign record`);
    checked++;
  }
  assert.ok(checked > 80);
});

test('exhaustive: nobody outside management is allowed any management operation', () => {
  const outsiders = [{ kind: 'anonymous' }, customer(), { kind: 'handoff', id: 'h-1', draftId: 'd-1' }];
  const record = { ownerId: 'c-1', createdBy: 'c-1', requestedBy: 'x', status: 'DRAFT', draftId: 'd-1' };
  let checked = 0;
  for (const [id, o] of Object.entries(OPERATIONS)) {
    if (o.kind !== 'management') continue;
    for (const p of outsiders) {
      const d = az.authorize(p, id, { resource: record, scopeRecord: record, purpose: 'PRODUCT_IMAGE' });
      assert.equal(d.allow, false, `${id} allowed ${p.kind}`);
      checked++;
    }
  }
  assert.ok(checked >= 3 * 140, `only ${checked} combinations checked`);
});

// ---- MFA reset (owner 2026-12-08 19:08 IST, OPEN-18) ------------------------------------------------------------------------
test('MFA reset: Super Admin only, critical re-authentication, never grantable, and General Manager cannot reach it through managementAccounts', () => {
  const id = 'post_admin_users_id_mfa_reset';
  assert.equal(OPERATIONS[id].fn, 'managementMfaReset');
  assert.equal(OPERATIONS[id].stepUp, 'critical');
  ok(az.authorize(SA, id, { resource: {} }));
  for (const [who, role] of [
    [GM, 'GENERAL_MANAGER'],
    [AM, 'ASSISTANT_MANAGER'],
    [MK, 'MARKETING'],
  ])
    no(az.authorize(who, id, { resource: {} }), 'NO_GRANT', role);
  // General Manager really can edit a lower user: that right must not carry over
  ok(az.authorize(GM, 'post_admin_users_id_deactivate', { resource: { role: 'MARKETING' } }));
  no(az.authorize(customer(), id), 'WRONG_PRINCIPAL');
  no(az.authorize(undefined, id), 'UNAUTHENTICATED');
  const stale = { ...SA, recentAuthAt: NOW - (CRITICAL + 30) * 1000 };
  const d = az.authorize(stale, id, { resource: {} });
  assert.equal(d.code, 'STEP_UP_REQUIRED');
  assert.equal(d.stepUpTier, 'critical');
  for (const level of ['create', 'write', 'decide', 'override'])
    for (const target of [
      { id: 'u-gm', role: 'GENERAL_MANAGER' },
      { id: 'u-am', role: 'ASSISTANT_MANAGER' },
      { id: 'u-mk', role: 'MARKETING' },
    ])
      no(az.canGrant(SA, target, { fn: 'managementMfaReset', level, scope: 'ALL' }), 'NO_GRANT', `${target.role} ${level}`);
  assert.ok(NON_GRANTABLE.some((r) => r.fn === 'managementMfaReset' && r.onlyRoles.length === 1 && r.onlyRoles[0] === 'SUPER_ADMIN'));
});

// ---- two-step verification switch for Assistant Manager and Marketing (PRD 7.2, D-0190) -------------------------------------
test('two-step verification switch: Super Admin only, critical re-authentication, never grantable, and General Manager cannot reach it through managementAccounts', () => {
  const id = 'post_admin_users_id_mfa_requirement';
  assert.equal(OPERATIONS[id].fn, 'managementMfaRequirement');
  assert.equal(OPERATIONS[id].level, 'write');
  assert.equal(OPERATIONS[id].stepUp, 'critical');
  ok(az.authorize(SA, id, { resource: {} }));
  for (const [who, role] of [
    [GM, 'GENERAL_MANAGER'],
    [AM, 'ASSISTANT_MANAGER'],
    [MK, 'MARKETING'],
  ])
    no(az.authorize(who, id, { resource: { role: 'MARKETING' } }), 'NO_GRANT', role);
  // General Manager really can edit a lower user: that right must not carry over to the second-step rule
  ok(az.authorize(GM, 'post_admin_users_id_deactivate', { resource: { role: 'MARKETING' } }));
  no(az.authorize(customer(), id), 'WRONG_PRINCIPAL');
  no(az.authorize(undefined, id), 'UNAUTHENTICATED');
  const stale = { ...SA, recentAuthAt: NOW - (CRITICAL + 30) * 1000 };
  const d = az.authorize(stale, id, { resource: {} });
  assert.equal(d.code, 'STEP_UP_REQUIRED');
  assert.equal(d.stepUpTier, 'critical');
  for (const level of ['create', 'write', 'decide', 'override'])
    for (const target of [
      { id: 'u-gm', role: 'GENERAL_MANAGER' },
      { id: 'u-am', role: 'ASSISTANT_MANAGER' },
      { id: 'u-mk', role: 'MARKETING' },
    ])
      no(az.canGrant(SA, target, { fn: 'managementMfaRequirement', level, scope: 'ALL' }), 'NO_GRANT', `${target.role} ${level}`);
  assert.ok(NON_GRANTABLE.some((r) => r.fn === 'managementMfaRequirement' && r.onlyRoles.length === 1 && r.onlyRoles[0] === 'SUPER_ADMIN'));
  // It is a different function from the reset, so one can never be granted by way of the other
  assert.notEqual(OPERATIONS[id].fn, OPERATIONS.post_admin_users_id_mfa_reset.fn);
});

// ---- counter cash: bank transaction number (owner 2026-12-08 17:08 IST, OPEN-13) --------------------------------------------
test('bank transaction number for counter cash: Super Admin only, standard re-authentication, never grantable to anyone else', () => {
  const id = 'post_admin_cash_collections_id_bank_transaction_number';
  assert.equal(OPERATIONS[id].fn, 'cashBankReference');
  assert.equal(OPERATIONS[id].stepUp, true); // standard tier: my choice, the owner set none (D-0079)
  ok(az.authorize(SA, id, { resource: { createdBy: 'u-SUPER_ADMIN' } }));
  for (const [who, role] of [
    [GM, 'GENERAL_MANAGER'],
    [AM, 'ASSISTANT_MANAGER'],
    [MK, 'MARKETING'],
  ])
    no(az.authorize(who, id, { resource: {} }), 'NO_GRANT', role);
  no(az.authorize(customer(), id), 'WRONG_PRINCIPAL');
  no(az.authorize(undefined, id), 'UNAUTHENTICATED');
  // the same Super Admin who entered the cash may enter the number: the owner chose this, no second person is involved
  assert.equal(az.authorize(SA, id, { resource: { createdBy: SA.id } }).allow, true);
  // standard window: an authentication older than it is refused, one between the two windows is not
  const between = { ...SA, recentAuthAt: NOW - (CRITICAL + 30) * 1000 };
  const stale = { ...SA, recentAuthAt: NOW - (STEP_UP + 30) * 1000 };
  ok(az.authorize(between, id, { resource: {} }));
  const d = az.authorize(stale, id, { resource: {} });
  assert.equal(d.code, 'STEP_UP_REQUIRED');
  assert.equal(d.stepUpTier, 'standard');
  // no per-user grant can give the right to anyone else, at any level that would let them write it
  for (const level of ['create', 'write', 'decide', 'override'])
    for (const target of [
      { id: 'u-gm', role: 'GENERAL_MANAGER' },
      { id: 'u-am', role: 'ASSISTANT_MANAGER' },
      { id: 'u-mk', role: 'MARKETING' },
    ])
      no(az.canGrant(SA, target, { fn: 'cashBankReference', level, scope: 'ALL' }), 'NO_GRANT', `${target.role} ${level}`);
  assert.ok(NON_GRANTABLE.some((r) => r.fn === 'cashBankReference' && r.onlyRoles.length === 1 && r.onlyRoles[0] === 'SUPER_ADMIN'));
  // reading the number follows cashCollection read: Super Admin, General Manager, Assistant Manager and (in scope) Marketing hold it,
  // and the contract limits the field itself to the first three
  ok(az.authorize(GM, 'get_admin_cash_collections'));
  ok(az.authorize(AM, 'get_admin_cash_collections'));
});

test('a ticket file is read with ticket permission, any other stored file with catalogue permission (D-0261)', () => {
  for (const p of [SA, GM, AM, MK]) {
    const d = az.authorize(p, 'get_assets_id_content', { resource: { purpose: 'TICKET_ATTACHMENT' } });
    assert.equal(d.allow, true, p.role);
  }
  no(az.authorize(MK, 'get_assets_id_content', { resource: { purpose: 'PRODUCT_IMAGE' } }), 'NO_GRANT');
  no(az.authorize(MK, 'get_assets_id_content'), 'NO_GRANT');
});

test('P1-763 an upload purpose that is only the name of a built-in object property is refused, not an error', () => {
  for (const purpose of ['constructor', '__proto__', 'toString', 'hasOwnProperty', '', 'NOT_A_PURPOSE', ['PRODUCT_IMAGE'], null]) {
    no(az.authorize(GM, 'post_admin_assets_upload_intents', { purpose }), 'PURPOSE_UNMAPPED');
  }
});
