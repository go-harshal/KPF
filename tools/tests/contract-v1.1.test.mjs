import test from 'node:test';
import assert from 'node:assert/strict';
import { loadYaml, listOperations, structuralChecks } from '../contract/lib.mjs';

const v10 = loadYaml('03_api_contract/KPF_OpenAPI_3.1.1_Complete_Contract_v1.0.yaml');
const v11 = loadYaml('03_api_contract/KPF_OpenAPI_3.1.1_Complete_Contract_v1.1.yaml');
const ops10 = listOperations(v10),
  ops11 = listOperations(v11);
const S = v11.components.schemas;
const byId = Object.fromEntries(ops11.map((o) => [o.op.operationId, o]));

test('v1.1 is structurally valid and counts are as migrated', () => {
  const r = structuralChecks(v11);
  assert.deepEqual(r.errors, []);
  assert.equal(r.counts.operations, 291);
  assert.equal(v11.info.version, '1.1.0-draft.109');
});
test('a description written for one field is on that field only (the migration must not edit objects that several fields share)', () => {
  const seen = new Map();
  (function walk(node, path) {
    if (node && typeof node === 'object') {
      if (typeof node.description === 'string' && /PRIVACY_REQUEST_DUE_DAYS|next deadline not yet met/.test(node.description))
        seen.set(node.description, [...(seen.get(node.description) ?? []), path]);
      for (const [k, v] of Object.entries(node)) walk(v, `${path}/${k}`);
    }
  })(v11, '');
  for (const [text, paths] of seen) assert.equal(paths.length, 1, `${text.slice(0, 40)} appears on ${paths.join(', ')}`);
});
test('no v1.0 operationId was dropped or re-pathed', () => {
  for (const o of ops10) {
    const n = byId[o.op.operationId];
    assert.ok(n, `missing ${o.op.operationId}`);
    assert.equal(n.path, o.path);
    assert.equal(n.method, o.method);
  }
});
test('every operation carries x-permission-action and x-record-scope', () => {
  for (const o of ops11) {
    assert.ok(o.op['x-permission-action'], o.op.operationId);
    assert.ok(o.op['x-record-scope'], o.op.operationId);
  }
});
test('every x-idempotency-required POST or PATCH declares the Idempotency-Key header', () => {
  for (const o of ops11.filter((o) => o.op['x-idempotency-required'])) {
    assert.ok(['post', 'patch'].includes(o.method), o.op.operationId);
    assert.ok(JSON.stringify(o.op.parameters).includes('IdempotencyKey'), o.op.operationId);
  }
});
test('spec section 4 defects are corrected', () => {
  assert.equal(S.OrderActionRequest, undefined);
  assert.ok(!JSON.stringify(v11).includes('OnboardingSubmitRequest') || byId.post_admin_onboarding_drafts_id_submit);
  assert.equal(
    byId.post_admin_inventory_stock_counts_id_submit.op.requestBody.content['application/json'].schema.$ref,
    '#/components/schemas/StockCountSubmitRequest',
  );
  assert.ok(!byId.post_admin_catalogue_products.op.parameters.some((p) => p.in === 'query'));
  assert.ok(S.CustomerRegistrationRequest.required.includes('businessName'));
  assert.deepEqual(S.ExportRequest.properties.format.enum, ['XLSX']);
  assert.deepEqual(byId.post_admin_exports.op['x-required-roles'], ['SUPER_ADMIN']);
  assert.ok(!JSON.stringify(S).includes('WEIGHING_SCALE'));
  assert.ok(!JSON.stringify(S).includes('customerNote'));
  // Indian numbers only (owner 2026-12-08 17:57 IST, D-0086): the old open pattern is gone; see the dedicated test below.
  assert.ok(!JSON.stringify(S).includes('{7,15}'));
  assert.ok(
    !S.OrderStatus.enum.includes('PARTIALLY_FULFILLED') &&
      S.OrderStatus.enum.includes('ON_HOLD') &&
      S.OrderStatus.enum.includes('STOCK_EXCEPTION'),
  );
  assert.ok(!S.AccountStatus.enum.includes('DELETED'));
  assert.ok(!S.PriceRuleRequest.required.includes('pricingClassId'));
  assert.ok(!('taxInclusive' in S.PriceRuleRequest.properties));
  assert.deepEqual(S.CashDecisionRequest.then, { required: ['reason'] });
  assert.ok('note' in S.CashCollectionRequest.properties);
  assert.equal(S.TicketResource.properties.status.enum, undefined);
});
test('staff cannot submit onboarding: legacy admin submit is deprecated and hand-off submit is customer-only', () => {
  assert.equal(byId.post_admin_onboarding_drafts_id_submit.op.deprecated, true);
  assert.deepEqual(byId.post_handoff_submit.op.security, [{ handoffSession: [] }]);
  assert.equal(byId.post_handoff_redeem.op.security.length, 0);
});
test('financial export is the only SA-only export action; refunds stay SA-only', () => {
  assert.equal(byId.post_admin_exports.op['x-permission-action'], 'reports:financial-export');
  assert.deepEqual(byId.post_admin_refunds.op['x-required-roles'], v10.paths['/admin/refunds'].post['x-required-roles']);
});
test('new operations do not duplicate an existing method+path', () => {
  const seen = new Set();
  for (const o of ops11) {
    const k = o.method + ' ' + o.path;
    assert.ok(!seen.has(k), k);
    seen.add(k);
  }
});

