import test from 'node:test';
import assert from 'node:assert/strict';
import { pinAssignmentRules as r } from '../src/index.js';

const NOW = new Date('2026-12-09T06:00:00.000Z');
const U = 'a'.repeat(24);
const P1 = 'b'.repeat(24);
const P2 = 'c'.repeat(24);
const ok = (body) => r.checkAssignment(body, NOW);

test('a plain request is accepted; from defaults to now, to defaults to none', () => {
  const x = ok({ marketingUserId: U, pinCodeIds: [P1, P2] });
  assert.equal(x.ok, true);
  assert.deepEqual(x.value.pinCodeIds, [P1, P2]);
  assert.equal(x.value.effectiveFrom, NOW);
  assert.equal(x.value.effectiveTo, null);
});

test('identifiers are lower-cased so one place cannot be listed twice in two cases', () => {
  assert.equal(ok({ marketingUserId: U.toUpperCase(), pinCodeIds: [P1.toUpperCase(), P1] }).reason, 'PIN_LIST_HAS_DUPLICATES');
  assert.equal(ok({ marketingUserId: U.toUpperCase(), pinCodeIds: [P1.toUpperCase()] }).value.marketingUserId, U);
});

test('bad shapes are refused with a fixed reason', () => {
  assert.equal(ok(null).reason, 'BODY_NOT_VALID');
  assert.equal(ok([]).reason, 'BODY_NOT_VALID');
  assert.equal(ok({ pinCodeIds: [P1] }).reason, 'MARKETING_USER_NOT_VALID');
  assert.equal(ok({ marketingUserId: 'x', pinCodeIds: [P1] }).reason, 'MARKETING_USER_NOT_VALID');
  assert.equal(ok({ marketingUserId: U }).reason, 'PIN_LIST_NOT_VALID');
  assert.equal(ok({ marketingUserId: U, pinCodeIds: [] }).reason, 'PIN_LIST_NOT_VALID');
  assert.equal(ok({ marketingUserId: U, pinCodeIds: ['455001'] }).reason, 'PIN_LIST_NOT_VALID');
  assert.equal(
    ok({ marketingUserId: U, pinCodeIds: Array.from({ length: 501 }, (_, i) => i.toString(16).padStart(24, '0')) }).reason,
    'PIN_LIST_NOT_VALID',
  );
});

test('dates: must be real timestamps and the end must be after the start', () => {
  assert.equal(ok({ marketingUserId: U, pinCodeIds: [P1], effectiveFrom: 'tomorrow' }).reason, 'EFFECTIVE_FROM_NOT_VALID');
  assert.equal(ok({ marketingUserId: U, pinCodeIds: [P1], effectiveTo: 5 }).reason, 'EFFECTIVE_TO_NOT_VALID');
  assert.equal(ok({ marketingUserId: U, pinCodeIds: [P1], effectiveTo: NOW.toISOString() }).reason, 'EFFECTIVE_TO_NOT_AFTER_FROM');
  assert.equal(ok({ marketingUserId: U, pinCodeIds: [P1], effectiveTo: null }).ok, true);
});

test('state and effective pins follow the period and the active flag', () => {
  const day = 86400000;
  const doc = (o) => ({ active: true, pinCodeIds: [P1], effectiveFrom: new Date(NOW - day), effectiveTo: null, ...o });
  assert.equal(r.stateOf(doc({}), NOW), 'ACTIVE');
  assert.equal(r.stateOf(doc({ effectiveFrom: new Date(+NOW + day) }), NOW), 'SCHEDULED');
  assert.equal(r.stateOf(doc({ effectiveTo: NOW }), NOW), 'ENDED');
  assert.equal(r.stateOf(doc({ active: false }), NOW), 'ENDED');
  assert.deepEqual(r.effectivePins(doc({}), NOW), [P1]);
  assert.deepEqual(r.effectivePins(doc({ effectiveFrom: new Date(+NOW + day) }), NOW), []);
  assert.deepEqual(r.effectivePins(null, NOW), []);
});

test('a change keeps the stored dates the request leaves out, and still checks the end against the start', () => {
  const day = 86400000;
  const current = { effectiveFrom: new Date(+NOW + day), effectiveTo: new Date(+NOW + 3 * day) };
  const same = r.checkAssignment({ marketingUserId: U, pinCodeIds: [P1] }, NOW, current);
  assert.equal(same.ok, true);
  assert.equal(same.value.effectiveFrom, current.effectiveFrom, 'a scheduled start is not moved to now');
  assert.equal(same.value.effectiveTo, current.effectiveTo, 'an end date is not dropped');
  const nulled = r.checkAssignment({ marketingUserId: U, pinCodeIds: [P1], effectiveTo: null }, NOW, current);
  assert.equal(nulled.value.effectiveTo, current.effectiveTo, 'null counts as not given');
  // moving only the start past the stored end is refused, although the request names no end
  const late = r.checkAssignment(
    { marketingUserId: U, pinCodeIds: [P1], effectiveFrom: new Date(+NOW + 5 * day).toISOString() },
    NOW,
    current,
  );
  assert.equal(late.reason, 'EFFECTIVE_TO_NOT_AFTER_FROM');
  // a new assignment still defaults to now and no end
  assert.equal(r.checkAssignment({ marketingUserId: U, pinCodeIds: [P1] }, NOW).value.effectiveFrom, NOW);
});
