// Slice A, part 1, WITHOUT a database: the review queue's filters and refusals (against a recording fake), the shapes the
// services return (against the contract), the customer documents a registration produces (against the collection validators),
// and that everything is registered. The real-database suite is onboarding.integration.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { onboardingRules as rules, authz } from '@kpf/shared';
import { COLLECTION_SPECS } from '../src/db/indexes.js';
import {
  CUSTOMER_ADDRESSES,
  CUSTOMER_PROFILES,
  CONSENT_RECORDS,
  customerAddressesSpec,
  customerProfilesSpec,
  consentRecordsSpec,
} from '../src/db/customers.js';
import { createOnboardingHandlers, createCustomerSelfHandlers } from '../src/handlers/onboarding-handlers.js';
import { createResponseChecker } from '../src/http/response-conformance.js';
import { buildCustomerRecords } from '../src/services/customer-records.js';
import { createCustomerSelfService, toSelfResource } from '../src/services/customer-self-service.js';
import { createOnboardingService, toOnboardingResource } from '../src/services/onboarding-service.js';
import { render } from '../src/email/templates.js';

const T0 = new Date('2026-12-09T05:00:00Z');
const REASON_TEXT = 'Business name does not match the GSTIN';
const hex = (n) => n.toString(16).padStart(24, '0');
const checker = createResponseChecker();
const verdict = (operationId, status, body) =>
  checker.check({ operationId, status, contentType: 'application/json', body: JSON.parse(JSON.stringify(body)), hasBody: true });

// ---- a recording fake of the three collections the list and get paths read -------------------------------------------------------
function fakeDb({ profiles = [], users = [], addresses = [] } = {}) {
  const calls = { profiles: [], users: [], addresses: [] };
  const coll = (name, rows) => ({
    find(filter) {
      calls[name].push(filter);
      const cursor = { sort: () => cursor, limit: () => cursor, toArray: async () => rows };
      return cursor;
    },
    async findOne(filter) {
      calls[name].push(filter);
      return rows[0] ?? null;
    },
  });
  const byName = {
    users: coll('users', users),
    [CUSTOMER_PROFILES]: coll('profiles', profiles),
    [CUSTOMER_ADDRESSES]: coll('addresses', addresses),
  };
  return { calls, db: { collection: (n) => byName[n] } };
}
const service = (rows) => {
  const f = fakeDb(rows);
  return { ...f, svc: createOnboardingService({ client: {}, db: f.db, clock: () => T0 }) };
};

// ---- stored documents --------------------------------------------------------------------------------------------------------------
const userId = new ObjectId(hex(1));
const marketingId = new ObjectId(hex(9));
const pinId = new ObjectId(hex(5));
const baseUser = {
  _id: userId,
  principalType: 'CUSTOMER',
  fullName: 'Asha Verma',
  email: 'asha@example.test',
  mobile: '+919876543210',
  accountStatus: 'PENDING_APPROVAL',
  language: 'en',
};
const baseProfile = (over = {}) => ({
  _id: new ObjectId(hex(2)),
  userId,
  fullName: 'Asha Verma',
  businessName: 'Verma Traders',
  requestedCustomerTypes: ['TRADER', 'RESTAURANT'],
  customerTypes: [],
  source: 'SELF_REGISTRATION',
  createdByMarketingUserId: null,
  primaryPinCodeId: pinId,
  alternateMobile: null,
  gstin: null,
  profilePhotoAssetId: null,
  additionalInfo: null,
  approval: { status: 'PENDING', approvedBy: null, approvedAt: null, approverNameSnapshot: null, rejectionReason: null, history: [] },
  version: 1,
  createdAt: T0,
  updatedAt: T0,
  ...over,
});
const baseAddress = {
  _id: new ObjectId(hex(3)),
  customerUserId: userId,
  label: 'Registered address',
  contactName: 'Asha Verma',
  contactMobile: '+919876543210',
  businessName: 'Verma Traders',
  addressLine1: '12 Test Road',
  addressLine2: null,
  landmark: null,
  stateName: 'Test State',
  districtName: 'Test District',
  talukaName: 'Test Taluka',
  villageCityName: 'Test Town',
  pinCode: '999999',
  isDefault: true,
  isActive: true,
};
const approved = baseProfile({
  customerTypes: ['TRADER'],
  version: 3,
  approval: {
    status: 'APPROVED',
    approvedBy: new ObjectId(hex(7)),
    approvedAt: T0,
    approverNameSnapshot: 'Gita Manager',
    rejectionReason: null,
    history: [
      {
        decision: 'APPROVED',
        actorId: new ObjectId(hex(7)),
        actorName: 'Gita Manager',
        actorRole: 'GENERAL_MANAGER',
        at: T0,
        reason: null,
        remarks: 'Checked on site',
      },
    ],
  },
});
const rejected = baseProfile({
  version: 2,
  approval: {
    status: 'REJECTED',
    approvedBy: null,
    approvedAt: null,
    approverNameSnapshot: null,
    rejectionReason: 'Business name does not match the GSTIN',
    history: [
      {
        decision: 'REJECTED',
        actorId: new ObjectId(hex(7)),
        actorName: 'Gita Manager',
        actorRole: 'GENERAL_MANAGER',
        at: T0,
        reason: 'Business name does not match the GSTIN',
        remarks: null,
      },
    ],
  },
});

