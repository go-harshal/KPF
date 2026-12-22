// Rules the request validator takes from the contract (the planned GAP-05 and GAP-06 checks). The API refuses a body with these
// validators before any handler sees it (test/operation-router.test.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { createBodyValidators, loadContract } from '../src/http/validators.js';

const contract = loadContract();
const validators = createBodyValidators(contract);
const accepts = (operationId, body) => validators.get(operationId).validate(body);
const enumOf = (name) => contract.components.schemas[name].enum;

test('GAP-05-01: a stock count is submitted with stock fields only', () => {
  const op = 'post_admin_inventory_stock_counts_id_submit';
  assert.equal(accepts(op, { expectedVersion: 1, note: 'counted' }), true);
  for (const extra of [{ consent: {} }, { password: 'x' }, { customerTypesRequested: ['TRADER'] }])
    assert.equal(accepts(op, { expectedVersion: 1, ...extra }), false, Object.keys(extra)[0]);
});

test('GAP-05-02: a business name is required from every customer type (D-0038)', () => {
  for (const operationId of ['post_auth_customer_register']) {
    const schema = contract.components.schemas.CustomerRegistrationRequest;
    assert.ok(schema.required.includes('businessName'), operationId);
  }
});

test('GAP-05-03: a cash decision that rejects needs a reason', () => {
  const op = 'post_admin_cash_collections_id_reject';
  assert.equal(accepts(op, { decision: 'REJECT' }), false);
  assert.equal(accepts(op, { decision: 'REJECT', reason: 'amount differs' }), true);
});

test('GAP-06-01: an order takes no note; On Hold is a status and partly fulfilled is not', () => {
  const order = { quoteId: 'q', quoteHash: 'h', acceptedTermsVersion: '1' };
  assert.equal(accepts('post_orders', order), true);
  assert.equal(accepts('post_orders', { ...order, note: 'ring the bell' }), false);
  assert.ok(enumOf('OrderStatus').includes('ON_HOLD'));
  assert.ok(!enumOf('OrderStatus').includes('PARTIALLY_FULFILLED'));
});

test('GAP-06-02: the account states', () => {
  for (const state of ['DRAFT', 'PENDING_EMAIL_VERIFICATION', 'PENDING_APPROVAL', 'ACTIVE', 'REJECTED', 'SUSPENDED', 'DEACTIVATED'])
    assert.ok(enumOf('AccountStatus').includes(state), state);
});

test('GAP-06-04: a price cannot be declared exclusive of GST, and the pricing class may be left out', () => {
  const rule = {
    productId: 'p',
    customerType: 'TRADER',
    pinCodeId: 'n',
    unitCode: 'KG',
    unitPricePaise: 100,
    effectiveFrom: '2027-01-01T00:00:00Z',
  };
  assert.equal(accepts('post_admin_pricing_rules', rule), true);
  assert.equal(accepts('post_admin_pricing_rules', { ...rule, gstInclusive: false }), false);
});

test('GAP-06-05: an actual weight can only be typed in; there is no scale source', () => {
  const op = 'post_admin_orders_id_set_actual_quantity';
  const body = { measuredQuantity: '1.5', unitCode: 'KG', measurementSource: 'MANUAL' };
  assert.equal(accepts(op, body), true);
  assert.equal(accepts(op, { ...body, measurementSource: 'SCALE' }), false);
});

test('GAP-15-02: nothing in the server or its scripts seeds the sample coupons', async () => {
  for (const folder of ['src', 'scripts']) {
    const root = new URL(`../${folder}/`, import.meta.url);
    for (const file of await readdir(root, { recursive: true })) {
      if (!file.endsWith('.js')) continue;
      assert.doesNotMatch(await readFile(new URL(file, root), 'utf8'), /['"`](WELCOME|VOLUME)[A-Z0-9_-]*['"`]/, `${folder}/${file}`);
    }
  }
});
