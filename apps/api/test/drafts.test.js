// Slice A, part 2 (Marketing drafts) WITHOUT a database: what the handlers hand the authorisation engine, what the engine says to
// it, the refusals the service makes before it touches the database, the documents a draft produces (against the collection
// validators) and the response shapes (against the contract). The real-database suite is drafts.integration.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import { authz } from '@kpf/shared';
import { customerAddressesSpec, customerProfilesSpec } from '../src/db/customers.js';
import { createDraftHandlers } from '../src/handlers/draft-handlers.js';
import { createResponseChecker } from '../src/http/response-conformance.js';
import { buildCustomerRecords } from '../src/services/customer-records.js';
import { createDraftService } from '../src/services/draft-service.js';
import { toOnboardingResource } from '../src/services/onboarding-service.js';
import { fits } from './helpers/validator-fits.js';

const hex = (n) => n.toString(16).padStart(24, '0');
const T0 = new Date('2026-12-09T05:00:00Z');
const PIN = hex(15);
const OTHER_PIN = hex(16);
const checker = createResponseChecker();
const verdict = (operationId, status, body) =>
  checker.check({ operationId, status, contentType: 'application/json', body: JSON.parse(JSON.stringify(body)), hasBody: true });
const az = authz.createAuthorizer({ stepUpMaxAgeSeconds: 900, criticalStepUpMaxAgeSeconds: 300 });
const principalOf = (role, over = {}) => ({
  kind: 'management',
  id: role === 'MARKETING' ? hex(9) : hex(8),
  role,
  status: 'active',
  mfaRequired: true,
  mfaVerified: true,
  recentAuthAt: Date.now(),
  grants: [],
  denies: [],
  ...(role === 'MARKETING' ? { assignedPins: [PIN] } : {}),
  ...over,
});

const body = (over = {}) => ({
  customerData: { fullName: 'Ravi Patel', mobile: '9876543210', email: 'ravi@example.com', businessName: 'Patel Poultry' },
  requestedCustomerTypes: ['TRADER'],
  address: {
    stateId: hex(11),
    districtId: hex(12),
    talukaId: hex(13),
    villageCityId: hex(14),
    pinCodeId: PIN,
    addressLine1: 'Shop 4, Market Road',
  },
  marketingPinCodeId: PIN,
  ...over,
});

// ---- POST: what the handler hands the engine -----------------------------------------------------------------------------------------
const handlers = (drafts = {}) => createDraftHandlers({ drafts, onboarding: {} });

test('create: a Marketing caller is judged on the ONE PIN code of the address, from the server side; others are handed nothing', async () => {
  const { load } = handlers().post_admin_onboarding_drafts;
  assert.deepEqual(await load({ body: body() }, principalOf('MARKETING')), {
    resource: { status: 'DRAFT', onboardedBy: hex(9), pins: [PIN] },
  });
  for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER'])
    assert.deepEqual(await load({ body: body() }, principalOf(role)), {}, role);
  assert.deepEqual(await load({ body: body() }, { kind: 'customer' }), {});
  // The body is not validated when this runs. Anything that is not a string fails closed: the empty PIN code matches nothing.
  for (const bad of [undefined, null, 5, ['x'], { $ne: 1 }]) {
    const r = await load({ body: { address: { pinCodeId: bad } } }, principalOf('MARKETING'));
    assert.deepEqual(r.resource.pins, [''], JSON.stringify(bad));
  }
  assert.deepEqual((await load({}, principalOf('MARKETING'))).resource.pins, ['']);
  // The caller's own claims about who they are never reach the record: the owner is the signed-in principal.
  const spoof = await load({ body: { ...body(), onboardedBy: hex(1), createdByMarketingUserId: hex(1) } }, principalOf('MARKETING'));
  assert.equal(spoof.resource.onboardedBy, hex(9));
});

