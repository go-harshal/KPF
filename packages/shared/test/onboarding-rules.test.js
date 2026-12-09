import test from 'node:test';
import assert from 'node:assert/strict';
import { onboardingRules as r } from '../src/index.js';

const requested = ['TRADER', 'RESTAURANT'];
const approve = (over = {}) =>
  r.planReview({ action: 'APPROVE', status: 'PENDING_APPROVAL', requestedTypes: requested, approvedTypes: ['TRADER'], ...over });
const reject = (over = {}) =>
  r.planReview({
    action: 'REJECT',
    status: 'PENDING_APPROVAL',
    requestedTypes: requested,
    reason: 'Business name does not match the GSTIN',
    ...over,
  });
const override = (over = {}) =>
  r.planReview({
    action: 'OVERRIDE_APPROVE',
    status: 'REJECTED',
    requestedTypes: requested,
    reason: 'Documents checked in person',
    ...over,
  });

test('the four customer types are fixed', () => {
  assert.deepEqual([...r.CUSTOMER_TYPES], ['TRADER', 'RESTAURANT', 'SHOP_OWNER', 'CUSTOMER']);
});

test('approve: PENDING_APPROVAL becomes ACTIVE with the types chosen, in the order given', () => {
  const p = approve({ approvedTypes: ['RESTAURANT', 'TRADER'] });
  assert.deepEqual(
    { ...p },
    {
      ok: true,
      from: 'PENDING_APPROVAL',
      to: 'ACTIVE',
      decision: 'APPROVED',
      approvedTypes: ['RESTAURANT', 'TRADER'],
      reason: null,
      remarks: null,
    },
  );
});

test('approve: only types the customer asked for; at least one; no repeats; known names only', () => {
  assert.equal(approve({ approvedTypes: ['SHOP_OWNER'] }).code, 'TYPE_NOT_REQUESTED');
  assert.equal(approve({ approvedTypes: ['TRADER', 'SHOP_OWNER'] }).code, 'TYPE_NOT_REQUESTED');
  for (const bad of [[], undefined, null, 'TRADER', ['TRADER', 'TRADER'], ['ADMIN'], [1], ['trader']]) {
    const p = approve({ approvedTypes: bad });
    assert.equal(p.ok, false, JSON.stringify(bad));
    assert.equal(p.code, 'TYPES_NOT_VALID', JSON.stringify(bad));
    assert.equal(p.status, 422);
  }
});

test('approve: remarks are optional, trimmed, and at most 500 characters; blank means none', () => {
  assert.equal(approve({ remarks: '  Checked on site  ' }).remarks, 'Checked on site');
  assert.equal(approve({ remarks: '   ' }).remarks, null);
  assert.equal(approve({ remarks: 'x'.repeat(500) }).ok, true);
  const long = approve({ remarks: 'x'.repeat(501) });
  assert.equal(long.code, 'REMARKS_NOT_VALID');
  assert.equal(approve({ remarks: 5 }).code, 'REMARKS_NOT_VALID');
});

test('reject: PENDING_APPROVAL becomes REJECTED, nothing is approved, the reason is kept trimmed', () => {
  const p = reject({ reason: '  Mobile number could not be reached  ' });
  assert.equal(p.ok, true);
  assert.equal(p.to, 'REJECTED');
  assert.equal(p.decision, 'REJECTED');
  assert.deepEqual(p.approvedTypes, []);
  assert.equal(p.reason, 'Mobile number could not be reached');
});

test('reject and override: the reason is 5 to 1000 characters after trimming', () => {
  for (const make of [reject, override]) {
    assert.equal(make({ reason: '1234' }).code, 'REASON_REQUIRED');
    assert.equal(make({ reason: '     abcd     ' }).code, 'REASON_REQUIRED', 'spaces do not count');
    assert.equal(make({ reason: 'abcde' }).ok, true);
    assert.equal(make({ reason: 'x'.repeat(1000) }).ok, true);
    assert.equal(make({ reason: 'x'.repeat(1001) }).code, 'REASON_REQUIRED');
    for (const bad of [undefined, null, 12345, {}, []]) assert.equal(make({ reason: bad }).code, 'REASON_REQUIRED', JSON.stringify(bad));
    assert.equal(make({ reason: '1234' }).status, 422);
  }
});

