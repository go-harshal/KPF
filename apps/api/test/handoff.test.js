// Slice A, part 2 (hand-off) WITHOUT a database: what the handlers hand the authorisation engine, what the engine says to the
// hand-off session, how the resolver tells a hand-off session from a staff session, and the service's own refusals and documents
// against scripted collections. The real-database suite is handoff.integration.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { ObjectId } from 'mongodb';
import { authz, handoffRules } from '@kpf/shared';
import { onboardingHandoffsSpec } from '../src/db/onboarding-handoffs.js';
import { createHandoffHandlers } from '../src/handlers/handoff-handlers.js';
import { createPrincipalResolver } from '../src/http/principal.js';
import { createResponseChecker } from '../src/http/response-conformance.js';
import { buildCustomerRecords } from '../src/services/customer-records.js';
import { createHandoffService } from '../src/services/handoff-service.js';
import { fits } from './helpers/validator-fits.js';

const hex = (n) => n.toString(16).padStart(24, '0');
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const T0 = new Date('2026-12-09T05:00:00Z');
const PIN = hex(15);
const DRAFT = hex(1);
const az = authz.createAuthorizer({ stepUpMaxAgeSeconds: 900, criticalStepUpMaxAgeSeconds: 300 });
const checker = createResponseChecker();
const verdict = (operationId, status, body) =>
  checker.check({ operationId, status, contentType: 'application/json', body: JSON.parse(JSON.stringify(body)), hasBody: true });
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
const handoffPrincipal = (over = {}) => ({ kind: 'handoff', id: hex(30), draftId: DRAFT, active: true, ...over });
const record = (over = {}) => ({ id: DRAFT, status: 'DRAFT', onboardedBy: hex(9), pins: [PIN], ...over });

// ---- staff operations: what the handlers load for the engine ------------------------------------------------------------------------------
function recorder(rec) {
  const calls = [];
  return { calls, drafts: { recordOf: async (id) => (calls.push(id), rec === undefined ? null : rec) } };
}
const staffHandlers = (rec) => {
  const r = recorder(rec);
  return { ...r, h: createHandoffHandlers({ handoffs: {}, drafts: r.drafts }) };
};
const req = { params: { id: DRAFT } };

test('issue and revoke: the draft is loaded for the three writing roles only; a missing draft is a 404 (a refusal for Marketing)', async () => {
  for (const op of ['post_admin_onboarding_drafts_id_handoff', 'post_admin_onboarding_drafts_id_handoff_revoke']) {
    const { calls, h } = staffHandlers(record());
    for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'MARKETING'])
      assert.deepEqual(await h[op].load(req, principalOf(role)), { resource: record() }, `${op} ${role}`);
    for (const p of [principalOf('ASSISTANT_MANAGER'), { kind: 'customer' }, { kind: 'anonymous' }, handoffPrincipal()])
      assert.deepEqual(await h[op].load(req, p), {}, op);
    assert.equal(calls.length, 3, 'nothing is read for anyone who cannot write');
    const missing = staffHandlers(undefined).h[op].load;
    for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER'])
      await assert.rejects(missing(req, principalOf(role)), (e) => e.status === 404, role);
    assert.deepEqual(await missing(req, principalOf('MARKETING')), { resource: { status: 'DRAFT', onboardedBy: '', pins: [] } });
  }
});

test('state: every management role is judged on the stored draft; a customer or hand-off session is handed nothing', async () => {
  const { calls, h } = staffHandlers(record());
  const load = h.get_admin_onboarding_drafts_id_handoff.load;
  for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING'])
    assert.deepEqual(await load(req, principalOf(role)), { resource: record() }, role);
  assert.equal(calls.length, 4);
  for (const p of [{ kind: 'customer' }, { kind: 'anonymous' }, handoffPrincipal()]) assert.deepEqual(await load(req, p), {});
  assert.equal(calls.length, 4);
});