// ---- shapes against the contract ---------------------------------------------------------------------------------------------------
test('OnboardingResource: pending, approved (with history), rejected (with reason) and Marketing-made all match the contract', () => {
  const wrap = (data) => ({ data, requestId: 'r1' });
  const pending = toOnboardingResource({ profile: baseProfile(), user: baseUser, addresses: [baseAddress] });
  const done = toOnboardingResource({ profile: approved, user: { ...baseUser, accountStatus: 'ACTIVE' }, addresses: [baseAddress] });
  const no = toOnboardingResource({ profile: rejected, user: { ...baseUser, accountStatus: 'REJECTED' }, addresses: [baseAddress] });
  const viaMarketing = toOnboardingResource({
    profile: baseProfile({ createdByMarketingUserId: marketingId, source: 'MARKETING_HANDOFF' }),
    user: baseUser,
    addresses: [baseAddress],
    marketingOwner: { _id: marketingId, fullName: 'Mohan Marketing' },
  });
  for (const r of [pending, done, no, viaMarketing]) assert.deepEqual(verdict('get_admin_onboarding_id', 200, wrap(r)), []);
  assert.deepEqual(verdict('get_admin_onboarding', 200, { items: [pending, done], nextCursor: null, requestId: 'r1' }), []);
  assert.deepEqual(verdict('post_admin_onboarding_id_approve', 200, wrap(done)), []);
  assert.equal(pending.status, 'PENDING_APPROVAL');
  assert.equal(done.status, 'ACTIVE');
  assert.equal(no.status, 'REJECTED');
  assert.equal(no.customer.rejectionReason, 'Business name does not match the GSTIN');
  assert.equal(pending.customer.rejectionReason, undefined);
  assert.equal(pending.customer.approvedCustomerTypes, undefined, 'nothing is approved yet');
  assert.deepEqual(done.customer.approvedCustomerTypes, ['TRADER']);
  assert.deepEqual(viaMarketing.marketingOwner, { id: String(marketingId), displayName: 'Mohan Marketing', role: 'MARKETING' });
});

test('the resource never carries a password hash, a raw mobile number, or any field the contract does not name', () => {
  const user = { ...baseUser, passwordHash: '$argon2id$secret', pendingRegistration: { x: 1 }, mobileKey: '9876543210' };
  const text = JSON.stringify(toOnboardingResource({ profile: approved, user, addresses: [baseAddress] }));
  for (const leak of [
    'argon2id',
    'pendingRegistration',
    '9876543210',
    '+919876543210',
    'mobileKey',
    'primaryPinCodeId',
    'createdByMarketingUserId',
  ]) {
    assert.equal(text.includes(leak), false, leak);
  }
  assert.ok(text.includes('+91XXXXXX3210'));
});

test('the customer sees their own profile without the approver, and the rejection reason when rejected', () => {
  const mine = toSelfResource({ profile: approved, user: { ...baseUser, accountStatus: 'ACTIVE' }, addresses: [baseAddress] });
  assert.equal(mine.approvedBy, undefined);
  assert.equal(mine.status, 'ACTIVE');
  assert.ok(JSON.stringify(mine).includes('Gita') === false, 'the approver is not named to the customer');
  const no = toSelfResource({ profile: rejected, user: { ...baseUser, accountStatus: 'REJECTED' }, addresses: [baseAddress] });
  assert.equal(no.rejectionReason, 'Business name does not match the GSTIN');
  const pending = toSelfResource({ profile: baseProfile(), user: baseUser, addresses: [baseAddress] });
  assert.equal(pending.status, 'PENDING_APPROVAL');
  for (const r of [mine, no, pending]) assert.deepEqual(verdict('get_customers_me', 200, { data: r, requestId: 'r1' }), []);
});

test('the address resource copies names and masks the contact number; empty strings are left out', () => {
  const [a] = toOnboardingResource({ profile: baseProfile(), user: baseUser, addresses: [{ ...baseAddress, landmark: '' }] }).customer
    .addresses;
  assert.equal(a.pinCode, '999999');
  assert.equal(a.state, 'Test State');
  assert.equal(a.villageCity, 'Test Town');
  assert.equal(a.contactMobileMasked, '+91XXXXXX3210');
  assert.equal('landmark' in a, false);
  assert.equal('addressLine2' in a, false, 'null is left out, not sent');
});

// ---- the queue and the single read, against the recording fake ------------------------------------------------------------------------
test('list: the default is PENDING_APPROVAL; the three outcomes map to the stored review state; anything else is a 422 that touches nothing', async () => {
  const { svc, calls } = service({});
  await svc.list({ query: {} });
  assert.equal(calls.profiles.at(-1)['approval.status'], 'PENDING');
  await svc.list({ query: { status: 'ACTIVE' } });
  assert.equal(calls.profiles.at(-1)['approval.status'], 'APPROVED');
  await svc.list({ query: { status: 'REJECTED' } });
  assert.equal(calls.profiles.at(-1)['approval.status'], 'REJECTED');
  const before = calls.profiles.length;
  for (const status of [
    'DRAFT',
    'PENDING_EMAIL_VERIFICATION',
    'SUSPENDED',
    'pending_approval',
    '',
    'PENDING',
    { $ne: 'x' },
    ['ACTIVE'],
    5,
  ]) {
    await assert.rejects(
      svc.list({ query: { status } }),
      (e) => e.status === 422 && e.meta.errors[0].path === 'status',
      JSON.stringify(status),
    );
  }
  assert.equal(calls.profiles.length, before, 'a refused status never reaches the database');
});