test('override: REJECTED becomes ACTIVE with exactly the requested types', () => {
  const p = override();
  assert.deepEqual(
    { ...p },
    {
      ok: true,
      from: 'REJECTED',
      to: 'ACTIVE',
      decision: 'OVERRIDE_APPROVED',
      approvedTypes: ['TRADER', 'RESTAURANT'],
      reason: 'Documents checked in person',
      remarks: null,
    },
  );
});

test('override ignores any type list sent with it: the requested types are what is approved', () => {
  assert.deepEqual(override({ approvedTypes: ['CUSTOMER'] }).approvedTypes, ['TRADER', 'RESTAURANT']);
  assert.deepEqual(override({ approvedTypes: [] }).approvedTypes, ['TRADER', 'RESTAURANT']);
});

test('each decision needs its own starting state; anything else is a 409 that says which state was found', () => {
  for (const status of ['REJECTED', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED', 'DRAFT', 'PENDING_EMAIL_VERIFICATION', undefined]) {
    for (const p of [approve({ status }), reject({ status })]) {
      assert.equal(p.ok, false, String(status));
      assert.equal(p.status, 409);
      assert.equal(p.code, 'ONBOARDING_STATE_INVALID');
      assert.ok(p.detail.includes('PENDING_APPROVAL'));
    }
  }
  for (const status of ['PENDING_APPROVAL', 'ACTIVE', 'SUSPENDED', undefined]) {
    const p = override({ status });
    assert.equal(p.ok, false, String(status));
    assert.equal(p.code, 'ONBOARDING_STATE_INVALID');
  }
});

test('the state check comes before the field checks, so a stale click is a 409, not a 422', () => {
  assert.equal(approve({ status: 'ACTIVE', approvedTypes: [] }).code, 'ONBOARDING_STATE_INVALID');
  assert.equal(reject({ status: 'REJECTED', reason: '' }).code, 'ONBOARDING_STATE_INVALID');
});

test('a stored registration without a usable requested-type list is a data fault (409), never approved', () => {
  for (const requestedTypes of [undefined, [], ['TRADER', 'TRADER'], ['ALIEN']]) {
    for (const make of [approve, reject, override]) {
      const p = make({ requestedTypes });
      assert.equal(p.ok, false, JSON.stringify(requestedTypes));
      assert.equal(p.code, 'ONBOARDING_DATA_INVALID');
      assert.equal(p.status, 409);
    }
  }
});

test('an action nobody defined is a programming error, not a refusal', () => {
  assert.throws(() => r.planReview({ action: 'DELETE', status: 'PENDING_APPROVAL', requestedTypes: requested }), TypeError);
  assert.throws(() => r.planReview({ status: 'PENDING_APPROVAL', requestedTypes: requested }), TypeError);
});

test('decision names, actions and limits match the contract', () => {
  assert.deepEqual({ ...r.DECISION_OF }, { APPROVE: 'APPROVED', REJECT: 'REJECTED', OVERRIDE_APPROVE: 'OVERRIDE_APPROVED' });
  assert.deepEqual([...r.REVIEW_ACTIONS], ['APPROVE', 'REJECT', 'OVERRIDE_APPROVE']);
  assert.equal(r.REASON_MIN, 5);
  assert.equal(r.REASON_MAX, 1000);
  assert.equal(r.REMARKS_MAX, 500);
  assert.equal(r.HISTORY_MAX, 20);
});

test('maskMobile keeps the country code and the last four digits and never echoes odd text', () => {
  assert.equal(r.maskMobile('+919876543210'), '+91XXXXXX3210');
  for (const bad of [undefined, null, 9876543210, '9876543210', '+9198765432', '+9198765432100', '+91 9876543210', '+449876543210', '']) {
    assert.equal(r.maskMobile(bad), null, String(bad));
  }
});

test('validTypeList and cleanText', () => {
  assert.equal(r.validTypeList(['CUSTOMER']), true);
  assert.equal(r.validTypeList([...r.CUSTOMER_TYPES]), true);
  assert.equal(r.validTypeList([...r.CUSTOMER_TYPES, 'TRADER']), false);
  assert.equal(r.validTypeList([]), false);
  assert.equal(r.cleanText('  a b  '), 'a b');
  assert.equal(r.cleanText(5), null);
  assert.equal(r.cleanText(undefined), null);
});

const good = () => ({
  customerData: { fullName: ' Ravi Patel ', mobile: '+919876543210', email: ' Ravi@Example.com ', businessName: 'Patel Poultry' },
  requestedCustomerTypes: ['TRADER'],
});
const bad = (mutate) => {
  const x = good();
  mutate(x);
  return r.checkDraftData(x);
};

test('draft data: accepts a plain draft and returns trimmed text and the uniqueness keys', () => {
  const out = r.checkDraftData(good());
  assert.equal(out.ok, true);
  assert.equal(out.value.fullName, 'Ravi Patel');
  assert.equal(out.value.mobileKey, '9876543210');
  assert.equal(out.value.emailKey, 'ravi@example.com');
  assert.equal(out.value.email, 'Ravi@Example.com');
  assert.equal(out.value.alternateMobileKey, null);
  assert.deepEqual(out.value.customerTypesRequested, ['TRADER']);
});
test('draft data: refuses what the database would refuse, with the field and a fixed code', () => {
  assert.deepEqual(
    bad((x) => (x.customerData.fullName = 'A')),
    { ok: false, field: 'customerData.fullName', reason: 'FULL_NAME_NOT_VALID' },
  );
  assert.equal(bad((x) => (x.customerData.fullName = 'x'.repeat(121))).reason, 'FULL_NAME_NOT_VALID');
  assert.equal(bad((x) => (x.customerData.fullName = '   ')).reason, 'FULL_NAME_NOT_VALID');
  assert.equal(bad((x) => (x.customerData.businessName = 'B')).reason, 'BUSINESS_NAME_NOT_VALID');
  assert.equal(bad((x) => (x.customerData.businessName = 'x'.repeat(151))).reason, 'BUSINESS_NAME_NOT_VALID');
  assert.equal(bad((x) => (x.customerData.mobile = '98765 43210')).reason, 'MOBILE_NOT_VALID');
  assert.equal(bad((x) => (x.customerData.email = 'nope')).reason, 'EMAIL_NOT_VALID');
  assert.equal(bad((x) => (x.customerData.alternateMobile = '12345')).reason, 'MOBILE_NOT_VALID');
  assert.equal(bad((x) => (x.customerData.gstin = '24AAAAA0000A1Z')).reason, 'GSTIN_NOT_VALID');
  assert.equal(bad((x) => (x.customerData.gstin = '24aaaaa0000a1z5')).reason, 'GSTIN_NOT_VALID');
  assert.equal(bad((x) => (x.customerData.profileImageAssetId = 'x'.repeat(65))).reason, 'ASSET_ID_NOT_VALID');
  assert.equal(bad((x) => (x.customerData.profileImageAssetId = '')).reason, 'ASSET_ID_NOT_VALID');
  assert.equal(bad((x) => (x.customerData.additionalInformation = 'x'.repeat(1001))).reason, 'ADDITIONAL_INFORMATION_NOT_VALID');
  assert.equal(bad((x) => (x.requestedCustomerTypes = [])).reason, 'CUSTOMER_TYPES_NOT_VALID');
  assert.equal(bad((x) => (x.requestedCustomerTypes = ['TRADER', 'TRADER'])).reason, 'CUSTOMER_TYPES_NOT_VALID');
  assert.equal(bad((x) => (x.requestedCustomerTypes = ['WHOLESALER'])).reason, 'CUSTOMER_TYPES_NOT_VALID');
  assert.equal(r.checkDraftData({ customerData: null, requestedCustomerTypes: ['TRADER'] }).reason, 'BODY_NOT_VALID');
});
test('draft data: accepts the boundary values and every optional field', () => {
  const x = good();
  Object.assign(x.customerData, {
    fullName: 'xx',
    businessName: 'y'.repeat(150),
    alternateMobile: '9123456789',
    gstin: '24AAAAA0000A1Z5',
    profileImageAssetId: 'a'.repeat(64),
    additionalInformation: 'z'.repeat(1000),
  });
  const out = r.checkDraftData(x);
  assert.equal(out.ok, true);
  assert.equal(out.value.alternateMobileKey, '9123456789');
  assert.equal(out.value.gstin, '24AAAAA0000A1Z5');
});