test('the real engine: Marketing issues, reads and revokes only on their own draft in their own PIN code; Assistant Manager only reads', async () => {
  const { h } = staffHandlers(record());
  const decide = async (principal, op, rec = record()) => {
    const { load } = staffHandlers(rec).h[op];
    return az.authorize(principal, op, await load(req, principal));
  };
  for (const op of ['post_admin_onboarding_drafts_id_handoff', 'post_admin_onboarding_drafts_id_handoff_revoke']) {
    assert.equal((await decide(principalOf('MARKETING'), op)).allow, true, op);
    assert.equal((await decide(principalOf('GENERAL_MANAGER'), op)).allow, true);
    assert.equal((await decide(principalOf('SUPER_ADMIN'), op)).allow, true);
    assert.equal(
      (await decide(principalOf('MARKETING'), op, record({ onboardedBy: hex(1) }))).code,
      'SCOPE_DENIED',
      'someone else’s draft',
    );
    assert.equal((await decide(principalOf('MARKETING'), op, record({ pins: [hex(16)] }))).code, 'SCOPE_DENIED', 'a PIN code not theirs');
    assert.equal((await decide(principalOf('MARKETING', { assignedPins: [] }), op)).code, 'SCOPE_DENIED');
    assert.equal((await decide(principalOf('MARKETING'), op, undefined)).allow, true);
    assert.equal((await decide(principalOf('ASSISTANT_MANAGER'), op)).code, 'NO_GRANT');
    assert.equal((await decide(handoffPrincipal(), op)).code, 'WRONG_PRINCIPAL', 'a customer session is not staff');
    assert.equal((await decide({ kind: 'anonymous' }, op)).code, 'UNAUTHENTICATED');
  }
  const read = 'get_admin_onboarding_drafts_id_handoff';
  for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING'])
    assert.equal((await decide(principalOf(role), read)).allow, true, role);
  assert.equal((await decide(principalOf('MARKETING'), read, record({ onboardedBy: hex(1) }))).code, 'SCOPE_DENIED');
  assert.ok(h, 'handlers build');
});

test('the real engine: a hand-off session may call the four customer routes and nothing else; staff may not call them', () => {
  for (const op of ['get_handoff_draft', 'patch_handoff_draft', 'post_handoff_email_verify', 'post_handoff_submit'])
    assert.equal(az.authorize(handoffPrincipal(), op, {}).allow, true, op);
  for (const op of ['get_customers_me', 'get_admin_onboarding', 'post_admin_onboarding_drafts', 'post_admin_onboarding_drafts_id_handoff'])
    assert.equal(az.authorize(handoffPrincipal(), op, {}).allow, false, op);
  assert.equal(az.authorize(handoffPrincipal({ active: false }), 'post_handoff_submit', {}).code, 'HANDOFF_MISMATCH');
  assert.equal(az.authorize(handoffPrincipal({ draftId: undefined }), 'post_handoff_submit', {}).code, 'HANDOFF_MISMATCH');
  for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'MARKETING'])
    assert.equal(
      az.authorize(principalOf(role), 'post_handoff_submit', {}).code,
      'WRONG_PRINCIPAL',
      `${role} cannot submit for a customer`,
    );
  assert.equal(az.authorize({ kind: 'anonymous' }, 'post_handoff_submit', {}).code, 'UNAUTHENTICATED');
  assert.equal(az.authorize({ kind: 'anonymous' }, 'post_handoff_redeem', {}).allow, true, 'redeeming needs no session');
});

// ---- the resolver -------------------------------------------------------------------------------------------------------------------
const TOKEN = 'T'.repeat(43);
const resolverFor = ({ staff = null, handoff = null } = {}) => {
  const seen = { auth: [], handoff: [] };
  const resolve = createPrincipalResolver({
    auth: { resolveAccess: async (t) => (seen.auth.push(t), staff) },
    config: { sessionHmacSecret: 'x'.repeat(32) },
    handoff: handoff === 'none' ? null : { resolveSession: async (t) => (seen.handoff.push(t), handoff) },
  });
  return { resolve, seen };
};
const bearer = (t = TOKEN) => ({ method: 'POST', headers: { authorization: `Bearer ${t}` } });

test('resolver: a bearer that is no staff or customer session is tried as a hand-off session, and only then', async () => {
  const session = { _id: new ObjectId(hex(30)) };
  const { resolve, seen } = resolverFor({ handoff: { principal: handoffPrincipal(), session } });
  const r = await resolve(bearer());
  assert.deepEqual(r.principal, handoffPrincipal());
  assert.equal(r.session, session);
  assert.equal(r.csrfOk, true);
  assert.equal(r.via, 'bearer');
  assert.deepEqual(seen.auth, [TOKEN], 'the ordinary session lookup comes first');
  // an ordinary session wins and the hand-off lookup is never made
  const staff = { principal: { kind: 'management', id: hex(8) }, session: { channel: 'MOBILE', _id: hex(2) }, user: {} };
  const both = resolverFor({ staff, handoff: { principal: handoffPrincipal(), session } });
  assert.equal((await both.resolve(bearer())).principal.kind, 'management');
  assert.equal(both.seen.handoff.length, 0);
  // unknown everywhere: anonymous and rejected
  const none = resolverFor({});
  assert.deepEqual(await none.resolve(bearer()), { principal: { kind: 'anonymous' }, via: null, rejected: true });
  assert.equal(none.seen.handoff.length, 1);
});

