import test from 'node:test';
import assert from 'node:assert/strict';
import { handoffRules as r } from '../src/index.js';

const T0 = new Date('2026-12-09T06:00:00.000Z');
const at = (minutes) => new Date(T0.getTime() + minutes * 60000);
const link = (extra = {}) => ({ issuedAt: T0, expiresAt: at(60), redeemedAt: null, revokedAt: null, submittedAt: null, ...extra });

test('issue: no body or {} means the default lifetime; the contract bounds 5 to 1440 whole minutes', () => {
  assert.deepEqual(r.checkIssue(undefined), { ok: true, minutes: 60 });
  assert.deepEqual(r.checkIssue({}), { ok: true, minutes: 60 });
  assert.deepEqual(r.checkIssue({ expiresInMinutes: 5 }), { ok: true, minutes: 5 });
  assert.deepEqual(r.checkIssue({ expiresInMinutes: 1440 }), { ok: true, minutes: 1440 });
  for (const bad of [4, 1441, 0, -5, 30.5, '60', null, NaN])
    assert.deepEqual(r.checkIssue({ expiresInMinutes: bad }), { ok: false, reason: 'EXPIRY_NOT_VALID' }, String(bad));
  assert.equal(r.checkIssue([]).ok, false);
  assert.equal(r.checkIssue('x').ok, false);
});

test('state: not issued, active until it expires, redeemed while the session lasts, expired after', () => {
  assert.equal(r.stateOf(null, T0), 'NOT_ISSUED');
  assert.equal(r.stateOf(link(), at(59)), 'ACTIVE');
  assert.equal(r.stateOf(link(), at(60)), 'EXPIRED'); // the expiry instant itself is already too late
  const used = link({ redeemedAt: at(5), sessionExpiresAt: at(65) });
  assert.equal(r.stateOf(used, at(64)), 'REDEEMED');
  assert.equal(r.stateOf(used, at(65)), 'EXPIRED');
  // a redeemed link's own expiry no longer matters: the session decides
  assert.equal(r.stateOf(link({ expiresAt: at(10), redeemedAt: at(5), sessionExpiresAt: at(65) }), at(30)), 'REDEEMED');
});

test('state: revoked and submitted outrank everything else, and submitted outranks revoked', () => {
  assert.equal(r.stateOf(link({ revokedAt: at(1) }), at(2)), 'REVOKED');
  assert.equal(r.stateOf(link({ redeemedAt: at(1), sessionExpiresAt: at(61), revokedAt: at(2) }), at(3)), 'REVOKED');
  assert.equal(r.stateOf(link({ submittedAt: at(1) }), at(2)), 'SUBMITTED');
  assert.equal(r.stateOf(link({ submittedAt: at(1), revokedAt: at(0) }), at(2)), 'SUBMITTED');
  assert.equal(r.stateOf(link({ submittedAt: at(1) }), at(9999)), 'SUBMITTED');
});

test('lock, issue and revoke follow the state: only a waiting link or an open session locks the draft', () => {
  const rows = {
    NOT_ISSUED: { lock: false, issue: true, revoke: false },
    ACTIVE: { lock: true, issue: false, revoke: true },
    REDEEMED: { lock: true, issue: false, revoke: true },
    EXPIRED: { lock: false, issue: true, revoke: false },
    REVOKED: { lock: false, issue: true, revoke: false },
    SUBMITTED: { lock: false, issue: false, revoke: false },
  };
  assert.deepEqual(Object.keys(rows).sort(), Object.keys(r.STATES).sort());
  for (const [state, want] of Object.entries(rows)) {
    assert.equal(r.locksDraft(state), want.lock, `lock ${state}`);
    assert.equal(r.canIssue(state), want.issue, `issue ${state}`);
    assert.equal(r.canRevoke(state), want.revoke, `revoke ${state}`);
  }
});