test('list: a pinCodeId must be an id; limit and cursor are checked before the database is asked', async () => {
  const { svc, calls } = service({});
  for (const pinCodeId of ['x', '12', hex(5) + '0', { $ne: 1 }]) {
    await assert.rejects(
      svc.list({ query: { pinCodeId } }),
      (e) => e.status === 422 && e.meta.errors[0].path === 'pinCodeId',
      JSON.stringify(pinCodeId),
    );
  }
  for (const limit of ['0', '101', 'abc', '-1', '1.5'])
    await assert.rejects(svc.list({ query: { limit } }), (e) => e.status === 422, limit);
  for (const cursor of ['not-a-cursor', Buffer.from('{"t":"x","i":"y"}').toString('base64url'), Buffer.from('{}').toString('base64url')]) {
    await assert.rejects(svc.list({ query: { cursor } }), (e) => e.status === 400 && e.code === 'INVALID_CURSOR', cursor);
  }
  assert.equal(calls.profiles.length, 0);
  await svc.list({ query: { pinCodeId: hex(5) } });
  assert.deepEqual(calls.profiles.at(-1).primaryPinCodeId, new ObjectId(hex(5)));
});

test('list: a Marketing caller is limited to what they onboarded in their own PIN codes, and to nothing when none is assigned', async () => {
  const { svc, calls } = service({});
  const scope = { kind: 'marketingScope', onboardedBy: String(marketingId), pins: [hex(5), hex(6)] };
  await svc.list({ query: {}, scope });
  const f = calls.profiles.at(-1);
  assert.deepEqual(f.createdByMarketingUserId, marketingId);
  assert.deepEqual(f.primaryPinCodeId, { $in: [new ObjectId(hex(5)), new ObjectId(hex(6))] });
  // Narrowing to one of their PIN codes works; asking for someone else's never widens.
  await svc.list({ query: { pinCodeId: hex(6) }, scope });
  assert.deepEqual(calls.profiles.at(-1).primaryPinCodeId, { $in: [new ObjectId(hex(6))] });
  await svc.list({ query: { pinCodeId: hex(8) }, scope });
  assert.deepEqual(calls.profiles.at(-1).primaryPinCodeId, { $in: [] }, 'a PIN code that is not theirs matches nothing');
  // No assigned PIN codes, a missing owner, or junk ids: the filter matches nothing at all.
  for (const bad of [
    { ...scope, pins: [] },
    { ...scope, pins: ['x'] },
    { ...scope, onboardedBy: 'x' },
    { ...scope, pins: undefined },
  ]) {
    await svc.list({ query: {}, scope: bad });
    assert.deepEqual(calls.profiles.at(-1)._id, { $in: [] }, JSON.stringify(bad));
    assert.equal(calls.profiles.at(-1).createdByMarketingUserId, undefined);
  }
  await assert.rejects(svc.list({ query: {}, scope: { kind: 'createdBy', userId: 'x' } }), TypeError);
});

test('list: the cursor is oldest-first and strictly after the last row; a full page says there is more', async () => {
  const rows = [
    baseProfile({ _id: new ObjectId(hex(20)) }),
    baseProfile({ _id: new ObjectId(hex(21)), createdAt: new Date(T0.getTime() + 1000) }),
  ];
  const { svc, calls } = service({ profiles: rows, users: [baseUser], addresses: [baseAddress] });
  const page = await svc.list({ query: { limit: '1' } });
  assert.equal(page.items.length, 1);
  assert.ok(page.nextCursor, 'a second row exists, so there is a next page');
  await svc.list({ query: { limit: '1', cursor: page.nextCursor } });
  const f = calls.profiles.at(-1);
  assert.equal(f.$and[0].$or[0].createdAt.$gt.getTime(), T0.getTime());
  assert.deepEqual(f.$and[0].$or[1]._id.$gt, new ObjectId(hex(20)));
  const last = await service({ profiles: [rows[0]], users: [baseUser], addresses: [] }).svc.list({ query: { limit: '5' } });
  assert.equal(last.nextCursor, null);
});

test('get: a malformed id is 404 without a database query; a Marketing caller outside their scope gets the same 404 as a missing record', async () => {
  const { svc, calls } = service({});
  for (const id of ['x', '12', hex(1) + 'f', undefined, { $ne: 1 }])
    await assert.rejects(svc.get({ id }), (e) => e.status === 404, JSON.stringify(id));
  assert.equal(calls.profiles.length, 0);
  await assert.rejects(svc.get({ id: hex(1) }), (e) => e.status === 404 && e.code === 'NOT_FOUND', 'no such record');
  await assert.rejects(
    svc.get({ id: hex(1), scope: { kind: 'marketingScope', onboardedBy: String(marketingId), pins: [] } }),
    (e) => e.status === 404,
  );
  assert.deepEqual(calls.profiles.at(-1)._id, { $in: [] });
  assert.equal(await svc.scopeRecordOf('x'), null);
});