test('create: the real engine lets a Marketing user draft only in an assigned PIN code, and only for themselves', async () => {
  const { load } = handlers().post_admin_onboarding_drafts;
  const decide = async (principal, pinCodeId) =>
    az.authorize(principal, 'post_admin_onboarding_drafts', await load({ body: { address: { pinCodeId } } }, principal));
  const marketing = principalOf('MARKETING');
  assert.equal((await decide(marketing, PIN)).allow, true);
  const outside = await decide(marketing, OTHER_PIN);
  assert.deepEqual([outside.allow, outside.status, outside.code], [false, 403, 'SCOPE_DENIED']);
  assert.equal((await decide(marketing, '')).code, 'SCOPE_DENIED', 'no PIN code at all');
  assert.equal((await decide(principalOf('MARKETING', { assignedPins: [] }), PIN)).code, 'SCOPE_DENIED', 'no assignment, no scope');
  assert.equal((await decide(principalOf('MARKETING', { assignedPins: [OTHER_PIN, PIN] }), PIN)).allow, true);
  assert.equal((await decide(principalOf('GENERAL_MANAGER'), OTHER_PIN)).allow, true);
  assert.equal((await decide(principalOf('SUPER_ADMIN'), OTHER_PIN)).allow, true);
  assert.equal((await decide(principalOf('ASSISTANT_MANAGER'), PIN)).code, 'NO_GRANT');
  assert.equal(az.authorize({ kind: 'customer', id: hex(1), status: 'ACTIVE' }, 'post_admin_onboarding_drafts', {}).allow, false);
});

// ---- PATCH: the record the handler loads --------------------------------------------------------------------------------------------
function recorder(record) {
  const calls = [];
  const drafts = {
    recordOf: async (id) => {
      calls.push(id);
      return record === undefined ? null : record;
    },
  };
  return { calls, handlers: handlers(drafts) };
}
const draftRecord = (over = {}) => ({ id: hex(1), status: 'DRAFT', onboardedBy: hex(9), pins: [PIN], ...over });

test('update: the record is loaded for the three writing roles only, and a missing draft is a 404 (a refusal for Marketing)', async () => {
  const { calls, handlers: h } = recorder(draftRecord());
  const { load } = h.patch_admin_onboarding_drafts_id;
  const req = { params: { id: hex(1) } };
  for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'MARKETING'])
    assert.deepEqual(await load(req, principalOf(role)), { resource: draftRecord() }, role);
  assert.equal(calls.length, 3);
  for (const p of [principalOf('ASSISTANT_MANAGER'), { kind: 'customer' }, { kind: 'anonymous' }]) assert.deepEqual(await load(req, p), {});
  assert.equal(calls.length, 3, 'nothing is read for anyone who cannot write, so a 404 reveals nothing');
  const missing = recorder(undefined).handlers.patch_admin_onboarding_drafts_id.load;
  for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER'])
    await assert.rejects(missing(req, principalOf(role)), (e) => e.status === 404 && e.code === 'NOT_FOUND', role);
  assert.deepEqual(await missing(req, principalOf('MARKETING')), { resource: { status: 'DRAFT', onboardedBy: '', pins: [] } });
});