test('resolver: a cookie is never a hand-off session, and without the service nothing changes', async () => {
  const { resolve, seen } = resolverFor({ handoff: { principal: handoffPrincipal(), session: {} } });
  const cookieToken = 'C'.repeat(43);
  const r = await resolve({ method: 'GET', headers: { cookie: `__Host-kpf_admin=${cookieToken}` } });
  assert.equal(r.principal.kind, 'anonymous');
  assert.equal(seen.handoff.length, 0, 'the hand-off session is a bearer token for the customer’s own device only');
  const off = resolverFor({ handoff: 'none' });
  assert.equal((await off.resolve(bearer())).rejected, true);
  assert.equal((await resolve({ method: 'GET', headers: {} })).principal.kind, 'anonymous');
});

// ---- the customer handlers ---------------------------------------------------------------------------------------------------------
test('customer handlers: the session and its hand-off record are passed on, the header is required for submit, limits are per address', async () => {
  const calls = [];
  const svc = new Proxy({}, { get: (_, m) => async (arg) => (calls.push([m, arg]), { ok: m }) });
  const h = createHandoffHandlers({ handoffs: svc, drafts: {} });
  const handoff = { _id: new ObjectId(hex(30)) };
  const principal = handoffPrincipal();
  const base = { principal, session: handoff, ip: '203.0.113.5' };
  const mkReq = (body, key) => ({ id: 'r1', body, params: {}, get: (n) => (n === 'Idempotency-Key' ? key : undefined) });
  await h.get_handoff_draft.handle({ ...base, req: mkReq() });
  await h.patch_handoff_draft.handle({ ...base, req: mkReq({ expectedVersion: 1, fullName: 'A B' }) });
  await h.post_handoff_email_verify.handle({ ...base, req: mkReq({ token: 'tok' }) });
  await h.post_handoff_redeem.handle({ ...base, req: mkReq({ token: 'link' }) });
  const byName = Object.fromEntries(calls);
  assert.equal(byName.readDraft.handoff, handoff);
  assert.equal(byName.patchDraft.body.fullName, 'A B');
  assert.equal(byName.verifyEmail.token, 'tok');
  assert.deepEqual([byName.redeem.token, byName.redeem.ip], ['link', '203.0.113.5']);
  await assert.rejects(h.post_handoff_submit.handle({ ...base, req: mkReq({ password: 'x' }, undefined) }), (e) => e.status === 400);
  await assert.rejects(h.post_handoff_submit.handle({ ...base, req: mkReq({ password: 'x' }, 'short') }), (e) => e.status === 400);
  const ok = await h.post_handoff_submit.handle({ ...base, req: mkReq({ password: 'x' }, 'k'.repeat(20)) });
  assert.equal(ok.status, 200);
  for (const op of Object.keys(handoffRules.HANDOFF_ATTEMPT_POLICY))
    assert.deepEqual(h[op].rateLimit({}, { ip: '203.0.113.5' }), { ip: '203.0.113.5' }, op);
  assert.equal(
    (
      await createHandoffHandlers({
        handoffs: { issue: async () => ({ x: 1 }) },
        drafts: {},
      }).post_admin_onboarding_drafts_id_handoff.handle({
        req: { params: { id: DRAFT }, body: {}, id: 'r' },
        user: { _id: new ObjectId(hex(9)), managementRole: 'MARKETING', fullName: 'M' },
        ip: '1.1.1.1',
      })
    ).status,
    202,
  );
});

