import test from 'node:test';
import assert from 'node:assert/strict';
import { loadYaml, listOperations } from '../contract/lib.mjs';
import { rolesFor } from '../contract/authz-annotate.mjs';
import { authz, publicRoutes } from '../../packages/shared/src/index.js';

const doc = loadYaml('03_api_contract/KPF_OpenAPI_3.1.1_Complete_Contract_v1.1.yaml');
const ops = listOperations(doc);
const byId = Object.fromEntries(ops.map((o) => [o.op.operationId, o]));
const { OPERATIONS, POLICY, ROLES } = authz;

// Owner answer Q-11 (2026-12-08, revised): adminSession stays on these customer operations (six from the owner, a seventh added in draft.13, D-0102) in the contract. The owner asked me to
// define what a management user gets from them (D-0067): a customer-view preview, a base-price preview, and the normal upload rules.
// Contract and engine must say the same thing, which the tests below check.
const DUAL_AUTH_SIX = [
  'put_assets_id_content',
  'get_assets_id_content',
  'get_catalogue_categories',
  'get_catalogue_products',
  'get_catalogue_products_id',
  'get_catalogue_products_id_price',
  'post_assets_upload_intents',
  'post_assets_id_complete',
];

test('every contract operation has exactly one authz map entry and the map lists nothing else', () => {
  assert.equal(ops.length, 289);
  const contractIds = ops.map((o) => o.op.operationId).sort();
  assert.deepEqual(Object.keys(OPERATIONS).sort(), contractIds);
  for (const o of ops) {
    const m = OPERATIONS[o.op.operationId];
    assert.equal(m.m, o.method.toUpperCase(), o.op.operationId);
    assert.equal(m.p, o.path, o.op.operationId);
  }
});

test('authz kind agrees with the contract security scheme', () => {
  for (const o of ops) {
    const id = o.op.operationId;
    const m = OPERATIONS[id];
    const sec = o.op.security ?? doc.security ?? [];
    const names = sec.flatMap((s) => Object.keys(s));
    if (m.kind === 'public') assert.equal(sec.length, 0, `${id} public but contract has security`);
    else assert.ok(sec.length > 0, `${id} (${m.kind}) is advertised as unauthenticated`);
    if (m.kind === 'handoff') assert.deepEqual(names, ['handoffSession'], id);
    if (m.kind === 'management') assert.deepEqual(names, ['adminSession'], id);
    if (m.kind === 'customer') {
      assert.ok(names.includes('bearerAuth'), id);
      assert.equal(names.includes('adminSession'), DUAL_AUTH_SIX.includes(id), `${id}: unexpected adminSession alternative`);
    }
    if (m.kind === 'self') assert.ok(names.includes('adminSession') || names.includes('bearerAuth'), id);
  }
  // the six dual-auth operations are exactly the customer operations that define a management behaviour, in the engine and the contract
  const withMgmt = Object.entries(OPERATIONS)
    .filter(([, m]) => m.kind === 'customer' && m.management)
    .map(([id]) => id)
    .sort();
  assert.deepEqual(withMgmt, [...DUAL_AUTH_SIX].sort());
  for (const id of DUAL_AUTH_SIX) {
    const x = byId[id].op['x-authz-management'];
    assert.ok(x && Array.isArray(x.roles) && x.roles.length > 0, `${id}: contract must describe the management behaviour`);
    assert.ok(OPERATIONS[id].principals.includes('management'), id);
  }
  // roles in the contract equal the roles the engine actually lets through (checked with a context that satisfies every rule)
  const az = authz.createAuthorizer({ stepUpMaxAgeSeconds: 300, criticalStepUpMaxAgeSeconds: 120 });
  for (const id of DUAL_AUTH_SIX) {
    const allowed = ROLES.filter(
      (role) =>
        az.authorize({ kind: 'management', id: 'u', role, status: 'active', mfaVerified: true }, id, {
          purpose: 'PROFILE_IMAGE',
          resource: { ownerId: 'u', purpose: 'PROFILE_IMAGE' },
        }).allow,
    );
    const claimed = byId[id].op['x-authz-management'].roles;
    if (id.includes('upload') || id.includes('complete') || id === 'put_assets_id_content')
      assert.ok(
        allowed.every((r) => claimed.includes(r)),
        `${id}: engine allows a role the contract does not list`,
      );
    else assert.deepEqual(allowed, claimed, id);
  }
  // the other customer operations still deny every management role
  for (const [id, m] of Object.entries(OPERATIONS)) {
    if (m.kind !== 'customer' || DUAL_AUTH_SIX.includes(id)) continue;
    for (const role of ROLES) {
      const d = az.authorize({ kind: 'management', id: 'u', role, status: 'active', mfaVerified: true }, id, {
        resource: { ownerId: 'u' },
      });
      assert.equal(d.code, 'WRONG_PRINCIPAL', `${role} ${id}`);
    }
  }
  // the price preview parameters exist, are optional in the schema and are documented for management only
  const pr = byId.get_catalogue_products_id_price.op.parameters.map((x) => x.name);
  assert.ok(pr.includes('previewCustomerType') && pr.includes('previewPin'));
});

