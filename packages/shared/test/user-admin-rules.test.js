import test from 'node:test';
import assert from 'node:assert/strict';
import { userAdminRules as r } from '../src/index.js';

test('patch: unsupported fields are refused with a reason, never ignored', () => {
  for (const f of Object.keys(r.UNSUPPORTED_PATCH_FIELDS)) {
    const out = r.checkUserPatch({ [f]: 1 });
    assert.equal(out.ok, false, f);
    assert.equal(out.field, f);
  }
});

test('patch: name trimmed and bounded, role must be a management role, empty reports-to clears', () => {
  assert.deepEqual(r.checkUserPatch({ fullName: '  Ravi   Kumar ' }).value, { fullName: 'Ravi Kumar' });
  assert.equal(r.checkUserPatch({ fullName: 'R' }).reason, 'NAME_LENGTH');
  assert.equal(r.checkUserPatch({ role: 'OWNER' }).reason, 'ROLE_NOT_VALID');
  assert.equal(r.checkUserPatch({ reportsToUserId: '' }).value.reportsToUserId, null);
  assert.equal(r.checkUserPatch({ expectedVersion: 3 }).expectedVersion, 3);
  assert.equal(r.checkUserPatch({}).expectedVersion, null);
});

test('role change: the Super Admin role is fixed; a General Manager stays below its own line', () => {
  assert.equal(r.roleChangeProblem('SUPER_ADMIN', 'MARKETING', 'SUPER_ADMIN'), 'SUPER_ADMIN_ROLE_IS_FIXED');
  assert.equal(r.roleChangeProblem('SUPER_ADMIN', 'SUPER_ADMIN', 'MARKETING'), 'SUPER_ADMIN_ROLE_IS_FIXED');
  assert.equal(r.roleChangeProblem('SUPER_ADMIN', 'MARKETING', 'GENERAL_MANAGER'), null);
  assert.equal(r.roleChangeProblem('GENERAL_MANAGER', 'MARKETING', 'ASSISTANT_MANAGER'), null);
  assert.equal(r.roleChangeProblem('GENERAL_MANAGER', 'MARKETING', 'GENERAL_MANAGER'), 'ABOVE_YOUR_ROLE');
  assert.equal(r.roleChangeProblem('GENERAL_MANAGER', 'GENERAL_MANAGER', 'MARKETING'), 'ABOVE_YOUR_ROLE');
  assert.equal(r.roleChangeProblem('ASSISTANT_MANAGER', 'MARKETING', 'ASSISTANT_MANAGER'), 'NOT_PERMITTED');
  assert.equal(r.roleChangeProblem('ASSISTANT_MANAGER', 'MARKETING', 'MARKETING'), null, 'no change is no problem');
});

test('reporting lines follow PRD 5.3', () => {
  assert.equal(r.reportsToProblem('ASSISTANT_MANAGER', 'GENERAL_MANAGER'), null);
  assert.equal(r.reportsToProblem('ASSISTANT_MANAGER', 'ASSISTANT_MANAGER'), 'REPORTS_TO_ROLE_NOT_ALLOWED');
  assert.equal(r.reportsToProblem('MARKETING', 'ASSISTANT_MANAGER'), null);
  assert.equal(r.reportsToProblem('MARKETING', 'MARKETING'), 'REPORTS_TO_ROLE_NOT_ALLOWED');
  assert.equal(r.reportsToProblem('GENERAL_MANAGER', 'SUPER_ADMIN'), 'REPORTS_TO_ROLE_NOT_ALLOWED');
  assert.equal(r.reportsToProblem('GENERAL_MANAGER', null), null);
});

test('status moves: not oneself, never the Super Admin, only from the right state', () => {
  const ok = { targetRole: 'MARKETING', targetStatus: 'ACTIVE', isSelf: false };
  assert.equal(r.statusChangeProblem({ ...ok, action: 'deactivate' }), null);
  assert.equal(r.statusChangeProblem({ ...ok, action: 'deactivate', isSelf: true }), 'SELF_ACTION');
  assert.equal(r.statusChangeProblem({ ...ok, action: 'deactivate', targetRole: 'SUPER_ADMIN' }), 'SUPER_ADMIN_ROLE_IS_FIXED');
  assert.equal(r.statusChangeProblem({ ...ok, action: 'deactivate', targetStatus: 'DEACTIVATED' }), 'NOT_ACTIVE');
  assert.equal(r.statusChangeProblem({ ...ok, action: 'reactivate', targetStatus: 'DEACTIVATED' }), null);
  assert.equal(r.statusChangeProblem({ ...ok, action: 'reactivate' }), 'NOT_DEACTIVATED');
  assert.equal(r.statusChangeProblem({ ...ok, action: 'delete' }), 'UNKNOWN_ACTION');
});