// ---- the service against scripted collections --------------------------------------------------------------------------------------------
const user = (over = {}) => ({
  _id: new ObjectId(DRAFT),
  principalType: 'CUSTOMER',
  fullName: 'Ravi Patel',
  email: 'ravi@example.com',
  emailKey: 'ravi@example.com',
  mobile: '+919876543210',
  mobileKey: '9876543210',
  accountStatus: 'DRAFT',
  emailVerifiedAt: null,
  ...over,
});
function stored(userDoc = user()) {
  const docs = buildCustomerRecords({
    user: userDoc,
    source: 'MARKETING_HANDOFF',
    marketingUserId: hex(9),
    createdByUserId: hex(9),
    approvalStatus: 'DRAFT',
    profile: {
      fullName: 'Ravi Patel',
      businessName: 'Patel Poultry',
      customerTypesRequested: ['TRADER'],
      gstin: '22AAAAA0000A1Z5',
      alternateMobile: '9123456789',
      additionalInformation: 'Near the bus stand',
    },
    address: {
      stateId: hex(11),
      districtId: hex(12),
      talukaId: hex(13),
      villageCityId: hex(14),
      pinCodeId: PIN,
      pinCode: '999999',
      addressLine1: 'Shop 4, Market Road',
      landmark: 'Opposite the mill',
    },
    at: T0,
  });
  return { profile: docs.profile, address: docs.address };
}
function harness(script = {}, { clock = () => T0 } = {}) {
  const calls = [];
  const sent = [];
  const collection = (name) =>
    new Proxy(
      {},
      {
        get:
          (_, method) =>
          async (...args) => {
            calls.push({ coll: name, method, args });
            const fn = script[name]?.[method];
            if (fn) return fn(...args);
            return method === 'insertOne' ? { insertedId: new ObjectId() } : null;
          },
      },
    );
  const client = {
    startSession: () => {
      const session = { inTransaction: true, withTransaction: async (fn) => fn(), endSession: async () => {} };
      return session;
    },
  };
  const outbox = { enqueue: async (m) => void sent.push(m) };
  const svc = createHandoffService({
    client,
    db: { collection },
    config: { publicWebBaseUrl: 'https://app.example.test' },
    clock,
    outbox,
    drafts: {},
  });
  return { svc, calls, sent, on: (c, m) => calls.filter((x) => x.coll === c && x.method === m) };
}
const actor = { id: new ObjectId(hex(9)), role: 'MARKETING', fullName: 'Meena' };
const draftScript = (extra = {}) => ({
  users: { findOne: async () => user() },
  customerProfiles: { findOne: async () => stored().profile },
  customerAddresses: { findOne: async () => stored().address },
  ...extra,
});

test('issue: a new link is stored as a hash that fits the collection, the link is returned once, the audit event holds no token', async () => {
  let n = 0;
  const hnd = harness(draftScript({ onboardingHandoffs: { findOne: async () => (++n === 1 ? null : { _id: new ObjectId(hex(40)) }) } }));
  const out = await hnd.svc.issue({ draftId: DRAFT, body: { expiresInMinutes: 30 }, actor, ip: '203.0.113.5', requestId: 'req-1' });
  const token = new URLSearchParams(new URL(out.url).hash.slice(1)).get('token');
  assert.ok(token.length >= 40);
  assert.equal(out.url.startsWith('https://app.example.test/handoff#token='), true);
  assert.equal(out.qrPayload, out.url);
  assert.equal(out.singleUse, true);
  assert.equal(new Date(out.expiresAt).getTime(), T0.getTime() + 30 * 60000);
  assert.deepEqual(verdict('post_admin_onboarding_drafts_id_handoff', 202, { data: out, requestId: 'req-1' }), []);
  const [ins] = hnd.on('onboardingHandoffs', 'insertOne');
  const doc = ins.args[0];
  assert.deepEqual(fits(onboardingHandoffsSpec.validator.$jsonSchema, doc), []);
  assert.equal(doc.tokenHash, sha(token));
  assert.equal(JSON.stringify(doc).includes(token), false, 'the raw token is not stored');
  assert.equal(doc.sessionHash, null);
  assert.equal(String(doc.issuedBy), hex(9));
  assert.equal(ins.args[1].session.inTransaction, true, 'written inside the transaction');
  const [event] = hnd.on('auditEvents', 'insertOne');
  assert.equal(event.args[0].action, 'onboarding.handoff.issue');
  assert.equal(JSON.stringify(event.args[0]).includes(token), false);
  assert.equal(hnd.sent.length, 0, 'no email is sent when the link is issued');
});