test('update: the real engine stops Marketing on a submitted draft, a draft of someone else and a PIN code no longer assigned', () => {
  const op = 'patch_admin_onboarding_drafts_id';
  const mine = draftRecord();
  assert.equal(az.authorize(principalOf('MARKETING'), op, { resource: mine }).allow, true);
  assert.equal(az.authorize(principalOf('GENERAL_MANAGER'), op, { resource: mine }).allow, true);
  assert.equal(az.authorize(principalOf('SUPER_ADMIN'), op, { resource: mine }).allow, true);
  const submitted = draftRecord({ status: 'SUBMITTED' });
  // The policy puts the DRAFT condition on Marketing's write grant only (PRD 6.6: "no edits after submit"). Super Admin and General
  // Manager are not stopped by the engine, so for them the service's own check is the only guard (drafts.integration.test.js).
  assert.equal(az.authorize(principalOf('MARKETING'), op, { resource: submitted }).code, 'CONDITION_FAILED');
  for (const role of ['GENERAL_MANAGER', 'SUPER_ADMIN'])
    assert.equal(
      az.authorize(principalOf(role), op, { resource: submitted }).allow,
      true,
      `${role}: the engine does not stop this; the service does`,
    );
  assert.equal(az.authorize(principalOf('MARKETING'), op, { resource: draftRecord({ onboardedBy: hex(1) }) }).code, 'SCOPE_DENIED');
  assert.equal(az.authorize(principalOf('MARKETING'), op, { resource: draftRecord({ pins: [OTHER_PIN] }) }).code, 'SCOPE_DENIED');
  assert.equal(az.authorize(principalOf('MARKETING', { assignedPins: [] }), op, { resource: mine }).code, 'SCOPE_DENIED');
  assert.equal(az.authorize(principalOf('MARKETING'), op, {}).code, 'RESOURCE_REQUIRED');
  assert.equal(az.authorize(principalOf('ASSISTANT_MANAGER'), op, { resource: mine }).code, 'NO_GRANT');
});

test('list: the engine hands Marketing a scope group; General Manager, Super Admin and Assistant Manager read everything', () => {
  const op = 'get_admin_onboarding_drafts';
  assert.deepEqual(az.authorize(principalOf('MARKETING'), op, {}).filter, [[{ kind: 'marketingScope', onboardedBy: hex(9), pins: [PIN] }]]);
  for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER']) {
    const d = az.authorize(principalOf(role), op, {});
    assert.equal(d.allow, true, role);
    assert.equal(d.filter, null, role);
  }
});

// ---- the service refuses before it touches the database -------------------------------------------------------------------------------
const noDb = new Proxy({}, { get: () => ({}) });
const serviceWith = (geography) => createDraftService({ client: null, db: { collection: () => ({}) }, geography });
const served = { resolveServiceableAddress: async () => ({ pinCode: '999999' }) };
const refused = (promise, status, code) =>
  assert.rejects(promise, (e) => e.status === status && (code === undefined || e.code === code || e.meta?.errors?.[0]?.message === code));
void noDb;

test('create refuses, before any database work, a bad body, two different PIN codes, an unassigned PIN code and a PIN code not served', async () => {
  const svc = serviceWith(served);
  const actor = { id: hex(9), role: 'MARKETING', fullName: 'Mohan' };
  const call = (b, a = actor, assignedPins = [PIN]) => svc.create({ body: b, actor: a, assignedPins, ip: null, requestId: 'r1' });
  await refused(call(body({ customerData: { ...body().customerData, gstin: '24AAAAA0000A1Z' } })), 422, 'GSTIN_NOT_VALID');
  await refused(call(body({ customerData: { ...body().customerData, fullName: 'x'.repeat(121) } })), 422, 'FULL_NAME_NOT_VALID');
  await refused(call(body({ marketingPinCodeId: OTHER_PIN })), 422, 'PIN_MISMATCH');
  await refused(call(body({ marketingPinCodeId: undefined })), 422, 'PIN_MISMATCH');
  await refused(call(body(), actor, [OTHER_PIN]), 403, 'SCOPE_DENIED');
  await refused(call(body(), actor, []), 403, 'SCOPE_DENIED');
  await refused(
    serviceWith({ resolveServiceableAddress: async () => null }).create({
      body: body(),
      actor: { ...actor, role: 'GENERAL_MANAGER' },
      requestId: 'r1',
    }),
    422,
    'PIN_NOT_SERVICEABLE',
  );
});