test('scopeRecordOf gives the engine the owner and PIN code of the record, empty when it has none', async () => {
  const mine = service({ profiles: [baseProfile({ createdByMarketingUserId: marketingId })] });
  assert.deepEqual(await mine.svc.scopeRecordOf(hex(1)), { onboardedBy: String(marketingId), pins: [String(pinId)] });
  const selfMade = service({ profiles: [baseProfile()] });
  assert.deepEqual(await selfMade.svc.scopeRecordOf(hex(1)), { onboardedBy: '', pins: [String(pinId)] });
  assert.equal(await service({}).svc.scopeRecordOf(hex(1)), null);
});

test('review: a malformed id is 404, an unknown operation is a programming error, and nothing reaches the database', async () => {
  const { svc, calls } = service({});
  const base = { body: {}, actor: { id: hex(7), role: 'GENERAL_MANAGER', fullName: 'G' }, idempotencyKey: 'k'.repeat(16), requestId: 'r' };
  await assert.rejects(svc.review({ ...base, operationId: 'post_admin_onboarding_id_approve', id: 'x' }), (e) => e.status === 404);
  await assert.rejects(svc.review({ ...base, operationId: 'post_admin_users_id_deactivate', id: hex(1) }), TypeError);
  assert.equal(calls.profiles.length, 0);
});