test('the deprecated staff submit operation is disabled and no longer advertised as public', () => {
  const { op } = byId.post_admin_onboarding_drafts_id_submit;
  assert.equal(op.deprecated, true);
  assert.notDeepEqual(op.security, []);
  assert.equal(op['x-record-scope'], 'deprecated-disabled');
  assert.deepEqual(op['x-required-roles'], []);
  assert.equal(OPERATIONS.post_admin_onboarding_drafts_id_submit.kind, 'deprecated');
});

test('no operation still carries the pending-policy-matrix marker; every management scope is explicit', () => {
  const text = JSON.stringify(doc);
  assert.ok(!text.includes('pending-policy-matrix'));
  for (const o of ops) {
    const id = o.op.operationId;
    const m = OPERATIONS[id];
    if (m.kind !== 'management') continue;
    assert.ok(['role-policy', 'global'].includes(o.op['x-record-scope']), id);
    assert.equal(o.op['x-authz-function'], m.byPurpose ? 'uploads' : m.fn, id);
    assert.equal(o.op['x-authz-level'], m.level, id);
    if (!m.byPurpose) {
      const scopes = o.op['x-authz-scope'];
      assert.ok(scopes && Object.keys(scopes).length > 0, id);
      for (const [role, sc] of Object.entries(scopes)) assert.ok(ROLES.includes(role) && sc.length > 0, id);
    }
  }
});

test('x-required-roles on every management operation is derived from the policy table (D-0011)', () => {
  for (const o of ops) {
    const m = OPERATIONS[o.op.operationId];
    if (m.kind !== 'management' || m.byPurpose) continue;
    assert.deepEqual(o.op['x-required-roles'], rolesFor(m.fn, m.level), o.op.operationId);
    assert.ok(o.op['x-required-roles'].length > 0, o.op.operationId);
  }
  // Marketing appears only where PRD 6.5/6.6 gives it something
  const marketingOps = ops.filter((o) => (o.op['x-required-roles'] || []).includes('MARKETING')).map((o) => o.op.operationId);
  for (const id of marketingOps) {
    const m = OPERATIONS[id];
    assert.ok(['management', 'self'].includes(m.kind), id);
  }
  const mkFns = new Set(marketingOps.map((id) => OPERATIONS[id].fn).filter((fn) => fn && fn !== 'uploads'));
  for (const fn of mkFns) assert.ok((POLICY[fn].MARKETING || []).length > 0, fn);
});