test('update refuses, before any database work, a bad id, a missing or malformed If-Match, and the same body rules as create', async () => {
  const svc = serviceWith(served);
  const actor = { id: hex(9), role: 'MARKETING', fullName: 'Mohan' };
  const call = (over = {}) =>
    svc.update({ id: hex(1), ifMatch: '"1"', body: body(), actor, assignedPins: [PIN], requestId: 'r1', ...over });
  await refused(call({ id: 'not-an-id' }), 404);
  await refused(call({ ifMatch: undefined }), 428);
  await refused(call({ ifMatch: '1' }), 400, 'IF_MATCH_INVALID');
  await refused(call({ body: body({ marketingPinCodeId: OTHER_PIN }) }), 422, 'PIN_MISMATCH');
  await refused(call({ assignedPins: [OTHER_PIN] }), 403, 'SCOPE_DENIED');
  await refused(call({ body: body({ requestedCustomerTypes: [] }) }), 422, 'CUSTOMER_TYPES_NOT_VALID');
});

// ---- what a draft stores ---------------------------------------------------------------------------------------------------------------
const userDoc = { _id: new ObjectId(hex(1)), fullName: 'Ravi Patel', mobile: '+919876543210' };
const draftRecords = (profile, address = {}) =>
  buildCustomerRecords({
    user: userDoc,
    source: 'MARKETING_HANDOFF',
    marketingUserId: hex(9),
    createdByUserId: hex(9),
    approvalStatus: 'DRAFT',
    profile: { businessName: 'Patel Poultry', customerTypesRequested: ['TRADER'], ...profile },
    address: { ...body().address, pinCode: '999999', stateName: 'S', districtName: 'D', talukaName: 'T', villageCityName: 'V', ...address },
    at: T0,
  });

test('a draft makes a profile and an address that fit the collection validators, and no consent', () => {
  for (const [label, docs] of [
    ['small', draftRecords({})],
    [
      'large',
      draftRecords(
        {
          businessName: 'B'.repeat(150),
          customerTypesRequested: ['TRADER', 'RESTAURANT', 'SHOP_OWNER', 'CUSTOMER'],
          alternateMobile: '9123456780',
          gstin: '27AAPFU0939F1ZV',
          profileImageAssetId: 'a'.repeat(64),
          additionalInformation: 'i'.repeat(1000),
        },
        {
          addressLine1: 'L'.repeat(200),
          addressLine2: 'M'.repeat(200),
          landmark: 'K'.repeat(150),
          contactPerson: 'P'.repeat(100),
          contactMobile: '+919000000001',
        },
      ),
    ],
  ]) {
    assert.deepEqual(fits(customerProfilesSpec.validator.$jsonSchema, docs.profile), [], `${label} profile`);
    assert.deepEqual(fits(customerAddressesSpec.validator.$jsonSchema, docs.address), [], `${label} address`);
    assert.equal(docs.consent, null, `${label}: the customer gives consent themselves, later`);
    assert.equal(docs.profile.approval.status, 'DRAFT', `${label}: never in the review queue`);
    assert.equal(String(docs.profile.createdByUserId), hex(9));
    assert.equal(String(docs.profile.createdByMarketingUserId), hex(9));
    assert.equal(docs.profile.source, 'MARKETING_HANDOFF');
  }
  const gm = buildCustomerRecords({
    user: userDoc,
    source: 'MARKETING_HANDOFF',
    marketingUserId: null,
    createdByUserId: hex(8),
    approvalStatus: 'DRAFT',
    profile: { businessName: 'Ab', customerTypesRequested: ['CUSTOMER'] },
    address: { ...body().address, pinCode: '1' },
    at: T0,
  });
  assert.equal(gm.profile.createdByMarketingUserId, null, 'a General Manager draft has no Marketing owner');
  assert.equal(String(gm.profile.createdByUserId), hex(8), 'but it does have a maker, who may not approve it');
});

