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

// ---- creating staff by invitation (D-0188) ------------------------------------------------------------------------------------
const NEW = { fullName: '  Asha   Verma ', email: ' Asha.Verma@Example.com ', mobile: '+919876543210', role: 'MARKETING' };

test('create: a good body is cleaned, the address and number get their keys, and the report line is optional', () => {
  const out = r.checkUserCreate(NEW, { actorRole: 'SUPER_ADMIN' });
  assert.equal(out.ok, true);
  assert.deepEqual(out.value, {
    fullName: 'Asha Verma',
    email: 'Asha.Verma@Example.com',
    emailKey: 'asha.verma@example.com',
    mobile: '+919876543210',
    mobileKey: '9876543210',
    role: 'MARKETING',
    reportsToUserId: null,
  });
  assert.equal(r.checkUserCreate({ ...NEW, reportsToUserId: '' }, { actorRole: 'SUPER_ADMIN' }).value.reportsToUserId, null);
  assert.equal(r.checkUserCreate({ ...NEW, reportsToUserId: 'abc' }, { actorRole: 'SUPER_ADMIN' }).value.reportsToUserId, 'abc');
  assert.equal(r.checkUserCreate({ ...NEW, mobile: '9876543210' }, { actorRole: 'SUPER_ADMIN' }).value.mobile, '+919876543210');
});

test('create: each bad field is named with a fixed reason', () => {
  const as = (change) => r.checkUserCreate({ ...NEW, ...change }, { actorRole: 'SUPER_ADMIN' });
  assert.deepEqual([as({ fullName: 'A' }).field, as({ fullName: 'A' }).reason], ['fullName', 'NAME_LENGTH']);
  assert.equal(as({ fullName: 7 }).reason, 'NAME_LENGTH');
  assert.equal(as({ fullName: 'x'.repeat(121) }).reason, 'NAME_LENGTH');
  assert.deepEqual([as({ email: 'nobody' }).field, as({ email: 'nobody' }).reason], ['email', 'EMAIL_NOT_VALID']);
  assert.equal(as({ email: undefined }).reason, 'EMAIL_NOT_VALID');
  assert.equal(as({ mobile: '12345' }).reason, 'NOT_AN_INDIAN_MOBILE');
  assert.equal(as({ mobile: '+44 7700 900123' }).reason, 'NOT_AN_INDIAN_MOBILE');
  assert.equal(as({ role: 'OWNER' }).reason, 'ROLE_NOT_VALID');
  assert.equal(as({ role: undefined }).reason, 'ROLE_NOT_VALID');
  assert.deepEqual([as({ reportsToUserId: 5 }).field, as({ reportsToUserId: 5 }).reason], ['reportsToUserId', 'ID_NOT_VALID']);
});

test('create: fields the system does not honour are refused loudly, and a new person can only start pending', () => {
  const as = (change) => r.checkUserCreate({ ...NEW, ...change }, { actorRole: 'SUPER_ADMIN' });
  assert.deepEqual([as({ permissions: {} }).field, as({ permissions: {} }).reason], ['permissions', 'ROLE_MATRIX_IS_FIXED']);
  assert.equal(as({ assignedPinCodeIds: ['a'] }).reason, 'USE_PIN_ASSIGNMENT_OPERATIONS');
  assert.equal(as({ assignedPinCodeIds: [] }).ok, true, 'an empty list says nothing');
  assert.equal(as({ status: 'ACTIVE' }).reason, 'NEW_STAFF_START_PENDING');
  assert.equal(as({ status: 'PENDING_ACTIVATION' }).ok, true);
});

test('create: Super Admin gives the three lower roles; a General Manager only the two below it; nobody makes a second Super Admin', () => {
  for (const role of ['GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING'])
    assert.equal(r.roleCreateProblem('SUPER_ADMIN', role), null, role);
  assert.equal(r.roleCreateProblem('SUPER_ADMIN', 'SUPER_ADMIN'), 'SUPER_ADMIN_ROLE_IS_FIXED');
  assert.equal(r.roleCreateProblem('GENERAL_MANAGER', 'SUPER_ADMIN'), 'SUPER_ADMIN_ROLE_IS_FIXED');
  assert.equal(r.roleCreateProblem('GENERAL_MANAGER', 'GENERAL_MANAGER'), 'ABOVE_YOUR_ROLE');
  assert.equal(r.roleCreateProblem('GENERAL_MANAGER', 'ASSISTANT_MANAGER'), null);
  assert.equal(r.roleCreateProblem('GENERAL_MANAGER', 'MARKETING'), null);
  assert.equal(r.roleCreateProblem('ASSISTANT_MANAGER', 'MARKETING'), 'NOT_PERMITTED');
  assert.equal(r.roleCreateProblem('MARKETING', 'MARKETING'), 'NOT_PERMITTED');
  const refused = r.checkUserCreate({ ...NEW, role: 'GENERAL_MANAGER' }, { actorRole: 'GENERAL_MANAGER' });
  assert.deepEqual(refused, { ok: false, field: 'role', reason: 'ABOVE_YOUR_ROLE', forbidden: true });
  assert.equal(r.checkUserCreate({ ...NEW, role: 'SUPER_ADMIN' }, { actorRole: 'SUPER_ADMIN' }).forbidden, true);
  assert.equal(
    r.checkUserCreate(NEW, { actorRole: 'MARKETING' }).forbidden,
    true,
    'no actor role, or a role with no create right, gives nothing',
  );
  assert.equal(r.checkUserCreate(NEW, {}).forbidden, true);
});

test('activation: the link lasts 24 hours and two-step verification is mandatory for Super Admin and General Manager only', () => {
  const at = new Date('2026-12-17T10:00:00.000Z');
  assert.equal(r.activationExpiry(at).toISOString(), '2026-12-18T10:00:00.000Z');
  assert.equal(r.STAFF_ACTIVATION_MINUTES, 1440);
  assert.equal(r.mfaSetupRequired('SUPER_ADMIN'), true);
  assert.equal(r.mfaSetupRequired('GENERAL_MANAGER'), true);
  assert.equal(r.mfaSetupRequired('ASSISTANT_MANAGER'), false);
  assert.equal(r.mfaSetupRequired('MARKETING'), false);
  assert.equal(r.mfaSetupRequired('MARKETING', true), true, 'Super Admin may switch it on for the others');
});

test('checkEmailChange: the address is trimmed and keyed; an empty, missing or malformed one is refused', () => {
  assert.deepEqual(r.checkEmailChange({ email: ' New.Name@Example.com ' }), {
    ok: true,
    value: { email: 'New.Name@Example.com', emailKey: 'new.name@example.com' },
  });
  for (const body of [{}, { email: '' }, { email: 'nobody' }, { email: 5 }, null])
    assert.deepEqual(r.checkEmailChange(body), { ok: false, field: 'email', reason: 'EMAIL_NOT_VALID' });
});