test('issue: refuses an active or open hand-off, a submitted draft and a missing draft; replaces an expired or revoked one', async () => {
  const withDoc = (doc) => harness(draftScript({ onboardingHandoffs: { findOne: async () => doc } }));
  const live = {
    _id: new ObjectId(hex(40)),
    issuedAt: T0,
    expiresAt: new Date(T0.getTime() + 60000),
    redeemedAt: null,
    revokedAt: null,
    submittedAt: null,
  };
  await assert.rejects(
    withDoc(live).svc.issue({ draftId: DRAFT, body: {}, actor, requestId: 'r' }),
    (e) => e.status === 409 && e.code === 'HANDOFF_ACTIVE',
  );
  const open = { ...live, expiresAt: new Date(T0.getTime() - 1), redeemedAt: T0, sessionExpiresAt: new Date(T0.getTime() + 60000) };
  await assert.rejects(withDoc(open).svc.issue({ draftId: DRAFT, body: {}, actor, requestId: 'r' }), (e) => e.code === 'HANDOFF_ACTIVE');
  for (const dead of [
    { ...live, expiresAt: new Date(T0.getTime() - 1) },
    { ...live, revokedAt: T0 },
  ]) {
    const hnd = withDoc(dead);
    await hnd.svc.issue({ draftId: DRAFT, body: {}, actor, requestId: 'r' });
    const [upd] = hnd.on('onboardingHandoffs', 'updateOne');
    assert.equal(upd.args[1].$inc.issueCount, 1, 'the same record is reused and counted');
    assert.equal(upd.args[1].$set.revokedAt, null);
    assert.equal(upd.args[1].$set.redeemedAt, null);
    assert.equal(hnd.on('onboardingHandoffs', 'insertOne').length, 0);
  }
  const submitted = harness({
    ...draftScript(),
    customerProfiles: { findOne: async () => ({ ...stored().profile, approval: { ...stored().profile.approval, status: 'PENDING' } }) },
  });
  await assert.rejects(submitted.svc.issue({ draftId: DRAFT, body: {}, actor, requestId: 'r' }), (e) => e.code === 'DRAFT_NOT_EDITABLE');
  const gone = harness({ customerProfiles: { findOne: async () => null } });
  await assert.rejects(gone.svc.issue({ draftId: DRAFT, body: {}, actor, requestId: 'r' }), (e) => e.status === 404);
  for (const bad of ['', 'nope', 5, null, undefined, 'g'.repeat(24)])
    await assert.rejects(harness().svc.issue({ draftId: bad, body: {}, actor, requestId: 'r' }), (e) => e.status === 404, String(bad));
  await assert.rejects(
    harness(draftScript()).svc.issue({ draftId: DRAFT, body: { expiresInMinutes: 1 }, actor, requestId: 'r' }),
    (e) => e.status === 422,
  );
});

test('revoke: ends a waiting link or an open session and clears every secret; refuses when nothing is in play', async () => {
  const live = {
    _id: new ObjectId(hex(40)),
    issuedAt: T0,
    expiresAt: new Date(T0.getTime() + 60000),
    redeemedAt: null,
    revokedAt: null,
    submittedAt: null,
  };
  const hnd = harness({ ...draftScript(), onboardingHandoffs: { findOne: async () => live } });
  const out = await hnd.svc.revoke({ draftId: DRAFT, reason: 'Wrong person', actor, ip: null, requestId: 'req-2' });
  const [upd] = hnd.on('onboardingHandoffs', 'updateOne');
  const set = upd.args[1].$set;
  assert.equal(set.revokedAt.getTime(), T0.getTime());
  assert.deepEqual([set.tokenHash, set.sessionHash, set.emailVerify, set.revokeReason], [null, null, null, 'Wrong person']);
  assert.equal(hnd.on('auditEvents', 'insertOne')[0].args[0].reason, 'Wrong person');
  assert.deepEqual(verdict('post_admin_onboarding_drafts_id_handoff_revoke', 200, { data: out, requestId: 'r' }), []);
  for (const dead of [null, { ...live, revokedAt: T0 }, { ...live, submittedAt: T0 }, { ...live, expiresAt: new Date(T0.getTime() - 1) }]) {
    const none = harness({ ...draftScript(), onboardingHandoffs: { findOne: async () => dead } });
    await assert.rejects(
      none.svc.revoke({ draftId: DRAFT, reason: 'x y z', actor, requestId: 'r' }),
      (e) => e.status === 409 && e.code === 'HANDOFF_NOT_ACTIVE',
    );
    assert.equal(none.on('onboardingHandoffs', 'updateOne').length, 0);
  }
});