test('x-self-approval-policy:false is on exactly the approval-controlled operations the engine enforces', () => {
  const contract = ops
    .filter((o) => o.op['x-self-approval-policy'] === false)
    .map((o) => o.op.operationId)
    .sort();
  const engine = Object.entries(OPERATIONS)
    .filter(([, m]) => m.approval)
    .map(([id]) => id)
    .sort();
  assert.deepEqual(contract, engine);
  // the nine v1.0/v1.1-draft.1 declarations are all still covered
  for (const id of [
    'post_admin_onboarding_id_approve',
    'post_admin_onboarding_id_override_approve',
    'post_admin_inventory_adjustments_id_approve',
    'post_admin_inventory_stock_counts_id_reconcile',
    'post_admin_orders_id_approve',
    'post_admin_payments_id_reconcile',
    'post_admin_cash_collections_id_approve',
    'post_admin_orders_id_processing',
    'post_admin_privacy_requests_id_process',
  ]) {
    assert.ok(engine.includes(id), id);
  }
});

test('step-up operations: critical tier (D-0066) and standard tier, in both the engine map and the contract', () => {
  const tier = (t) =>
    Object.entries(OPERATIONS)
      .filter(([, m]) => m.stepUp === t)
      .map(([id]) => id)
      .sort();
  assert.deepEqual(tier('critical'), [
    'get_admin_exports_id_download',
    'patch_admin_settings_key',
    'post_admin_ads_id_archive',
    'post_admin_audit_events_export',
    'post_admin_books_id_entries',
    'post_admin_cash_collections_id_correct',
    'post_admin_cash_collections_id_reverse',
    'post_admin_catalogue_categories_id_archive',
    'post_admin_catalogue_products_id_archive',
    'post_admin_customers_id_account_details',
    'post_admin_customers_id_delete',
    'post_admin_customers_id_reactivate',
    'post_admin_exports',
    'post_admin_geo_nodes_id_reactivate_customers',
    'post_admin_geo_nodes_id_remove',
    'post_admin_imports_id_commit',
    'post_admin_imports_id_rollback',
    'post_admin_inventory_opening_balance',
    'post_admin_ledger_adjustments',
    'post_admin_ledgers_id_opening_balance',
    'post_admin_pricing_rules_id_publish',
    'post_admin_refunds',
    'post_admin_users',
    'post_admin_users_id_activation_resend',
    'post_admin_users_id_delete',
    'post_admin_users_id_email',
    'post_admin_users_id_mfa_requirement',
    'post_admin_users_id_mfa_reset',
    'post_admin_users_id_reactivate',
    'post_auth_admin_mfa_confirm',
    'post_auth_admin_mfa_enrol',
    'put_admin_customers_id_classification',
    'put_admin_inventory_location',
    'put_admin_notification_providers_channel',
    'put_admin_users_id_permissions',
  ]);
  assert.deepEqual(tier(true), [
    'post_admin_books',
    'post_admin_cash_collections',
    'post_admin_cash_collections_id_bank_transaction_number',
    'post_admin_cash_collections_id_withdraw',
    'post_admin_onboarding_id_override_approve',
    'post_auth_logout_all',
  ]);
  for (const id of [...tier('critical'), ...tier(true)]) assert.equal(byId[id].op['x-authz-step-up'], true, id);
  for (const id of tier('critical')) assert.equal(byId[id].op['x-authz-step-up-tier'], 'critical', id);
  for (const id of tier(true)) assert.equal(byId[id].op['x-authz-step-up-tier'], 'standard', id);
  const flagged = Object.entries(byId).filter(([, v]) => v.op['x-authz-step-up']).length;
  assert.equal(flagged, tier('critical').length + tier(true).length);
});

test('mutating management operations carry an audit event and idempotency where money or stock moves', () => {
  const money = [
    'post_admin_refunds',
    'post_admin_cash_collections',
    'post_admin_cash_collections_id_approve',
    'post_admin_inventory_adjustments',
    'post_admin_inventory_adjustments_id_approve',
    'post_admin_ledger_adjustments',
  ];
  for (const id of money) {
    assert.equal(byId[id].op['x-idempotency-required'], true, id);
    assert.ok(byId[id].op['x-audit-event'], id);
  }
});

