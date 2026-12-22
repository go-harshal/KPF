import test from 'node:test';
import assert from 'node:assert/strict';
import { assignmentBody, endBody, untilOf } from '../lib/pin-rules.js';

const now = new Date('2026-12-22T06:00:00.000Z');
const existing = {
  id: 'a1',
  marketingUserId: 'u1',
  pinCodeIds: ['p1'],
  status: 'ACTIVE',
  effectiveFrom: '2026-12-01T00:00:00.000Z',
  effectiveTo: null,
};

test('P1-575 the save body: the last day is kept whole in Indian time, no end is said outright on a change, and ended access restarts now', () => {
  assert.deepEqual(assignmentBody({ userId: 'u1', pinIds: ['p1'], until: '', existing: null }), {
    marketingUserId: 'u1',
    pinCodeIds: ['p1'],
  });
  assert.equal(
    assignmentBody({ userId: 'u1', pinIds: ['p1'], until: '2026-12-31', existing: null }).effectiveTo,
    '2026-12-31T18:29:59.000Z',
  );
  assert.equal(assignmentBody({ userId: 'u1', pinIds: ['p1'], until: '', existing }).effectiveTo, null);
  const again = assignmentBody({ userId: 'u1', pinIds: ['p2'], until: '', existing: { ...existing, status: 'ENDED' }, now });
  assert.equal(again.effectiveFrom, now.toISOString());
  assert.equal(untilOf({ effectiveTo: '2026-12-31T18:29:59.000Z' }, now), '2026-12-31');
  assert.equal(untilOf({ effectiveTo: '2026-01-01T00:00:00.000Z' }, now), '');
});

test('P1-576 ending access keeps the codes and ends now, also for an assignment that has not started', () => {
  assert.deepEqual(endBody(existing, now), { marketingUserId: 'u1', pinCodeIds: ['p1'], effectiveTo: now.toISOString() });
  const later = endBody({ ...existing, effectiveFrom: '2027-01-01T00:00:00.000Z' }, now);
  assert.ok(new Date(later.effectiveFrom) < new Date(later.effectiveTo));
});
