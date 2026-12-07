import test from 'node:test';
import assert from 'node:assert/strict';
import { ROLES, MATRIX, isVisible, visibleModules } from '../lib/permissions.js';

test('four fixed roles only', () => assert.deepEqual([...ROLES], ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING']));
test('every matrix row has a cell for every role', () => {
  for (const [k, row] of Object.entries(MATRIX)) for (const r of ROLES) assert.equal(typeof row[r], 'string', `${k}/${r}`);
});
test('Super Admin sees every module', () => assert.equal(visibleModules('SUPER_ADMIN').length, Object.keys(MATRIX).length));
test('General Manager cannot see base prices, area/PIN master, refunds or audit log by default', () => {
  for (const k of ['basePrice', 'areaPin', 'refunds', 'auditLog']) assert.equal(isVisible('GENERAL_MANAGER', k), false, k);
});
test('Marketing sees only onboarding drafts, coupons, own orders, cash collection and own tickets', () => {
  assert.deepEqual(visibleModules('MARKETING').sort(), ['cashCollection', 'coupons', 'endUsers', 'orders', 'tickets']);
});
test('Assistant Manager cannot see refunds, audit log or onboarding approval', () => {
  for (const k of ['refunds', 'auditLog', 'onboardingApproval']) assert.equal(isVisible('ASSISTANT_MANAGER', k), false, k);
  assert.equal(isVisible('ASSISTANT_MANAGER', 'orders'), true);
});
test('unknown role or module is hidden', () => {
  assert.deepEqual(visibleModules('ROOT'), []);
  assert.equal(isVisible('SUPER_ADMIN', 'nope'), false);
});