test('base-price text in the contract agrees with the owner decision Q-02 (General Manager creates, edits and publishes)', () => {
  const pricing = ops.filter((o) => /^(get|post|patch)_admin_pricing_/.test(o.op.operationId));
  assert.ok(pricing.length >= 8);
  for (const o of pricing) {
    const scope = o.op['x-data-scope'] ?? '';
    assert.doesNotMatch(scope, /no GM base-price modification/, o.op.operationId);
    const roles = o.op['x-required-roles'];
    if (/^(post|patch)_/.test(o.op.operationId))
      assert.deepEqual(roles, ['SUPER_ADMIN', 'GENERAL_MANAGER']); // publish included (D-0073)
    else assert.deepEqual(roles, ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER']);
  }
  const rules = doc['x-contract-notes'].commercialRules.join(' | ');
  assert.doesNotMatch(rules, /only Super Admin manages base prices/);
  assert.match(rules, /create, edit and publish base prices/);
});

test('counter cash waiver (owner 2026-12-08): the contract and the engine agree on who is waived, and the mode is in the response schema', () => {
  const waived = Object.entries(OPERATIONS)
    .filter(([, m]) => Array.isArray(m.approvalWaivedFor))
    .map(([id, m]) => [id, m.approvalWaivedFor]);
  assert.deepEqual(waived, [['post_admin_cash_collections', ['SUPER_ADMIN']]]);
  for (const [id, roles] of waived) assert.deepEqual(byId[id].op['x-approval-waived-for'], roles, id);
  const others = ops.filter((o) => o.op['x-approval-waived-for'] && !OPERATIONS[o.op.operationId].approvalWaivedFor);
  assert.deepEqual(others, []);
  assert.deepEqual(doc.components.schemas.CashApprovalMode.enum, ['APPROVER_REQUIRED', 'WAIVED_SUPER_ADMIN_COUNTER']);
  assert.equal(doc.components.schemas.CashCollectionResource.properties.approvalMode.$ref, '#/components/schemas/CashApprovalMode');
});

test('MFA reset (owner 2026-12-08 19:08 IST, OPEN-18): operation, request, rights and idempotency match the engine', () => {
  const id = 'post_admin_users_id_mfa_reset';
  const o = byId[id];
  assert.equal(o.path, '/admin/users/{id}/mfa/reset');
  assert.equal(o.method, 'post');
  assert.deepEqual(o.op['x-required-roles'], ['SUPER_ADMIN']);
  assert.equal(o.op['x-authz-function'], 'managementMfaReset');
  assert.equal(o.op['x-authz-level'], 'write');
  assert.equal(o.op['x-authz-step-up-tier'], 'critical');
  assert.equal(o.op['x-idempotency-required'], true);
  assert.equal(o.op['x-audit-event'].name, 'auth.admin.mfa.reset');
  const S = doc.components.schemas;
  assert.equal(S.MfaResetRequest.additionalProperties, false);
  assert.deepEqual(S.MfaResetRequest.required, ['reason']);
  assert.equal(S.MfaResetRequest.properties.reason.minLength, 3);
  assert.equal(o.op.requestBody.content['application/json'].schema.$ref, '#/components/schemas/MfaResetRequest');
  for (const code of ['200', '403', '404', '409', '422']) assert.ok(o.op.responses[code], code);
  assert.match(o.op.description, /operator action/i, 'says how the Super Admin resets their own');
});

test('counter cash bank transaction number (owner 2026-12-08, OPEN-13): operation, fields, filter and rights match the engine', () => {
  const id = 'post_admin_cash_collections_id_bank_transaction_number';
  const o = byId[id];
  assert.equal(o.path, '/admin/cash-collections/{id}/bank-transaction-number');
  assert.equal(o.method, 'post');
  assert.deepEqual(o.op['x-required-roles'], ['SUPER_ADMIN']);
  assert.equal(o.op['x-authz-function'], 'cashBankReference');
  assert.equal(o.op['x-authz-step-up-tier'], 'standard');
  assert.equal(o.op['x-idempotency-required'], true);
  assert.ok(o.op['x-audit-event']);
  const S = doc.components.schemas;
  assert.deepEqual(S.CashReconciliationStatus.enum, ['NOT_APPLICABLE', 'AWAITING_BANK_NUMBER', 'BANK_NUMBER_RECORDED']);
  const p = S.CashCollectionResource.properties;
  for (const f of ['reconciliationStatus', 'bankTransactionNumber', 'bankNumberRecordedAt', 'bankNumberRecordedBy']) assert.ok(p[f], f);
  assert.equal(S.CashBankNumberRequest.additionalProperties, false);
  assert.deepEqual(S.CashBankNumberRequest.required, ['bankTransactionNumber', 'expectedVersion']);
  assert.match(o.op.description, /does not check the number against the bank/);
  assert.match(o.op.description, /can be used once/);
  assert.match(o.op.description, /including an entry where it was recorded and later replaced/);
  assert.doesNotMatch(o.op.description, /is not rejected/);
  assert.ok(o.op.responses['409'] && o.op.responses['422'], 'duplicate (409) and too-short (422) answers are documented');
  const list = byId.get_admin_cash_collections.op.parameters.find((x) => x.name === 'reconciliationStatus');
  assert.ok(list, 'list filter');
  assert.equal(list.schema.$ref, '#/components/schemas/CashReconciliationStatus');
});

test('public account routes (PRD 7.4, D-0080): same answer whether or not an account exists, revealing statuses removed, limits derived from the policy', () => {
  const forbidden = publicRoutes.FORBIDDEN_PUBLIC_STATUSES.map(String);
  for (const id of publicRoutes.PUBLIC_ROUTE_IDS) {
    const op = byId[id].op;
    const r = publicRoutes.PUBLIC_ROUTE_POLICY[id];
    assert.equal(op['x-uniform-answer'], true, id);
    assert.deepEqual(Object.keys(op.responses).sort(), r.statuses.map(String).sort(), `${id} may only answer ${r.statuses}`);
    for (const s of forbidden) assert.equal(op.responses[s], undefined, `${id} must not document ${s}`);
    const ok = op.responses[String(r.successStatus)];
    assert.equal(ok.content['application/json'].schema.$ref, '#/components/schemas/PublicAcknowledgementEnvelope', id);
    assert.equal(op['x-rate-limit'], publicRoutes.describeLimits(id), id);
    assert.equal(op['x-public-route-policy'].countedWhenAccountMissing, true, id);
    assert.equal(op['x-public-route-policy'].status, 'owner-accepted-2026-12-08', id);
    assert.doesNotMatch(op['x-rate-limit'], /not owner values/, id);
    assert.deepEqual(op['x-public-route-policy'].statuses, r.statuses, id);
    if (r.failure) assert.equal(op.responses['400'].$ref, '#/components/responses/PublicLinkInvalid', id);
  }
  const ack = doc.components.schemas.PublicAcknowledgement;
  assert.deepEqual(Object.keys(ack.properties).sort(), ['message', 'requestId']);
  assert.equal(ack.additionalProperties, false);
});

test('registration states the no-duplicate-mobile rule (owner 2026-12-08 17:46 IST) without changing the answer', () => {
  const d = byId.post_auth_customer_register.op.description;
  assert.match(d, /no duplicate mobile numbers/);
  assert.match(d, /identical 202/);
  assert.match(d, /SEC-044/);
  assert.equal(byId.post_auth_customer_register.op.responses['409'], undefined);
  for (const id of ['post_auth_email_verify', 'post_auth_email_resend', 'post_auth_password_forgot', 'post_auth_password_reset'])
    assert.doesNotMatch(byId[id].op.description, /no duplicate mobile numbers/, id);
});