test('lifetimes are counted from the moment given', () => {
  assert.equal(r.linkExpiry(T0, 90).getTime(), at(90).getTime());
  assert.equal(r.sessionExpiry(T0).getTime(), at(60).getTime());
});

const ADDRESS = { stateId: 's', districtId: 'd', talukaId: 't', villageCityId: 'v', pinCodeId: 'p1', addressLine1: 'Main road' };
const CURRENT = {
  fullName: 'Asha Verma',
  mobile: '+919876543210',
  email: 'asha@example.test',
  businessName: 'Verma Eggs',
  customerTypesRequested: ['TRADER'],
  address: ADDRESS,
  gstin: '22AAAAA0000A1Z5',
};

test('patch: a key the customer leaves out keeps its stored value; the PIN code follows the address', () => {
  const m = r.mergePatch(CURRENT, { businessName: 'Verma Poultry' });
  assert.equal(m.ok, true);
  assert.equal(m.body.customerData.businessName, 'Verma Poultry');
  assert.equal(m.body.customerData.fullName, 'Asha Verma');
  assert.equal(m.body.customerData.gstin, '22AAAAA0000A1Z5');
  assert.deepEqual(m.body.requestedCustomerTypes, ['TRADER']);
  assert.equal(m.body.marketingPinCodeId, 'p1');
  const moved = r.mergePatch(CURRENT, { address: { ...ADDRESS, pinCodeId: 'p2' } });
  assert.equal(moved.body.address.pinCodeId, 'p2');
  assert.equal(moved.body.marketingPinCodeId, 'p2', 'the second PIN field can never differ from the address');
});

test('patch: an empty change is refused, unknown keys are ignored, and the inputs are not changed', () => {
  assert.deepEqual(r.mergePatch(CURRENT, {}), { ok: false, reason: 'NOTHING_TO_CHANGE' });
  assert.deepEqual(r.mergePatch(CURRENT, { password: 'x', status: 'APPROVED', createdBy: 'me' }), {
    ok: false,
    reason: 'NOTHING_TO_CHANGE',
  });
  const before = JSON.stringify(CURRENT);
  r.mergePatch(CURRENT, { fullName: 'Other Name' });
  assert.equal(JSON.stringify(CURRENT), before);
});

test('patch: optional details that are not stored are left out of the body, not sent as null', () => {
  const noGstin = { ...CURRENT };
  delete noGstin.gstin;
  const m = r.mergePatch(noGstin, { fullName: 'Asha V' });
  assert.equal('gstin' in m.body.customerData, false);
  assert.equal('alternateMobile' in m.body.customerData, false);
});

test('attempt limits: every customer-side route has an hourly per-IP limit and the staff routes are not here', () => {
  assert.deepEqual(Object.keys(r.HANDOFF_ATTEMPT_POLICY).sort(), [
    'get_handoff_draft',
    'patch_handoff_draft',
    'post_handoff_email_verify',
    'post_handoff_redeem',
    'post_handoff_submit',
  ]);
  for (const p of Object.values(r.HANDOFF_ATTEMPT_POLICY)) {
    assert.equal(p.limits.length, 1);
    assert.equal(p.limits[0].key, 'ip');
    assert.equal(p.limits[0].windowSeconds, 3600);
    assert.ok(p.limits[0].max > 0);
  }
  assert.ok(r.HANDOFF_ATTEMPT_POLICY.post_handoff_submit.limits[0].max <= r.HANDOFF_ATTEMPT_POLICY.post_handoff_redeem.limits[0].max);
});

test('patch: the customer may change their email, mobile and address; those keys reach the merged body', () => {
  const m = r.mergePatch(CURRENT, { email: 'new@example.test', mobile: '9123456789', alternateMobile: '9000000000' });
  assert.equal(m.body.customerData.email, 'new@example.test');
  assert.equal(m.body.customerData.mobile, '9123456789');
  assert.equal(m.body.customerData.alternateMobile, '9000000000');
});