test('state: the dates are shown, the token never is, and an unknown draft is a 404', async () => {
  const doc = {
    _id: new ObjectId(hex(40)),
    draftUserId: new ObjectId(DRAFT),
    issuedAt: T0,
    expiresAt: new Date(T0.getTime() + 60000),
    redeemedAt: null,
    revokedAt: null,
    submittedAt: null,
    tokenHash: sha('secret'),
  };
  const hnd = harness({ ...draftScript(), onboardingHandoffs: { findOne: async () => doc } });
  const s = await hnd.svc.stateOf(DRAFT);
  assert.equal(s.state, 'ACTIVE');
  assert.equal(JSON.stringify(s).includes(doc.tokenHash), false);
  assert.deepEqual(verdict('get_admin_onboarding_drafts_id_handoff', 200, { data: s, requestId: 'r' }), []);
  const none = await harness(draftScript()).svc.stateOf(DRAFT);
  assert.deepEqual(none, { draftId: DRAFT, state: 'NOT_ISSUED' });
  await assert.rejects(harness({ customerProfiles: { findOne: async () => null } }).svc.stateOf(DRAFT), (e) => e.status === 404);
});

test('session lookup: by the hash of the token, and only an unrevoked, unsubmitted, unexpired session', async () => {
  const doc = { _id: new ObjectId(hex(30)), draftUserId: new ObjectId(DRAFT) };
  const hnd = harness({ onboardingHandoffs: { findOne: async () => doc } });
  const found = await hnd.svc.resolveSession(TOKEN);
  assert.deepEqual(found.principal, { kind: 'handoff', id: hex(30), draftId: DRAFT, active: true });
  assert.equal(found.session, doc);
  const [q] = hnd.on('onboardingHandoffs', 'findOne');
  assert.equal(q.args[0].sessionHash, sha(TOKEN), 'only the hash is ever looked up');
  assert.equal(q.args[0].revokedAt, null);
  assert.equal(q.args[0].submittedAt, null);
  assert.deepEqual(q.args[0].sessionExpiresAt, { $gt: T0 });
  assert.equal(await harness({}).svc.resolveSession(TOKEN), null);
});