// ---- the customer documents a registration produces ------------------------------------------------------------------------------------
// A tiny checker for the subset of $jsonSchema the collection validators use, so what the builder makes can be compared with the
// database's own rules without a database. Contract-valid data that the validator would refuse is a 500 at the worst moment.
function fits(schema, value, path = '$') {
  const problems = [];
  const types = [].concat(schema.bsonType ?? []);
  if (types.length) {
    const kind = (v) =>
      v === null
        ? 'null'
        : v instanceof ObjectId
          ? 'objectId'
          : v instanceof Date
            ? 'date'
            : Array.isArray(v)
              ? 'array'
              : Number.isInteger(v)
                ? 'int'
                : typeof v === 'boolean'
                  ? 'bool'
                  : typeof v === 'object'
                    ? 'object'
                    : typeof v;
    if (!types.includes(kind(value))) return [`${path}: expected ${types.join('|')}, got ${kind(value)}`];
  }
  if (schema.enum && !schema.enum.includes(value)) problems.push(`${path}: ${JSON.stringify(value)} not in enum`);
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) problems.push(`${path}: shorter than ${schema.minLength}`);
    if (schema.maxLength !== undefined && value.length > schema.maxLength) problems.push(`${path}: longer than ${schema.maxLength}`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) problems.push(`${path}: does not match ${schema.pattern}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) problems.push(`${path}: fewer than ${schema.minItems} items`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) problems.push(`${path}: more than ${schema.maxItems} items`);
    if (schema.uniqueItems && new Set(value.map(String)).size !== value.length) problems.push(`${path}: repeated items`);
    if (schema.items) value.forEach((v, i) => problems.push(...fits(schema.items, v, `${path}[${i}]`)));
  }
  if (typeof schema.minimum === 'number' && typeof value === 'number' && value < schema.minimum)
    problems.push(`${path}: below ${schema.minimum}`);
  if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof ObjectId) && !(value instanceof Date)) {
    for (const key of schema.required ?? []) if (!(key in value)) problems.push(`${path}.${key}: required but missing`);
    for (const [key, sub] of Object.entries(schema.properties ?? {}))
      if (key in value) problems.push(...fits(sub, value[key], `${path}.${key}`));
  }
  return problems;
}

// The largest values the contract accepts for the registration (CustomerRegistrationRequest, AddressInput, ConsentInput).
const maxRegistration = () => ({
  user: { _id: userId, fullName: 'N'.repeat(120), mobile: '+919876543210' },
  profile: {
    businessName: 'B'.repeat(150),
    customerTypesRequested: ['TRADER', 'RESTAURANT', 'SHOP_OWNER', 'CUSTOMER'],
    alternateMobile: '9123456780',
    gstin: '27AAPFU0939F1ZV',
    profileImageAssetId: 'a'.repeat(64),
    additionalInformation: 'i'.repeat(1000),
  },
  address: {
    stateId: hex(11),
    districtId: hex(12),
    talukaId: hex(13),
    villageCityId: hex(14),
    pinCodeId: hex(15),
    addressLine1: 'L'.repeat(200),
    addressLine2: 'M'.repeat(200),
    landmark: 'K'.repeat(150),
    businessName: 'B'.repeat(150),
    contactPerson: 'P'.repeat(100),
    contactMobile: '+919000000001',
    pinCode: '999999',
    stateName: 'S'.repeat(150),
    districtName: 'D'.repeat(150),
    talukaName: 'T'.repeat(150),
    villageCityName: 'V'.repeat(150),
  },
  consent: { termsVersion: 't'.repeat(40), privacyNoticeVersion: 'p'.repeat(40), language: 'hi', marketingConsent: true, acceptedAt: T0 },
});
const minRegistration = () => ({
  user: { _id: userId, fullName: 'Ab', mobile: '+919876543210' },
  profile: { businessName: 'Ab', customerTypesRequested: ['CUSTOMER'] },
  address: {
    stateId: hex(11),
    districtId: hex(12),
    talukaId: hex(13),
    villageCityId: hex(14),
    pinCodeId: hex(15),
    addressLine1: 'abc',
    pinCode: '100000',
    stateName: 'S',
    districtName: 'D',
    talukaName: 'T',
    villageCityName: 'V',
  },
  consent: { termsVersion: 't', privacyNoticeVersion: 'p', language: 'en', acceptedAt: T0 },
});

test('buildCustomerRecords: the largest and the smallest registration the contract accepts fit the collection validators', () => {
  for (const [label, input] of [
    ['largest', maxRegistration()],
    ['smallest', minRegistration()],
  ]) {
    const docs = buildCustomerRecords({ ...input, source: 'SELF_REGISTRATION', at: T0 });
    assert.deepEqual(fits(customerProfilesSpec.validator.$jsonSchema, docs.profile), [], `${label} profile`);
    assert.deepEqual(fits(customerAddressesSpec.validator.$jsonSchema, docs.address), [], `${label} address`);
    assert.deepEqual(fits(consentRecordsSpec.validator.$jsonSchema, docs.consent), [], `${label} consent`);
  }
});

test('buildCustomerRecords: what is copied, what is left empty, and that nothing else is invented', () => {
  const docs = buildCustomerRecords({ ...maxRegistration(), source: 'MARKETING_HANDOFF', marketingUserId: String(marketingId), at: T0 });
  assert.equal(docs.profile.approval.status, 'PENDING');
  assert.deepEqual(docs.profile.customerTypes, [], 'approval, not registration, fills the approved types');
  assert.equal(docs.profile.version, 1);
  assert.deepEqual(docs.profile.createdByMarketingUserId, marketingId);
  assert.deepEqual(docs.profile.primaryPinCodeId, new ObjectId(hex(15)));
  assert.equal(docs.profile.alternateMobile, '+919123456780', 'stored as +91 and the ten digits');
  assert.equal(docs.address.contactMobile, '+919000000001');
  assert.equal(docs.address.isDefault, true);
  assert.deepEqual(docs.consent.scopes, ['ESSENTIAL', 'MARKETING']);
  const min = buildCustomerRecords({ ...minRegistration(), source: 'SELF_REGISTRATION', at: T0 });
  assert.equal(min.profile.createdByMarketingUserId, null);
  assert.equal(min.profile.alternateMobile, null);
  assert.equal(min.profile.gstin, null);
  assert.equal(min.address.contactName, 'Ab', 'the account holder when no contact person was given');
  assert.equal(min.address.contactMobile, '+919876543210', 'the account mobile when no contact number was given');
  assert.equal(min.address.businessName, 'Ab', 'the business name when the address gave none');
  assert.deepEqual(min.consent.scopes, ['ESSENTIAL'], 'marketing consent is only recorded when it was given');
  assert.equal(min.consent.marketingConsent, false);
});

// ---- registration of the pieces ------------------------------------------------------------------------------------------------------------
test('the three customer collections are registered once, each with a unique key where one is needed', () => {
  for (const name of [CUSTOMER_PROFILES, CUSTOMER_ADDRESSES, CONSENT_RECORDS]) {
    assert.equal(COLLECTION_SPECS.filter((s) => s.name === name).length, 1, name);
  }
  assert.ok(
    customerProfilesSpec.indexes.some((i) => i.options.unique && JSON.stringify(i.key) === '{"userId":1}'),
    'one profile per customer',
  );
});

test('the collection validators and the rules agree on types, decisions and limits', () => {
  const profile = customerProfilesSpec.validator.$jsonSchema.properties;
  assert.deepEqual(profile.requestedCustomerTypes.items.enum, [...rules.CUSTOMER_TYPES]);
  assert.deepEqual(profile.customerTypes.items.enum, [...rules.CUSTOMER_TYPES]);
  const history = profile.approval.properties.history;
  assert.equal(history.maxItems, rules.HISTORY_MAX);
  assert.deepEqual([...history.items.properties.decision.enum].sort(), Object.values(rules.DECISION_OF).sort());
  assert.equal(history.items.properties.reason.bsonType.includes('null'), true);
  assert.equal(history.items.properties.remarks.maxLength, rules.REMARKS_MAX);
  assert.equal(history.items.properties.reason.maxLength, rules.REASON_MAX);
  assert.equal(profile.approval.properties.rejectionReason.maxLength, rules.REASON_MAX);
});

test('every handler the slice adds exists, and each one is an operation the engine knows', () => {
  const handlers = { ...createOnboardingHandlers({ onboarding: {} }), ...createCustomerSelfHandlers({ customerSelf: {} }) };
  assert.deepEqual(Object.keys(handlers).sort(), [
    'get_admin_onboarding',
    'get_admin_onboarding_id',
    'get_customers_me',
    'patch_customers_me',
    'post_admin_onboarding_id_approve',
    'post_admin_onboarding_id_override_approve',
    'post_admin_onboarding_id_reject',
  ]);
  const known = new Set(Object.keys(authz.OPERATIONS));
  for (const id of Object.keys(handlers)) assert.ok(known.has(id), id);
});

test('the approval and the rejection email exist in both languages and never carry the reason', () => {
  for (const [template, word] of [
    ['account_approved', 'approved'],
    ['account_rejected', 'not approved'],
  ]) {
    const en = render(template, 'en', { reason: 'SECRET' });
    assert.ok(en.subject.includes(word) || en.text.includes(word), template);
    assert.equal(en.text.includes('SECRET'), false);
    assert.match(render(template, 'hi', {}).text, /[ऀ-ॿ]/);
  }
});

// ---- the customer's own profile, against a recording fake ----------------------------------------------------------------------------------
test('PATCH /customers/me refuses bad values before it touches the database', async () => {
  const f = fakeDb({});
  const svc = createCustomerSelfService({ client: { withSession: () => assert.fail('no transaction for a refused request') }, db: f.db });
  const user = { _id: userId };
  await assert.rejects(svc.patch({ user, body: { alternateMobile: '12345' }, requestId: 'r' }), (e) => e.status === 422);
  await assert.rejects(
    svc.patch({ user, body: { fullName: ' a ' }, requestId: 'r' }),
    (e) => e.status === 422 && e.meta.errors[0].path === 'fullName',
  );
  assert.equal(f.calls.profiles.length + f.calls.users.length, 0);
});

// ---- what the handlers pass on ---------------------------------------------------------------------------------------------------------
// The router decides who may call; these show the handlers hand the service the record scope the engine returned, the
// signed-in user as the actor (never anything from the request body), and the idempotency key from the header.
function recorder({ missing = false } = {}) {
  const calls = [];
  const onboarding = {
    approvalRecordOf: async (id) => (calls.push(['approvalRecordOf', id]), missing ? null : { id, requestedBy: id, createdBy: id }),
    list: async (a) => (calls.push(['list', a]), { items: [], nextCursor: null }),
    get: async (a) => (calls.push(['get', a]), { status: 200, data: {} }),
    scopeRecordOf: async (id) => (calls.push(['scopeRecordOf', id]), missing ? null : { onboardedBy: 'm', pins: ['p'] }),
    review: async (a) => (calls.push(['review', a]), { status: 200, data: {}, version: 2 }),
  };
  return { calls, handlers: createOnboardingHandlers({ onboarding }) };
}
const manager = { _id: new ObjectId(hex(7)), managementRole: 'GENERAL_MANAGER', fullName: 'Gita Manager' };

test('the queue and the single read are given the record scope the engine returned', async () => {
  const { calls, handlers } = recorder();
  const scope = { kind: 'marketingScope', onboardedBy: 'm', pins: ['p'] };
  const page = await handlers.get_admin_onboarding.handle({ req: { query: { status: 'ACTIVE' } }, decision: { filter: scope } });
  assert.equal(page.status, 200);
  assert.deepEqual(calls.at(-1), ['list', { query: { status: 'ACTIVE' }, scope }]);
  await handlers.get_admin_onboarding.handle({ req: { query: {} }, decision: {} });
  assert.equal(calls.at(-1)[1].scope, null, 'no filter from the engine means no restriction');
  await handlers.get_admin_onboarding_id.handle({ req: { params: { id: hex(1) } }, decision: { filter: scope } });
  assert.deepEqual(calls.at(-1), ['get', { id: hex(1), scope }]);
  await handlers.get_admin_onboarding_id.handle({ req: { params: { id: hex(1) } }, decision: {} });
  assert.equal(calls.at(-1)[1].scope, null);
});

test('only a Marketing caller costs a read to find the record scope; nobody else is asked', async () => {
  const { calls, handlers } = recorder();
  const load = handlers.get_admin_onboarding_id.load;
  const req = { params: { id: hex(1) } };
  for (const principal of [
    { kind: 'management', role: 'SUPER_ADMIN' },
    { kind: 'management', role: 'GENERAL_MANAGER' },
    { kind: 'customer', role: undefined },
  ]) {
    assert.deepEqual(await load(req, principal), {});
  }
  assert.equal(calls.length, 0);
  assert.deepEqual(await load(req, { kind: 'management', role: 'MARKETING' }), {
    resource: { id: hex(1) },
    scopeRecord: { onboardedBy: 'm', pins: ['p'] },
  });
  assert.deepEqual(calls, [['scopeRecordOf', hex(1)]]);
});

test('a decision is made by the signed-in user, with the key from the header; the request body cannot name another actor', async () => {
  const { calls, handlers } = recorder();
  const headers = { 'Idempotency-Key': 'key-from-header-0001' };
  const req = {
    params: { id: hex(1) },
    body: {
      reason: REASON_TEXT,
      expectedVersion: 1,
      actor: { id: 'someone-else', role: 'SUPER_ADMIN' },
      idempotencyKey: 'key-from-the-body',
    },
    id: 'req-1',
    get: (h) => headers[h],
  };
  for (const [operationId, handler] of [
    ['post_admin_onboarding_id_approve', handlers.post_admin_onboarding_id_approve],
    ['post_admin_onboarding_id_reject', handlers.post_admin_onboarding_id_reject],
    ['post_admin_onboarding_id_override_approve', handlers.post_admin_onboarding_id_override_approve],
  ]) {
    const r = await handler.handle({ req, user: manager, ip: '10.0.0.1' });
    assert.equal(r.status, 200);
    const [, args] = calls.at(-1);
    assert.equal(args.operationId, operationId, 'each route runs its own decision');
    assert.deepEqual(args.actor, { id: manager._id, role: 'GENERAL_MANAGER', fullName: 'Gita Manager' });
    assert.equal(args.idempotencyKey, 'key-from-header-0001');
    assert.equal(args.requestId, 'req-1');
    assert.equal(args.ip, '10.0.0.1');
    assert.equal(args.id, hex(1));
  }
});

test('the customer handlers act on the signed-in user only', async () => {
  const seen = [];
  const handlers = createCustomerSelfHandlers({
    customerSelf: {
      me: async (a) => (seen.push(['me', a]), { status: 200, data: {} }),
      patch: async (a) => (seen.push(['patch', a]), { status: 200, data: {} }),
    },
  });
  const user = { _id: new ObjectId(hex(1)) };
  await handlers.get_customers_me.handle({ user, req: { query: { userId: hex(2) } } });
  await handlers.patch_customers_me.handle({
    user,
    req: { body: { additionalInformation: 'x', userId: hex(2) }, id: 'r' },
    ip: '10.0.0.2',
  });
  assert.deepEqual(seen[0], ['me', { user }]);
  assert.equal(seen[1][1].user, user);
  assert.equal(seen[1][1].requestId, 'r');
});

test('a decision loads the record for a General Manager or Super Admin only; a missing record is 404 for them and a plain refusal for everyone else', async () => {
  const { calls, handlers } = recorder();
  const load = handlers.post_admin_onboarding_id_approve.load;
  const req = { params: { id: hex(1) } };
  for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER']) {
    assert.deepEqual(await load(req, { kind: 'management', role }), { resource: { id: hex(1), requestedBy: hex(1), createdBy: hex(1) } });
  }
  assert.equal(calls.length, 2);
  for (const principal of [
    { kind: 'management', role: 'ASSISTANT_MANAGER' },
    { kind: 'management', role: 'MARKETING' },
    { kind: 'customer' },
    { kind: 'anonymous' },
  ]) {
    assert.deepEqual(await load(req, principal), {}, 'nothing is read, so a 404 cannot reveal that a registration exists');
  }
  assert.equal(calls.length, 2);
  const none = recorder({ missing: true }).handlers;
  for (const name of ['post_admin_onboarding_id_approve', 'post_admin_onboarding_id_reject', 'post_admin_onboarding_id_override_approve']) {
    await assert.rejects(
      none[name].load(req, { kind: 'management', role: 'GENERAL_MANAGER' }),
      (e) => e.status === 404 && e.code === 'NOT_FOUND',
      name,
    );
  }
});

test('a Marketing caller asking for a registration that does not exist is judged as one nobody is in scope for', async () => {
  const { handlers } = recorder({ missing: true });
  assert.deepEqual(await handlers.get_admin_onboarding_id.load({ params: { id: hex(1) } }, { kind: 'management', role: 'MARKETING' }), {
    resource: { id: hex(1) },
    scopeRecord: { onboardedBy: '', pins: [] },
  });
});

// ---- the real authorisation engine and this service agree on the shapes ---------------------------------------------------------------
// Found by the first real-database run: the engine hands a list scope over as an array of groups and refuses an approval without
// the record, and this file had been written against a bare object. These tests feed the engine's own decisions to the service.
const az = authz.createAuthorizer({ stepUpMaxAgeSeconds: 900, criticalStepUpMaxAgeSeconds: 300 });
const principalOf = (role, over = {}) => ({
  kind: 'management',
  id: String(role === 'MARKETING' ? marketingId : manager._id),
  role,
  status: 'active',
  mfaRequired: true,
  mfaVerified: true,
  recentAuthAt: Date.now(),
  grants: [],
  denies: [],
  ...over,
});

test('the filter the engine returns for a Marketing list is understood by the queue; for managers it is "everything"', async () => {
  const { svc, calls } = service({});
  const withPins = az.authorize(principalOf('MARKETING', { assignedPins: [hex(5)] }), 'get_admin_onboarding', {});
  assert.equal(withPins.allow, true);
  await svc.list({ query: {}, scope: withPins.filter });
  const f = calls.profiles.at(-1);
  assert.deepEqual(f.createdByMarketingUserId, marketingId);
  assert.deepEqual(f.primaryPinCodeId, { $in: [new ObjectId(hex(5))] });
  const noPins = az.authorize(principalOf('MARKETING'), 'get_admin_onboarding', {});
  assert.equal(noPins.allow, true);
  await svc.list({ query: {}, scope: noPins.filter });
  assert.deepEqual(calls.profiles.at(-1)._id, { $in: [] }, 'no assigned PIN code: nothing');
  for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER']) {
    const d = az.authorize(principalOf(role), 'get_admin_onboarding', {});
    assert.equal(d.allow, true, role);
    await svc.list({ query: {}, scope: d.filter });
    assert.equal(calls.profiles.at(-1).createdByMarketingUserId, undefined, `${role} is not limited to a Marketing scope`);
  }
});

test('a scope this service does not understand, or two at once, stops the request instead of widening it', async () => {
  const { svc } = service({});
  const one = { kind: 'marketingScope', onboardedBy: String(marketingId), pins: [hex(5)] };
  await assert.rejects(svc.list({ query: {}, scope: [[one, one]] }), TypeError);
  await assert.rejects(svc.list({ query: {}, scope: [[one], [one]] }), TypeError);
  await assert.rejects(svc.list({ query: {}, scope: [[{ kind: 'createdBy', userId: 'x' }]] }), TypeError);
  await assert.rejects(svc.get({ id: hex(1), scope: [[{ kind: 'field', field: 'x' }]] }), TypeError);
  await svc.list({ query: {}, scope: [] });
  await svc.list({ query: {}, scope: [[one]] });
});

test('a decision is authorised only with the record loaded, never by the person who made the request, and never for Assistant Manager or Marketing', () => {
  const record = { id: hex(1), requestedBy: hex(1), createdBy: hex(1) };
  const gm = principalOf('GENERAL_MANAGER');
  for (const op of ['post_admin_onboarding_id_approve', 'post_admin_onboarding_id_reject']) {
    assert.equal(az.authorize(gm, op, { resource: record }).allow, true, op);
    assert.equal(az.authorize(gm, op, {}).code, 'RESOURCE_REQUIRED', `${op}: why the handler must load the record`);
    assert.equal(az.authorize(gm, op, { resource: { ...record, createdBy: gm.id } }).code, 'SELF_APPROVAL', op);
    assert.equal(az.authorize(principalOf('ASSISTANT_MANAGER'), op, { resource: record }).allow, false, op);
    assert.equal(az.authorize(principalOf('MARKETING'), op, { resource: record }).allow, false, op);
  }
  const override = 'post_admin_onboarding_id_override_approve';
  assert.equal(az.authorize(principalOf('SUPER_ADMIN'), override, { resource: record }).allow, true);
  assert.equal(az.authorize(gm, override, { resource: record }).allow, false, 'General Manager cannot override');
  assert.equal(
    az.authorize(principalOf('SUPER_ADMIN', { recentAuthAt: Date.now() - 3600 * 1000 }), override, { resource: record }).code,
    'STEP_UP_REQUIRED',
  );
});

test("a single registration: Marketing is allowed only inside their scope and a missing record gets the same refusal as someone else's", () => {
  const mk = principalOf('MARKETING', { assignedPins: [hex(5)] });
  const own = { onboardedBy: mk.id, pins: [hex(5)] };
  assert.equal(az.authorize(mk, 'get_admin_onboarding_id', { resource: { id: hex(1) }, scopeRecord: own }).allow, true);
  const others = az.authorize(mk, 'get_admin_onboarding_id', {
    resource: { id: hex(1) },
    scopeRecord: { onboardedBy: 'someone-else', pins: [hex(5)] },
  });
  const missing = az.authorize(mk, 'get_admin_onboarding_id', { resource: { id: hex(1) }, scopeRecord: { onboardedBy: '', pins: [] } });
  assert.equal(others.allow, false);
  assert.equal(missing.allow, false);
  assert.equal(others.code, missing.code);
  assert.equal(others.status, missing.status);
  assert.equal(
    az.authorize(mk, 'get_admin_onboarding_id', { resource: { id: hex(1) }, scopeRecord: { onboardedBy: mk.id, pins: [hex(6)] } }).allow,
    false,
    'a PIN code that is not assigned to them',
  );
  assert.equal(
    az.authorize(principalOf('MARKETING'), 'get_admin_onboarding_id', { resource: { id: hex(1) }, scopeRecord: own }).allow,
    false,
    'no assigned PIN code: nothing',
  );
});

test('approvalRecordOf names the customer as the requester, and the Marketing user as the creator when there is one', async () => {
  const self = service({ profiles: [baseProfile()] });
  assert.deepEqual(await self.svc.approvalRecordOf(hex(1)), { id: hex(1), requestedBy: hex(1), createdBy: hex(1) });
  const assisted = service({ profiles: [baseProfile({ createdByMarketingUserId: marketingId })] });
  assert.deepEqual(await assisted.svc.approvalRecordOf(hex(1)), { id: hex(1), requestedBy: hex(1), createdBy: String(marketingId) });
  assert.equal(await service({}).svc.approvalRecordOf(hex(1)), null);
  const { svc, calls } = service({});
  for (const id of ['x', '12', undefined, { $ne: 1 }]) assert.equal(await svc.approvalRecordOf(id), null);
  assert.equal(calls.profiles.length, 0, 'a malformed id never reaches the database');
});
