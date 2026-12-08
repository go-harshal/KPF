import test from 'node:test';
import assert from 'node:assert/strict';
import { ROLES, MATRIX, OWNER_AMENDED, isVisible, visibleModules } from '../lib/permissions.js';

test('four fixed roles only', () => assert.deepEqual([...ROLES], ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING']));
test('every matrix row has a cell for every role', () => {
  for (const [k, row] of Object.entries(MATRIX)) for (const r of ROLES) assert.equal(typeof row[r], 'string', `${k}/${r}`);
});
test('Super Admin sees every module', () => assert.equal(visibleModules('SUPER_ADMIN').length, Object.keys(MATRIX).length));
test('General Manager cannot see refunds, and reads base prices, area/PIN and the audit log like Assistant Manager (owner Q-02, parity)', () => {
  assert.equal(isVisible('GENERAL_MANAGER', 'refunds'), false);
  for (const k of ['basePrice', 'areaPin', 'auditLog']) assert.equal(isVisible('GENERAL_MANAGER', k), true, k);
  assert.match(MATRIX.basePrice.GENERAL_MANAGER, /^Create\/edit\/publish/); // owner Q-02 and 2026-12-08 16:29 IST: General Manager creates, edits and publishes
  assert.match(MATRIX.basePrice.SUPER_ADMIN, /create, edit and publish/);
  assert.match(MATRIX.basePrice.ASSISTANT_MANAGER, /^Read-only/);
  assert.equal(isVisible('MARKETING', 'basePrice'), false);
});
test('Assistant Manager and General Manager see the same read-only modules (owner parity)', () => {
  const am = new Set(visibleModules('ASSISTANT_MANAGER'));
  for (const k of am) assert.equal(isVisible('GENERAL_MANAGER', k), true, `GM must see what AM sees: ${k}`);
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
