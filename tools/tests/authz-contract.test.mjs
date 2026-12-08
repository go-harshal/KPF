import test from 'node:test';
import assert from 'node:assert/strict';
import { loadYaml, listOperations } from '../contract/lib.mjs';
import { rolesFor } from '../contract/authz-annotate.mjs';
import { authz } from '../../packages/shared/src/index.js';

const doc = loadYaml('03_api_contract/KPF_OpenAPI_3.1.1_Complete_Contract_v1.1.yaml');
const ops = listOperations(doc);
const byId = Object.fromEntries(ops.map((o) => [o.op.operationId, o]));
const { OPERATIONS, POLICY, ROLES } = authz;

// Owner answer Q-11 (2026-12-08, revised): adminSession stays on these six customer operations in the contract. The owner has not
// defined what a management user would receive from a customer catalogue price quote (it needs a customer address and type) or from
// a customer upload, so the engine denies management principals on them (WRONG_PRINCIPAL). This list makes the open gap visible.
const KNOWN_DUAL_AUTH_MISMATCH = [
  'get_catalogue_categories',
  'get_catalogue_products',
  'get_catalogue_products_id',
  'get_catalogue_products_id_price',
  'post_assets_upload_intents',
  'post_assets_id_complete',
];

test('every contract operation has exactly one authz map entry and the map lists nothing else', () => {
  assert.equal(ops.length, 234);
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
      assert.equal(names.includes('adminSession'), KNOWN_DUAL_AUTH_MISMATCH.includes(id), `${id}: unexpected adminSession alternative`);
    }
    if (m.kind === 'self') assert.ok(names.includes('adminSession') || names.includes('bearerAuth'), id);
  }
  // the six dual-auth operations are denied to every management role by the engine until the owner defines the behaviour
  const az = authz.createAuthorizer({ stepUpMaxAgeSeconds: 300 });
  for (const id of KNOWN_DUAL_AUTH_MISMATCH) {
    for (const role of ROLES) {
      const d = az.authorize({ kind: 'management', id: 'u', role, status: 'active', mfaVerified: true }, id, {
        resource: { ownerId: 'u' },
      });
      assert.equal(d.code, 'WRONG_PRINCIPAL', `${role} ${id}`);
    }
  }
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

test('step-up operations: Blueprint list (price publication, user deletion, refunds, sensitive exports, key management) plus every delete-level operation (Q-13 reading)', () => {
  const stepUp = Object.entries(OPERATIONS)
    .filter(([, m]) => m.stepUp)
    .map(([id]) => id)
    .sort();
  assert.deepEqual(stepUp, [
    'post_admin_ads_id_archive',
    'post_admin_catalogue_categories_id_archive',
    'post_admin_catalogue_products_id_archive',
    'post_admin_exports',
    'post_admin_pricing_rules_id_publish',
    'post_admin_refunds',
    'post_admin_users_id_delete',
    'post_auth_admin_mfa_confirm',
    'post_auth_admin_mfa_enrol',
    'post_auth_logout_all',
    'put_admin_notification_providers_channel',
  ]);
  for (const id of stepUp) assert.equal(byId[id].op['x-authz-step-up'], true, id);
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
