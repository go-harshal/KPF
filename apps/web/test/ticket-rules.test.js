import test from 'node:test';
import assert from 'node:assert/strict';
import { authz } from '@kpf/shared';
import {
  TICKET_ROLE_RANK,
  assigneeRolesFor,
  canActOnTicket,
  canAssignTickets,
  checkTargetsForm,
  escalationTargets,
  checkPolicyForm,
} from '../lib/ticket-rules.js';

const az = authz.createAuthorizer({ stepUpMaxAgeSeconds: 300, criticalStepUpMaxAgeSeconds: 120, clock: () => 1_800_000_000_000 });
const person = (role) => ({
  kind: 'management',
  id: `u-${role}`,
  role,
  status: 'active',
  mfaVerified: true,
  recentAuthAt: 1_800_000_000_000 - 10_000,
});
const ROLES = ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING'];

test('ticket buttons: the helper agrees with the real engine for every role, level and action', () => {
  for (const role of ROLES) {
    for (const level of [1, 2, 3]) {
      const resource = { level, createdBy: 'c-1' };
      for (const op of [
        'post_admin_tickets_id_messages',
        'post_admin_tickets_id_resolve',
        'post_admin_tickets_id_reopen',
        'post_admin_tickets_id_escalate',
      ]) {
        assert.equal(canActOnTicket(role, level), az.authorize(person(role), op, { resource }).allow, `${role} L${level} ${op}`);
      }
    }
  }
});

test('ticket buttons: assign follows the decide grant, as in the engine', () => {
  for (const role of ROLES) {
    assert.equal(
      canAssignTickets(role),
      az.authorize(person(role), 'post_admin_tickets_id_assign', { resource: { level: 1, createdBy: 'c-1' } }).allow,
      role,
    );
  }
});

test('ticket buttons: a role with a level ceiling gets nothing for an unknown or missing level; unknown roles get nothing', () => {
  for (const role of ['GENERAL_MANAGER', 'ASSISTANT_MANAGER']) {
    assert.equal(canActOnTicket(role, undefined), false, role);
    assert.equal(canActOnTicket(role, 0), false, role);
    assert.equal(canActOnTicket(role, 4), false, role);
  }
  assert.equal(canActOnTicket('NOBODY', 1), false);
  assert.equal(canActOnTicket('MARKETING', 1), false);
  // Super Admin has no ceiling in the policy, so the engine allows any level; the helper matches it.
  assert.equal(canActOnTicket('SUPER_ADMIN', 3), true);
});

test('ticket assignee roles and escalation targets', () => {
  assert.deepEqual(TICKET_ROLE_RANK, { ASSISTANT_MANAGER: 1, GENERAL_MANAGER: 2, SUPER_ADMIN: 3 });
  assert.deepEqual(assigneeRolesFor(1), ['ASSISTANT_MANAGER', 'GENERAL_MANAGER', 'SUPER_ADMIN']);
  assert.deepEqual(assigneeRolesFor(2), ['GENERAL_MANAGER', 'SUPER_ADMIN']);
  assert.deepEqual(assigneeRolesFor(3), ['SUPER_ADMIN']);
  assert.deepEqual(escalationTargets(1), [2, 3]);
  assert.deepEqual(escalationTargets(2), [3]);
  assert.deepEqual(escalationTargets(3), []);
});

test('ticket targets form: blank means none; only whole hours from 1 to 720', () => {
  const read = (values) => checkTargetsForm((name) => values[name]);
  const ok = read({ NORMAL_respondHours: ' 4 ', NORMAL_resolveHours: '72' });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.value.targets.NORMAL, { respondHours: 4, resolveHours: 72 });
  assert.deepEqual(ok.value.targets.URGENT, { respondHours: null, resolveHours: null });
  for (const bad of ['0', '721', '1.5', '-1', 'x']) assert.equal(read({ LOW_resolveHours: bad }).ok, false, bad);
});

test('the support policy form: blanks mean none, numbers are whole and bounded, working hours need days and a span', () => {
  const typed = (over) => (name) => over[name];
  const empty = checkPolicyForm(typed({}), []);
  assert.equal(empty.ok, true);
  assert.deepEqual(empty.value.escalateAfterHours.URGENT, { L2: null, L3: null });
  assert.deepEqual([empty.value.reopen, empty.value.workingHours], [{ staffDays: null, customerDays: null }, null]);
  const full = checkPolicyForm(
    typed({ HIGH_L2: ' 4 ', customerDays: '7', useHours: 'on', from: '10:00', to: '18:00', skipClosedDays: 'on' }),
    ['SUN', 'MON'],
  );
  assert.equal(full.value.escalateAfterHours.HIGH.L2, 4);
  assert.deepEqual(full.value.workingHours, { days: ['MON', 'SUN'], from: '10:00', to: '18:00', skipClosedDays: true });
  for (const over of [{ LOW_L2: '0' }, { NORMAL_L3: '721' }, { customerDays: '91' }, { staffDays: '1.5' }])
    assert.deepEqual(checkPolicyForm(typed(over), []), { ok: false, problem: 'number' }, JSON.stringify(over));
  for (const [over, days] of [
    [{ useHours: 'on', from: '10:00', to: '18:00' }, []],
    [{ useHours: 'on', from: '18:00', to: '10:00' }, ['MON']],
    [{ useHours: 'on', from: '', to: '18:00' }, ['MON']],
  ])
    assert.deepEqual(checkPolicyForm(typed(over), days), { ok: false, problem: 'hours' });
});