test('redeem: one conditional update decides; every kind of unusable link is the same 410; the email link goes out after the commit', async () => {
  const handoffDoc = { _id: new ObjectId(hex(40)), draftUserId: new ObjectId(DRAFT), sessionExpiresAt: new Date(T0.getTime() + 3600000) };
  const hnd = harness(
    draftScript({
      onboardingHandoffs: { findOneAndUpdate: async () => handoffDoc },
    }),
  );
  const out = await hnd.svc.redeem({ token: 'L'.repeat(43), ip: '203.0.113.5', requestId: 'req-3' });
  const [claim] = hnd.on('onboardingHandoffs', 'findOneAndUpdate');
  const [filter, update] = claim.args;
  assert.equal(filter.tokenHash, sha('L'.repeat(43)));
  assert.deepEqual([filter.redeemedAt, filter.revokedAt, filter.submittedAt], [null, null, null]);
  assert.deepEqual(filter.expiresAt, { $gt: T0 });
  assert.equal(update.$set.tokenHash, null, 'the link cannot be found again');
  assert.equal(update.$set.sessionHash, sha(out.sessionToken));
  assert.equal(JSON.stringify(update).includes(out.sessionToken), false);
  assert.equal(new Date(out.expiresAt).getTime(), T0.getTime() + 3600000);
  assert.deepEqual(verdict('post_handoff_redeem', 200, { data: out, requestId: 'r' }), []);
  assert.equal(out.draft.emailVerified, false);
  assert.equal(out.draft.mobile, '+919876543210');
  assert.equal(JSON.stringify(out).includes('passwordHash'), false);
  assert.equal(hnd.sent.length, 1);
  assert.equal(hnd.sent[0].template, 'handoff_verify_email');
  assert.equal(hnd.sent[0].to, 'ravi@example.com');
  assert.match(hnd.sent[0].payload.link, /^https:\/\/app\.example\.test\/handoff\/verify-email#token=/);
  const [mailLink] = hnd.on('onboardingHandoffs', 'updateOne');
  assert.equal(mailLink.args[1].$set.emailVerify.emailKey, 'ravi@example.com');
  assert.equal(JSON.stringify(mailLink.args[1]).includes(new URL(hnd.sent[0].payload.link).searchParams.get('token')), false);
  // an already confirmed address gets no email
  const done = harness(
    draftScript({
      users: { findOne: async () => user({ emailVerifiedAt: T0 }) },
      onboardingHandoffs: { findOneAndUpdate: async () => handoffDoc },
    }),
  );
  assert.equal((await done.svc.redeem({ token: 'L'.repeat(43), requestId: 'r' })).draft.emailVerified, true);
  assert.equal(done.sent.length, 0);
  // unusable: no match, or the account is no longer a draft
  const refused = [
    harness({ onboardingHandoffs: { findOneAndUpdate: async () => null } }),
    harness({ users: { findOne: async () => null }, onboardingHandoffs: { findOneAndUpdate: async () => handoffDoc } }),
  ];
  for (const r of refused) {
    await assert.rejects(
      r.svc.redeem({ token: 'L'.repeat(43), requestId: 'r' }),
      (e) => e.status === 410 && e.code === 'HANDOFF_LINK_INVALID',
    );
    assert.equal(r.sent.length, 0);
  }
});

test('read: the customer sees their own details only, in the contract’s shape; a default contact name stays a default', async () => {
  const handoff = { sessionExpiresAt: new Date(T0.getTime() + 60000) };
  const hnd = harness(draftScript());
  const d = await hnd.svc.readDraft({ principal: handoffPrincipal(), handoff });
  assert.deepEqual(verdict('get_handoff_draft', 200, { data: d, requestId: 'r' }), []);
  assert.equal(d.status, 'DRAFT');
  assert.equal(d.businessName, 'Patel Poultry');
  assert.equal(d.address.pinCodeId, PIN);
  assert.equal('contactPerson' in d.address, false, 'the contact name is only the customer’s own name, so it is not pinned');
  assert.equal('businessName' in d.address, false);
  for (const staffOnly of [
    'createdBy',
    'createdByUserId',
    'createdByMarketingUserId',
    'marketingOwner',
    'approval',
    'passwordHash',
    'emailKey',
    'mobileKey',
  ])
    assert.equal(JSON.stringify(d).includes(staffOnly), false, staffOnly);
  await assert.rejects(
    harness({ ...draftScript(), users: { findOne: async () => null } }).svc.readDraft({ principal: handoffPrincipal(), handoff }),
    (e) => e.status === 401,
  );
});

test('submit: a weak password is refused before the database is touched for a write; nothing is written on any refusal', async () => {
  const handoff = { _id: new ObjectId(hex(30)), sessionExpiresAt: new Date(T0.getTime() + 60000) };
  const consent = { accepted: true, termsVersion: 't1', privacyNoticeVersion: 'p1', language: 'hi' };
  const live = { onboardingHandoffs: { findOne: async () => handoff } };
  const writes = (h) => h.calls.filter((c) => ['insertOne', 'updateOne', 'findOneAndUpdate'].includes(c.method));
  for (const password of ['short', 'password1234', 'ravipatel1234', '9876543210000', 'ravi@example.com']) {
    const hnd = harness({ ...draftScript(), ...live });
    await assert.rejects(
      hnd.svc.submit({ principal: handoffPrincipal(), handoff, body: { password, consent, expectedVersion: 1 }, requestId: 'r' }),
      (e) => e.status === 422 && e.code === 'PASSWORD_REJECTED',
      password,
    );
    assert.equal(writes(hnd).length, 0);
  }
  const strong = 'a long hand-off password 7788';
  const run = (script, over = {}) => {
    const hnd = harness({ ...draftScript(), ...live, ...script });
    return {
      hnd,
      p: hnd.svc.submit({
        principal: handoffPrincipal(),
        handoff,
        body: { password: strong, consent, expectedVersion: 1, ...over },
        requestId: 'r',
      }),
    };
  };
  const a = run({});
  await assert.rejects(a.p, (e) => e.status === 409 && e.code === 'EMAIL_NOT_VERIFIED');
  assert.equal(writes(a.hnd).length, 0);
  const b = run({ users: { findOne: async () => user({ emailVerifiedAt: T0 }) } }, { expectedVersion: 7 });
  await assert.rejects(b.p, (e) => e.status === 412);
  assert.equal(writes(b.hnd).length, 0);
  const c = run({ onboardingHandoffs: { findOne: async () => null } });
  await assert.rejects(c.p, (e) => e.status === 401);
  assert.equal(writes(c.hnd).length, 0);
  const gone = run({ users: { findOne: async () => null } });
  await assert.rejects(gone.p, (e) => e.status === 401);
});