test('a self-registration still builds exactly what it did: PENDING, with consent, and no maker', () => {
  const docs = buildCustomerRecords({
    user: userDoc,
    source: 'SELF_REGISTRATION',
    profile: { businessName: 'Ab', customerTypesRequested: ['CUSTOMER'] },
    address: { ...body().address, pinCode: '100000' },
    consent: { termsVersion: 't', privacyNoticeVersion: 'p', language: 'en', acceptedAt: T0 },
    at: T0,
  });
  assert.equal(docs.profile.approval.status, 'PENDING');
  assert.equal(docs.profile.createdByUserId, null);
  assert.deepEqual(docs.consent.scopes, ['ESSENTIAL']);
});

// ---- what the API answers ----------------------------------------------------------------------------------------------------------------
test('a draft resource fits the contract, shows DRAFT as its status and carries the Marketing owner', () => {
  const docs = draftRecords({});
  docs.profile._id = new ObjectId(hex(2));
  docs.address._id = new ObjectId(hex(3));
  const resource = toOnboardingResource({
    profile: docs.profile,
    user: { ...userDoc, email: 'ravi@example.com', accountStatus: 'DRAFT' },
    addresses: [docs.address],
    marketingOwner: { _id: new ObjectId(hex(9)), fullName: 'Mohan Marketing' },
  });
  assert.equal(resource.status, 'DRAFT');
  assert.equal(resource.customer.status, 'DRAFT');
  assert.deepEqual(resource.marketingOwner, { id: hex(9), displayName: 'Mohan Marketing', role: 'MARKETING' });
  assert.deepEqual(resource.approvalHistory, []);
  assert.equal(resource.customer.mobileMasked, '+91XXXXXX3210');
  assert.equal(JSON.stringify(resource).includes('9876543210'), false, 'the full mobile number never leaves');
  assert.deepEqual(verdict('post_admin_onboarding_drafts', 201, { data: resource, requestId: 'r1' }), []);
  assert.deepEqual(verdict('patch_admin_onboarding_drafts_id', 200, { data: resource, requestId: 'r1' }), []);
  assert.deepEqual(verdict('get_admin_onboarding_drafts', 200, { items: [resource], nextCursor: null, requestId: 'r1' }), []);
});

test('every handler this piece adds exists and is an operation the engine knows', () => {
  const h = handlers();
  assert.deepEqual(Object.keys(h).sort(), [
    'get_admin_onboarding_drafts',
    'patch_admin_onboarding_drafts_id',
    'post_admin_onboarding_drafts',
  ]);
  const known = new Set(Object.keys(authz.OPERATIONS));
  for (const id of Object.keys(h)) assert.ok(known.has(id), id);
});

// ---- the record the engine judges ---------------------------------------------------------------------------------------------------------
test('recordOf: a draft reads as DRAFT, a submitted record does not, and a missing or malformed id is nothing', async () => {
  const rows = new Map();
  const db = {
    collection: (name) => ({ findOne: async (filter) => (name === 'customerProfiles' ? (rows.get(String(filter.userId)) ?? null) : null) }),
  };
  const svc = createDraftService({ client: null, db, geography: served });
  rows.set(hex(1), { approval: { status: 'DRAFT' }, createdByMarketingUserId: new ObjectId(hex(9)), primaryPinCodeId: new ObjectId(PIN) });
  rows.set(hex(2), {
    approval: { status: 'PENDING' },
    createdByMarketingUserId: new ObjectId(hex(9)),
    primaryPinCodeId: new ObjectId(PIN),
  });
  rows.set(hex(3), { approval: { status: 'DRAFT' }, createdByMarketingUserId: null, primaryPinCodeId: null });
  assert.deepEqual(await svc.recordOf(hex(1)), { id: hex(1), status: 'DRAFT', onboardedBy: hex(9), pins: [PIN] });
  assert.equal((await svc.recordOf(hex(2))).status, 'SUBMITTED');
  assert.deepEqual(
    await svc.recordOf(hex(3)),
    { id: hex(3), status: 'DRAFT', onboardedBy: '', pins: [] },
    'a General Manager draft: no owner, no PIN',
  );
  assert.equal(await svc.recordOf(hex(4)), null);
  assert.equal(await svc.recordOf('not-an-id'), null);
});
