import assert from 'node:assert/strict';
import test from 'node:test';
import { grievanceActions, grievanceBody, isOverdue, privacyActions, privacyBody, rightsFailure } from '../lib/rights-rules.js';

const g = (status, extra = {}) => ({ id: 'g1', status, version: 2, escalationLevel: 1, ...extra });

test('grievance steps by status and level; read-only roles see none', () => {
  const w = { canWrite: true };
  assert.deepEqual(grievanceActions(g('OPEN'), w), ['acknowledge', 'escalate']);
  assert.deepEqual(grievanceActions(g('ACKNOWLEDGED'), w), ['resolve', 'escalate']);
  assert.deepEqual(grievanceActions(g('ACKNOWLEDGED', { escalationLevel: 3 }), w), ['resolve']);
  assert.deepEqual(grievanceActions(g('OPEN', { escalationLevel: 3 }), w), ['acknowledge']);
  assert.deepEqual(grievanceActions(g('RESOLVED'), w), []);
  assert.deepEqual(grievanceActions(g('OPEN'), { canWrite: false }), []);
});

test('grievance bodies: lengths and the version', () => {
  assert.deepEqual(grievanceBody('acknowledge', g('OPEN'), '  ').body, { expectedVersion: 2 });
  assert.deepEqual(grievanceBody('acknowledge', g('OPEN'), ' Seen ').body, { expectedVersion: 2, note: 'Seen' });
  assert.equal(grievanceBody('acknowledge', g('OPEN'), 'x'.repeat(501)).problem, 'NOTE_LENGTH');
  assert.equal(grievanceBody('resolve', g('ACKNOWLEDGED'), 'ab').problem, 'RESOLUTION_LENGTH');
  assert.equal(grievanceBody('resolve', g('ACKNOWLEDGED'), 'x'.repeat(2001)).problem, 'RESOLUTION_LENGTH');
  assert.deepEqual(grievanceBody('resolve', g('ACKNOWLEDGED'), 'Refund agreed').body, { expectedVersion: 2, resolution: 'Refund agreed' });
  assert.equal(grievanceBody('escalate', g('OPEN'), '').problem, 'REASON_LENGTH');
  assert.deepEqual(grievanceBody('escalate', g('OPEN'), 'No reply in time').body, { expectedVersion: 2, reason: 'No reply in time' });
});

test('overdue only when open work has a due time in the past', () => {
  const now = Date.parse('2026-12-13T10:00:00Z');
  assert.equal(isOverdue(g('OPEN', { dueAt: '2026-12-13T09:00:00Z' }), now), true);
  assert.equal(isOverdue(g('OPEN', { dueAt: '2026-12-13T11:00:00Z' }), now), false);
  assert.equal(isOverdue(g('RESOLVED', { dueAt: '2026-12-01T00:00:00Z' }), now), false);
  assert.equal(isOverdue(g('OPEN'), now), false);
});

test('privacy steps follow the API order and need Super Admin', () => {
  const d = { canDecide: true };
  assert.deepEqual(privacyActions({ status: 'RECEIVED' }, d), ['VERIFY_IDENTITY', 'REJECT']);
  assert.deepEqual(privacyActions({ status: 'IDENTITY_VERIFICATION' }, d), ['START', 'REJECT']);
  assert.deepEqual(privacyActions({ status: 'IN_PROGRESS' }, d), ['FULFIL', 'PARTIALLY_FULFIL', 'REJECT']);
  for (const s of ['FULFILLED', 'PARTIALLY_FULFILLED', 'REJECTED', 'WITHDRAWN']) assert.deepEqual(privacyActions({ status: s }, d), []);
  assert.deepEqual(privacyActions({ status: 'RECEIVED' }, { canDecide: false }), []);
});

test('privacy bodies: reason for reject and partly fulfil; hold and outcome only where the API takes them', () => {
  const r = { version: 5 };
  assert.deepEqual(privacyBody('VERIFY_IDENTITY', r, { reason: 'ignored', legalHold: 'ignored', outcome: 'ignored' }).body, {
    action: 'VERIFY_IDENTITY',
    expectedVersion: 5,
  });
  assert.deepEqual(privacyBody('FULFIL', r, { outcome: ' Data sent ' }).body, {
    action: 'FULFIL',
    expectedVersion: 5,
    outcomeSummary: 'Data sent',
  });
  assert.deepEqual(privacyBody('REJECT', r, { reason: 'ab' }).problems, ['REASON_LENGTH']);
  assert.deepEqual(
    privacyBody('PARTIALLY_FULFIL', r, { reason: 'Tax records kept', legalHold: 'GST law', outcome: 'Profile erased' }).body,
    {
      action: 'PARTIALLY_FULFIL',
      expectedVersion: 5,
      reason: 'Tax records kept',
      legalHoldReason: 'GST law',
      outcomeSummary: 'Profile erased',
    },
  );
  assert.deepEqual(privacyBody('REJECT', r, { reason: 'abc', legalHold: 'x'.repeat(501), outcome: 'y'.repeat(1001) }).problems, [
    'HOLD_LENGTH',
    'OUTCOME_LENGTH',
  ]);
});

test('failures map to a text key', () => {
  assert.equal(rightsFailure(412), 'stale');
  assert.equal(rightsFailure(409, 'IDENTITY_NOT_VERIFIED'), 'IDENTITY_NOT_VERIFIED');
  assert.equal(rightsFailure(409), 'conflict');
  assert.equal(rightsFailure(403), 'denied');
  assert.equal(rightsFailure(422), 'invalid');
  assert.equal(rightsFailure(500), 'failed');
});
