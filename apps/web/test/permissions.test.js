import test from 'node:test';
import assert from 'node:assert/strict';
import { ROLES, MATRIX, OWNER_AMENDED, isVisible, visibleModules } from '../lib/permissions.js';

test('four fixed roles only', () => assert.deepEqual([...ROLES], ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING']));
test('every matrix row has a cell for every role', () => {
  for (const [k, row] of Object.entries(MATRIX)) for (const r of ROLES) assert.equal(typeof row[r], 'string', `${k}/${r}`);
});
test('Super Admin sees every module', () => assert.equal(visibleModules('SUPER_ADMIN').length, Object.keys(MATRIX).length));
test('General Manager cannot see area/PIN master, refunds or audit log by default, but can read base prices (owner Q-02)', () => {
  for (const k of ['areaPin', 'refunds', 'auditLog']) assert.equal(isVisible('GENERAL_MANAGER', k), false, k);
  assert.equal(isVisible('GENERAL_MANAGER', 'basePrice'), true);
  assert.match(MATRIX.basePrice.GENERAL_MANAGER, /^Read-only/); // never an edit cell
});
test('Marketing sees only onboarding drafts, coupons, own orders, cash collection and own tickets', () => {
  assert.deepEqual(visibleModules('MARKETING').sort(), ['cashCollection', 'coupons', 'endUsers', 'orders', 'tickets']);
});
test('Assistant Manager cannot see refunds or onboarding approval but can read the audit log (owner Q-17)', () => {
  for (const k of ['refunds', 'onboardingApproval']) assert.equal(isVisible('ASSISTANT_MANAGER', k), false, k);
  assert.equal(isVisible('ASSISTANT_MANAGER', 'orders'), true);
  assert.equal(isVisible('ASSISTANT_MANAGER', 'auditLog'), true);
});
test('every owner-amended cell exists and cites an owner answer', () => {
  for (const [key, role, q] of OWNER_AMENDED) {
    assert.equal(typeof MATRIX[key]?.[role], 'string', `${key}/${role}`);
    assert.match(MATRIX[key][role], new RegExp(`\\(owner ${q}|owner ${q}[;)]`), `${key}/${role} must mention ${q}`);
  }
});
test('unknown role or module is hidden', () => {
  assert.deepEqual(visibleModules('ROOT'), []);
  assert.equal(isVisible('SUPER_ADMIN', 'nope'), false);
});