test('owner decisions: SMS dropped, audit log read by Super Admin, General Manager and Assistant Manager (Q-17 and parity), export Super Admin only, customer can mark own order collected', () => {
  assert.ok(!JSON.stringify(v11).includes('SMS'));
  for (const id of ['get_admin_audit_events', 'get_admin_audit_events_id']) {
    assert.deepEqual(byId[id].op['x-required-roles'], ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER'], id); // equal read data (2026-12-08)
  }
  assert.deepEqual(byId.post_admin_audit_events_export.op['x-required-roles'], ['SUPER_ADMIN']);
  const c = byId.post_orders_id_collected;
  assert.equal(c.path, '/orders/{id}/collected');
  assert.deepEqual(c.op.security, [{ bearerAuth: [] }]);
  assert.equal(c.op['x-record-scope'], 'customer-owned');
  assert.equal(c.op['x-idempotency-required'], true);
  assert.deepEqual(S.NotificationTemplateResource.properties.channel.enum, ['IN_APP', 'PUSH', 'EMAIL']);
});

test('customer price quote takes the customer selection and returns the price quote, not the product (D-0072, owner 2026-12-08)', () => {
  const op = v11.paths['/catalogue/products/{id}/price'].get;
  const names = op.parameters.map((p) => p.name).sort();
  assert.deepEqual(names, ['addressId', 'customerType', 'id', 'previewCustomerType', 'previewPin', 'quantity', 'unitCode', 'variantId']);
  // a customer never sends a PIN: the PIN comes from the saved address
  assert.ok(!names.includes('pin') && !names.includes('pinCode'));
  const byName = Object.fromEntries(op.parameters.map((p) => [p.name, p]));
  assert.equal(byName.customerType.schema.$ref, '#/components/schemas/CustomerType');
  assert.equal(byName.quantity.schema.pattern, '^\\d+(\\.\\d+)?$');
  assert.equal(op.responses['200'].content['application/json'].schema.$ref, '#/components/schemas/PriceQuoteResourceEnvelope');
  assert.match(op.description, /409 with no price fields/);
  assert.match(op.description, /never returned/);
});

test('v1.1 contract: every mobile number input is Indian only (10 digits, optional +91); only the main mobile is checked for duplicates', () => {
  const S = v11.components.schemas;
  const INDIAN = '^(\\+91)?[0-9]{10}$';
  const inputs = [
    ['CustomerRegistrationRequest', 'mobile'],
    ['CustomerRegistrationRequest', 'alternateMobile'],
    ['AddressInput', 'contactMobile'],
    ['HandoffDraftPatchRequest', 'mobile'],
    ['HandoffDraftPatchRequest', 'alternateMobile'],
    ['CustomerProfilePatch', 'alternateMobile'],
    ['AddressPatchRequest', 'contactMobile'],
    ['UserCreateRequest', 'mobile'],
    ['UserPatchRequest', 'mobile'],
  ];
  for (const [schema, field] of inputs) assert.equal(S[schema].properties[field].pattern, INDIAN, `${schema}.${field}`);
  for (const [schema, field] of inputs.filter(([, f]) => f === 'alternateMobile'))
    assert.match(S[schema].properties[field].description, /Not compared with any other account/, `${schema}.${field}`);
  for (const [schema, field] of inputs.filter(([, f]) => f === 'mobile'))
    assert.match(S[schema].properties[field].description, /must not already belong to another account/, `${schema}.${field}`);
  const reg = v11.paths['/auth/customer/register'].post.description;
  assert.match(reg, /Only the main mobile is checked/);
  assert.match(reg, /alternateMobile is not compared/);
});

test('draft.9: sign-in, token and MFA text describes what the server does', () => {
  const sec = v11.components.securitySchemes.bearerAuth;
  assert.equal(sec.bearerFormat, 'opaque');
  assert.match(sec.description, /^Opaque access token \(not a JWT\)/);
  const enrol = byId.post_auth_admin_mfa_enrol.op.responses['200'].content['application/json'].schema.$ref;
  const confirm = byId.post_auth_admin_mfa_confirm.op.responses['200'].content['application/json'].schema.$ref;
  assert.match(enrol, /MfaEnrolResourceEnvelope$/);
  assert.match(confirm, /MfaConfirmResourceEnvelope$/);
  assert.deepEqual(S.MfaEnrolResource.required.includes('provisioning'), true);
  assert.equal(S.MfaConfirmResource.properties.recoveryCodes.minItems, 10);
  assert.equal(S.MfaConfirmResource.properties.recoveryCodes.maxItems, 10);
  const challenge = byId.post_auth_admin_mfa_challenge.op;
  assert.equal(challenge.responses['200'].content['application/json'].schema.oneOf.length, 2);
  assert.match(S.MfaChallengeRequest.properties.challengeId.description, /reauth/);
  const bank = byId.post_admin_cash_collections_id_bank_transaction_number.op;
  assert.match(bank.responses['412'].description, /expectedVersion/);
  assert.ok(!/If-Match/.test(bank.responses['412'].description));
  assert.match(byId.post_auth_customer_register.op.description, /PIN_NOT_SERVICEABLE/);
});

test('draft.19: the catalogue lists answer a page; the pricing class has two sources (D-0114)', () => {
  for (const id of ['get_catalogue_categories', 'get_catalogue_products']) {
    const ref = byId[id].op.responses['200'].content['application/json'].schema.$ref;
    assert.match(ref, /PageEnvelope$/, id);
    const names = byId[id].op.parameters.map((p) => p.name);
    assert.ok(names.includes('limit') && names.includes('cursor'), id);
  }
  assert.ok(byId.get_catalogue_products.op.parameters.some((p) => p.name === 'addressId'));
  assert.ok(S.ApprovalRequest.properties.pricingClassId);
  assert.ok(S.CustomerResource.properties.pricingClassId);
  assert.ok(byId.get_admin_pricing_class_defaults && byId.put_admin_pricing_class_defaults);
  assert.equal(byId.put_admin_pricing_class_defaults.method, 'put');
});

test('draft.20: the central stock location can be read and validated before opening stock (D-0115)', () => {
  assert.equal(byId.get_admin_inventory_location.method, 'get');
  assert.equal(byId.put_admin_inventory_location.method, 'put');
  assert.deepEqual(S.InventoryLocationRequest.required, ['name', 'address', 'validated']);
  assert.equal(S.InventoryLocationResource.properties.locationCode.const, 'CENTRAL');
  assert.match(byId.post_admin_inventory_opening_balance.op.description, /validat/i);
});

test('draft.21: an order can carry a reason and the amount a customer must accept (D-0116)', () => {
  assert.ok(S.OrderResource.properties.statusReason);
  assert.deepEqual(S.OrderResource.properties.pendingPrice.required, ['quoteId', 'quoteHash', 'previousTotalPaise', 'totalPaise', 'lines']);
  assert.match(byId.post_orders.op.description, /PENDING_APPROVAL/);
});

test('draft.23: offers show the code, stacking has defined values, coupons apply on cart, quote and order (D-0122)', () => {
  assert.equal(v11.components.schemas.OfferResource.properties.code.type, 'string');
  assert.deepEqual(v11.components.schemas.CouponMutationRequest.properties.stackingPolicy.enum, ['STACKABLE', 'EXCLUSIVE']);
  assert.match(v11.paths['/cart/coupons/validate'].post.description, /codes\[n\]/);
  assert.doesNotMatch(v11.paths['/orders/quote'].post.description, /COUPONS_NOT_AVAILABLE/);
});
