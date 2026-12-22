// Marketing hand-off (issue, redeem, correct, confirm email, submit, revoke) over real HTTP against the composed app and a real MongoDB replica set.
// Locally these SKIP when MONGODB_URI is unset. In CI (KPF_REQUIRE_DB=1) a missing database fails instead of skipping.
import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { once } from 'node:events';
import { ObjectId } from 'mongodb';
import { totp } from '@kpf/shared';
import { loadEnv } from '../src/config/env.js';
import { connect } from '../src/db/client.js';
import { ensureCollections } from '../src/db/indexes.js';
import { buildApp } from '../src/compose.js';
import { stubBreachCheck } from './helpers/breach-stub.js';
import { createConformanceMiddleware } from '../src/http/response-conformance.js';
import { createLogger } from '../src/logging/logger.js';
import { hashPassword } from '../src/security/passwords.js';
import { purgeAbandonedDrafts } from '../src/worker/jobs.js';

const URI = process.env.MONGODB_URI;
if (process.env.KPF_REQUIRE_DB === '1' && !URI) {
  test('MongoDB integration tests must not be skipped in CI', () => assert.fail('KPF_REQUIRE_DB=1 but MONGODB_URI is not set'));
}

const MANAGER_PASSWORD = 'general manager pass 4455';
const placeId = (n) => n.toString(16).padStart(24, '0');
const PIN_ID = placeId(5);
const UNSERVED_PIN_ID = placeId(6);
const DAY = 86400000;

describe('Marketing hand-off on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
  let ctx;
  let dbName;
  let server;
  let base;
  let env;
  let ipCounter = 10;
  const conformance = createConformanceMiddleware();
  const staff = {};
  const logLines = [];
  const log = createLogger({ write: (line) => logLines.push(line), service: 'kpf-test' });

  before(async () => {
    assert.notEqual(process.env.NODE_ENV, 'production', 'never run integration tests against production');
    dbName = `kpf_test_${crypto.randomBytes(6).toString('hex')}`;
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-handoff' });
    await ensureCollections(ctx.db);
    env = loadEnv({ NODE_ENV: 'test', TRUST_PROXY_HOPS: '1' });
    // The place master starts empty in real life; the registration check is stood in for, as in onboarding.integration.test.js.
    const geography = {
      resolveServiceableAddress: async (address) =>
        address.pinCodeId === PIN_ID
          ? {
              pinCode: '999999',
              stateName: 'Test State',
              districtName: 'Test District',
              talukaName: 'Test Taluka',
              villageCityName: 'Test Town',
            }
          : null,
    };
    const app = buildApp({
      env,
      db: ctx.db,
      client: ctx.client,
      geography,
      version: 'test',
      responseCheck: conformance.middleware,
      log,
      breachCheck: stubBreachCheck(['a leaked buyer passphrase 66']),
    });
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}/api/v1`;
    for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING']) staff[role] = await signedInManager(role);
    staff.MARKETING2 = await signedInManager('MARKETING');
    const now = new Date();
    for (const place of [PIN_ID, UNSERVED_PIN_ID])
      await ctx.db.collection('geoNodes').insertOne({
        _id: new ObjectId(place),
        type: 'PIN_CODE',
        code: place === PIN_ID ? '999999' : '888888',
        parentId: new ObjectId(),
        nameEn: `PIN ${place.slice(-1)}`,
        nameHi: 'पिन',
        active: true,
        sortOrder: 0,
        version: 1,
        createdAt: now,
        updatedAt: now,
      });
    // Both Marketing users may work in both places; the second one is the "someone else" of the tests.
    for (const who of [staff.MARKETING, staff.MARKETING2])
      await ctx.db.collection('marketingPinAssignments').insertOne({
        marketingUserId: new ObjectId(who.id),
        pinCodeIds: [new ObjectId(PIN_ID), new ObjectId(UNSERVED_PIN_ID)],
        effectiveFrom: new Date(Date.now() - DAY),
        effectiveTo: null,
        assignedBy: new ObjectId(staff.SUPER_ADMIN.id),
        active: true,
        version: 1,
        createdAt: now,
        updatedAt: now,
      });
  });
  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    if (!ctx) return;
    if (dbName.startsWith('kpf_test_')) await ctx.db.dropDatabase();
    await ctx.close();
  });

  const newIp = () => `10.4.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
  async function call(method, path, { body, token, headers = {} } = {}) {
    const res = await fetch(base + path, {
      method,
      headers: {
        'X-Forwarded-For': newIp(),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    if (res.status >= 500) console.error(`SERVER ERROR on ${method} ${path}:\n${logLines.slice(-6).join('\n')}`);
    let json;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { raw: text };
    }
    return { status: res.status, json, headers: res.headers };
  }
  const rand = (n) => crypto.randomBytes(n).toString('hex');
  const users = () => ctx.db.collection('users');
  const audit = (action, targetId) => ctx.db.collection('auditEvents').find({ action, targetId }).toArray();

  async function signedInManager(role) {
    const email = `${role.toLowerCase()}-${rand(4)}@example.test`;
    const { insertedId } = await users().insertOne({
      principalType: 'MANAGEMENT',
      fullName: `Test ${role}`,
      email,
      emailKey: email,
      emailVerifiedAt: new Date(),
      passwordHash: await hashPassword(MANAGER_PASSWORD),
      managementRole: role,
      accountStatus: 'ACTIVE',
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: null,
      authVersion: 1,
      mfaRequired: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const login = await call('POST', '/auth/admin/login', { body: { email, password: MANAGER_PASSWORD, deviceName: 'office pc' } });
    assert.equal(login.status, 200, JSON.stringify(login.json));
    const token = login.json.data.session.accessToken;
    const enrol = await call('POST', '/auth/admin/mfa/enrol', { token, body: { factor: 'TOTP' } });
    const confirm = await call('POST', '/auth/admin/mfa/confirm', {
      token,
      body: { challengeId: enrol.json.data.challengeId, code: totp.totp(enrol.json.data.provisioning.secret, Date.now()) },
    });
    assert.equal(confirm.status, 200, JSON.stringify(confirm.json));
    return { id: String(insertedId), email, token };
  }

  const profiles = () => ctx.db.collection('customerProfiles');
  const mobile = () => `9${String(crypto.randomInt(0, 1e9)).padStart(9, '0')}`;
  const draftBody = (over = {}) => ({
    customerData: { fullName: 'Ravi Patel', mobile: mobile(), email: `ravi-${rand(4)}@example.test`, businessName: 'Patel Poultry' },
    requestedCustomerTypes: ['TRADER'],
    address: {
      stateId: placeId(1),
      districtId: placeId(2),
      talukaId: placeId(3),
      villageCityId: placeId(4),
      pinCodeId: PIN_ID,
      addressLine1: 'Shop 4, Market Road',
    },
    marketingPinCodeId: PIN_ID,
    ...over,
  });
  const create = (body, who = 'MARKETING') => call('POST', '/admin/onboarding/drafts', { body, token: staff[who]?.token });
  const patch = (id, body, ifMatch, who = 'MARKETING') =>
    call('PATCH', `/admin/onboarding/drafts/${id}`, {
      body,
      token: staff[who].token,
      headers: ifMatch === undefined ? {} : { 'If-Match': ifMatch },
    });
  const decide = (who, id, action, body) =>
    call('POST', `/admin/onboarding/${id}/${action}`, {
      token: staff[who].token,
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body,
    });

  const PASSWORD = 'a long hand-off password 7788';
  const issue = (id, who = 'MARKETING', body = {}) =>
    call('POST', `/admin/onboarding/drafts/${id}/handoff`, {
      body,
      token: staff[who]?.token,
      headers: { 'Idempotency-Key': crypto.randomUUID() },
    });
  const state = (id, who = 'MARKETING') => call('GET', `/admin/onboarding/drafts/${id}/handoff`, { token: staff[who]?.token });
  const revoke = (id, who = 'MARKETING', reason = 'Customer asked for a new link') =>
    call('POST', `/admin/onboarding/drafts/${id}/handoff/revoke`, {
      body: { reason },
      token: staff[who]?.token,
      headers: { 'Idempotency-Key': crypto.randomUUID() },
    });
  const redeem = (token) => call('POST', '/handoff/redeem', { body: { token } });
  const tokenOf = (url) => new URLSearchParams(new URL(url).hash.slice(1)).get('token');
  const mine = (token) => call('GET', '/handoff/draft', { token });
  const fix = (token, body) => call('PATCH', '/handoff/draft', { token, body });
  const consent = (over = {}) => ({ accepted: true, termsVersion: 'terms-1', privacyNoticeVersion: 'privacy-1', language: 'hi', ...over });
  const submit = (token, body, key = crypto.randomUUID()) =>
    call('POST', '/handoff/submit', { token, body, headers: key ? { 'Idempotency-Key': key } : {} });
  const mails = (to) => ctx.db.collection('emailOutbox').find({ to, template: 'handoff_verify_email' }).sort({ createdAt: 1 }).toArray();
  async function newDraft(who = 'MARKETING') {
    const body = draftBody();
    const r = await create(body, who);
    assert.equal(r.status, 201, JSON.stringify(r.json));
    return { id: r.json.data.id, body, email: body.customerData.email };
  }
  // A draft with a redeemed hand-off: the customer's session token and the draft.
  async function opened(who = 'MARKETING') {
    const d = await newDraft(who);
    const i = await issue(d.id, who);
    assert.equal(i.status, 202, JSON.stringify(i.json));
    const s = await redeem(tokenOf(i.json.data.url));
    assert.equal(s.status, 200, JSON.stringify(s.json));
    return { ...d, link: tokenOf(i.json.data.url), session: s.json.data.sessionToken, version: s.json.data.draft.version };
  }
  async function verified(d) {
    const [mail] = await mails(d.email);
    const r = await call('POST', '/handoff/email/verify', { token: d.session, body: { token: tokenOf(mail.payload.link) } });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return r;
  }

  test('issue: only the staff allowed to, only for their own draft; the link is shown once, only hashes are stored, and the draft is locked', async () => {
    const d = await newDraft();
    assert.equal((await state(d.id)).json.data.state, 'NOT_ISSUED');
    assert.equal((await issue(d.id, 'MARKETING2')).status, 403, 'another Marketing user, outside their own drafts');
    assert.equal((await issue(d.id, 'ASSISTANT_MANAGER')).status, 403, 'read-only role');
    assert.equal((await issue(d.id, 'MARKETING', { expiresInMinutes: 2 })).status, 422);
    assert.equal((await call('POST', `/admin/onboarding/drafts/${d.id}/handoff`, { body: {} })).status, 401);
    const r = await issue(d.id);
    assert.equal(r.status, 202, JSON.stringify(r.json));
    const h = r.json.data;
    assert.equal(h.singleUse, true);
    assert.equal(h.url, h.qrPayload);
    const token = tokenOf(h.url);
    assert.ok(token.length >= 40);
    const doc = await ctx.db.collection('onboardingHandoffs').findOne({ draftUserId: new ObjectId(d.id) });
    assert.equal(JSON.stringify(doc).includes(token), false, 'the raw link token is never stored');
    assert.equal(doc.tokenHash, crypto.createHash('sha256').update(token).digest('hex'));
    const s = (await state(d.id)).json.data;
    assert.equal(s.state, 'ACTIVE');
    assert.equal(JSON.stringify(s).includes(token), false, 'the state never carries the token');
    assert.equal((await state(d.id, 'GENERAL_MANAGER')).status, 200);
    assert.equal((await state(d.id, 'MARKETING2')).status, 403);
    const events = await audit('onboarding.handoff.issue', d.id);
    assert.equal(events.length, 1);
    assert.equal(JSON.stringify(events[0]).includes(token), false, 'no token in the audit log');
    // the lock: staff cannot change a draft whose link is waiting
    const edit = await patch(d.id, { ...d.body, customerData: { ...d.body.customerData, businessName: 'Changed' } }, '"1"');
    assert.equal(edit.status, 409);
    assert.equal(edit.json.code, 'HANDOFF_ISSUED');
    assert.equal((await issue(d.id)).status, 409, 'a second link while one is waiting');
    assert.equal((await issue('f'.repeat(24))).status, 403);
  });

  test('redeem: the link works once, an unknown, used or expired link all answer 410, and the session sees only its own draft', async () => {
    const d = await newDraft();
    const i = await issue(d.id);
    const link = tokenOf(i.json.data.url);
    const bad = await redeem('x'.repeat(40));
    assert.equal(bad.status, 410);
    const r = await redeem(link);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const { sessionToken, draft } = r.json.data;
    assert.equal(draft.id, d.id);
    assert.equal(draft.status, 'DRAFT');
    assert.equal(draft.emailVerified, false);
    assert.equal(draft.businessName, 'Patel Poultry');
    assert.equal(JSON.stringify(r.json).includes('passwordHash'), false);
    assert.equal((await redeem(link)).status, 410, 'a second use');
    assert.equal(
      JSON.stringify(await ctx.db.collection('onboardingHandoffs').findOne({ draftUserId: new ObjectId(d.id) })).includes(sessionToken),
      false,
    );
    assert.equal((await state(d.id)).json.data.state, 'REDEEMED');
    assert.equal((await mine(sessionToken)).json.data.id, d.id);
    // one email to the address on the draft, with a link; the same token never reaches the log or the state
    const sent = await mails(d.email);
    assert.equal(sent.length, 1);
    assert.match(sent[0].payload.link, /\/handoff\/verify-email#token=/);
    // an expired link
    const e = await newDraft();
    const ie = await issue(e.id);
    await ctx.db
      .collection('onboardingHandoffs')
      .updateOne({ draftUserId: new ObjectId(e.id) }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await redeem(tokenOf(ie.json.data.url))).status, 410);
    assert.equal((await state(e.id)).json.data.state, 'EXPIRED');
    assert.equal((await issue(e.id)).status, 202, 'an expired link can be replaced');
  });

  test('the session is for the customer side only, and staff sessions are not for the customer side', async () => {
    const d = await opened();
    assert.equal((await call('GET', '/admin/onboarding?limit=1', { token: d.session })).status, 403);
    assert.equal((await call('GET', '/customers/me', { token: d.session })).status, 403);
    assert.equal(
      (await call('PATCH', `/admin/onboarding/drafts/${d.id}`, { token: d.session, body: d.body, headers: { 'If-Match': '"1"' } })).status,
      403,
    );
    assert.equal((await mine(staff.SUPER_ADMIN.token)).status, 403, 'staff cannot act as the customer');
    assert.equal((await mine(undefined)).status, 401);
    assert.equal((await mine('z'.repeat(43))).status, 401);
    assert.equal(
      (
        await call('POST', '/handoff/submit', {
          token: staff.GENERAL_MANAGER.token,
          body: { password: PASSWORD, consent: consent(), expectedVersion: 1 },
        })
      ).status,
      403,
    );
    // nor can the Marketing user who prepared the draft set the password, confirm the e-mail or agree on the customer's behalf (GAP-03-02)
    for (const path of ['/handoff/submit', '/handoff/email/verify', '/handoff/redeem']) {
      const r = await call('POST', path, {
        token: staff.MARKETING.token,
        body: { password: PASSWORD, consent: consent(), expectedVersion: d.version },
      });
      assert.ok([403, 422].includes(r.status), `${path}: ${r.status}`);
    }
  });

  test('correct: the customer changes their own details; a stale version is refused; a new email address resets the confirmation', async () => {
    const d = await opened();
    assert.equal((await fix(d.session, { expectedVersion: 1 })).status, 422, 'nothing to change');
    const r = await fix(d.session, { expectedVersion: d.version, businessName: 'Patel Eggs and Poultry' });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.data.businessName, 'Patel Eggs and Poultry');
    assert.equal(r.json.data.version, d.version + 1);
    assert.equal((await fix(d.session, { expectedVersion: d.version, businessName: 'Stale' })).status, 412);
    assert.equal((await fix(d.session, { expectedVersion: d.version + 1, gstin: 'bad' })).status, 422);
    assert.equal((await fix(d.session, { expectedVersion: d.version + 1, mobile: '12345' })).status, 422);
    const other = await newDraft();
    assert.equal(
      (await fix(d.session, { expectedVersion: d.version + 1, mobile: other.body.customerData.mobile })).status,
      409,
      'a number that belongs to another account',
    );
    assert.equal(
      (await fix(d.session, { expectedVersion: d.version + 1, address: { ...draftBody().address, pinCodeId: UNSERVED_PIN_ID } })).status,
      422,
      'a PIN code that is not served',
    );
    assert.equal((await audit('onboarding.draft.customer_update', d.id)).length, 1, 'one audit event for the one real change');
    // email: verified, then changed
    await verified(d);
    assert.equal((await mine(d.session)).json.data.emailVerified, true);
    const newEmail = `new-${rand(4)}@example.test`;
    const c = await fix(d.session, { expectedVersion: d.version + 1, email: newEmail });
    assert.equal(c.status, 200, JSON.stringify(c.json));
    assert.equal(c.json.data.emailVerified, false);
    assert.equal((await mails(newEmail)).length, 1, 'a new link goes to the new address');
  });

  test('email: the link works once, only for the address now on the draft, and a changed address kills the old link', async () => {
    const d = await opened();
    const [first] = await mails(d.email);
    const old = tokenOf(first.payload.link);
    const bad = await call('POST', '/handoff/email/verify', { token: d.session, body: { token: 'q'.repeat(43) } });
    assert.equal(bad.status, 410);
    const newEmail = `moved-${rand(4)}@example.test`;
    assert.equal((await fix(d.session, { expectedVersion: d.version, email: newEmail })).status, 200);
    const stale = await call('POST', '/handoff/email/verify', { token: d.session, body: { token: old } });
    assert.equal(stale.status, 410, 'the link for the old address no longer works');
    const [fresh] = await mails(newEmail);
    const ok = await call('POST', '/handoff/email/verify', { token: d.session, body: { token: tokenOf(fresh.payload.link) } });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal(ok.json.data.emailVerified, true);
    assert.equal(
      (await call('POST', '/handoff/email/verify', { token: d.session, body: { token: tokenOf(fresh.payload.link) } })).status,
      410,
      'once',
    );
    const user = await users().findOne({ _id: new ObjectId(d.id) });
    assert.ok(user.emailVerifiedAt instanceof Date);
  });

  test('submit: needs the confirmed email, a good password, the current version and the header; then the account waits for approval and the session ends', async () => {
    const d = await opened();
    const body = (over = {}) => ({ password: PASSWORD, consent: consent(), expectedVersion: d.version, ...over });
    const early = await submit(d.session, body());
    assert.equal(early.status, 409, 'email not confirmed yet');
    await verified(d);
    assert.equal((await submit(d.session, body({ password: 'short' }))).status, 422);
    assert.equal((await submit(d.session, body({ password: 'password1234' }))).status, 422);
    assert.equal((await submit(d.session, body({ password: 'a leaked buyer passphrase 66' }))).json.code, 'PASSWORD_REJECTED');
    assert.equal((await submit(d.session, body(), null)).status, 400, 'Idempotency-Key is required');
    assert.equal((await submit(d.session, body({ expectedVersion: d.version + 5 }))).status, 412);
    assert.equal((await submit(d.session, body({ consent: consent({ accepted: false }) }))).status, 422);
    assert.equal(
      await ctx.db.collection('consentRecords').countDocuments({ userId: new ObjectId(d.id) }),
      0,
      'no consent until a real submit',
    );
    const r = await submit(d.session, body());
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.data.status, 'PENDING_APPROVAL');
    assert.equal(JSON.stringify(r.json).includes('marketingOwner'), false, 'the customer is not shown the staff member');
    const user = await users().findOne({ _id: new ObjectId(d.id) });
    assert.equal(user.accountStatus, 'PENDING_APPROVAL');
    assert.equal(user.language, 'hi');
    assert.match(user.passwordHash, /^\$argon2/);
    const c = await ctx.db.collection('consentRecords').find({ userId: user._id }).toArray();
    assert.equal(c.length, 1);
    assert.equal(c[0].source, 'MARKETING_HANDOFF');
    assert.equal(c[0].termsVersion, 'terms-1');
    assert.equal((await profiles().findOne({ userId: user._id })).approval.status, 'PENDING');
    assert.equal((await audit('onboarding.handoff.submit', d.id)).length, 1);
    assert.equal((await state(d.id)).json.data.state, 'SUBMITTED');
    // the session is over and cannot submit twice
    assert.equal((await mine(d.session)).status, 401);
    assert.equal((await submit(d.session, body())).status, 401);
    assert.equal((await redeem(d.link)).status, 410);
    // Marketing cannot edit it any more; it is in the review queue; a different person approves it; the customer signs in with their own password
    assert.equal((await patch(d.id, d.body, '"1"')).status, 403);
    const q = await call('GET', '/admin/onboarding?status=PENDING_APPROVAL&limit=100', { token: staff.GENERAL_MANAGER.token });
    assert.ok(q.json.items.some((x) => x.id === d.id));
    const approve = await decide('GENERAL_MANAGER', d.id, 'approve', {
      approvedCustomerTypes: ['TRADER'],
      expectedVersion: r.json.data.version,
    });
    assert.equal(approve.status, 200, JSON.stringify(approve.json));
    const login = await call('POST', '/auth/login', { body: { identifier: d.email, password: PASSWORD, deviceName: 'phone' } });
    assert.equal(login.status, 200, JSON.stringify(login.json));
  });

  test('revoke: the link and the open session stop, the draft can be edited again, and a new link can be issued', async () => {
    const d = await opened();
    assert.equal((await revoke(d.id, 'MARKETING2')).status, 403);
    assert.equal((await revoke(d.id, 'ASSISTANT_MANAGER')).status, 403);
    const bad = await call('POST', `/admin/onboarding/drafts/${d.id}/handoff/revoke`, {
      body: { reason: 'x' },
      token: staff.MARKETING.token,
    });
    assert.equal(bad.status, 422);
    const r = await revoke(d.id);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.data.state, 'REVOKED');
    const ev = await audit('onboarding.handoff.revoke', d.id);
    assert.equal(ev.length, 1);
    assert.equal(ev[0].reason, 'Customer asked for a new link');
    assert.equal((await mine(d.session)).status, 401, 'the open session ends at once');
    assert.equal((await fix(d.session, { expectedVersion: d.version, businessName: 'Late' })).status, 401);
    assert.equal((await redeem(d.link)).status, 410);
    assert.equal((await revoke(d.id)).status, 409, 'nothing left to revoke');
    const edit = await patch(d.id, { ...d.body, customerData: { ...d.body.customerData, businessName: 'Staff edit' } }, `"${d.version}"`);
    assert.equal(edit.status, 200, JSON.stringify(edit.json));
    const again = await issue(d.id);
    assert.equal(again.status, 202);
    assert.notEqual(tokenOf(again.json.data.url), d.link);
    assert.equal((await redeem(tokenOf(again.json.data.url))).status, 200);
  });

  test('two people redeeming the same link at once: exactly one gets a session', async () => {
    const d = await newDraft();
    const link = tokenOf((await issue(d.id)).json.data.url);
    const results = await Promise.all(Array.from({ length: 6 }, () => redeem(link)));
    assert.equal(results.filter((x) => x.status === 200).length, 1, results.map((x) => x.status).join(','));
    assert.equal(results.filter((x) => x.status === 410).length, 5);
  });

  test('a hand-off only exists for a draft: a submitted customer, a missing draft and a self-registered account are refused', async () => {
    const done = await opened();
    await verified(done);
    await submit(done.session, { password: PASSWORD, consent: consent(), expectedVersion: done.version });
    // Marketing is stopped by the policy (a submitted record is no longer a draft); General Manager and Super Admin by the service.
    assert.equal((await issue(done.id)).status, 403);
    for (const who of ['GENERAL_MANAGER', 'SUPER_ADMIN']) {
      const r = await issue(done.id, who);
      assert.equal(r.status, 409, who);
      assert.equal(r.json.code, 'DRAFT_NOT_EDITABLE', who);
    }
    assert.equal((await issue('0'.repeat(24), 'GENERAL_MANAGER')).status, 404);
    assert.equal((await state('0'.repeat(24), 'GENERAL_MANAGER')).status, 404);
    assert.equal((await issue('not-an-id', 'GENERAL_MANAGER')).status, 404);
  });

  test('Marketing scope on real data (P1-153): a customer a Marketing user onboarded in an assigned PIN code is theirs to see; nobody else’s is, and it stops with the assignment', async () => {
    const d = await opened('MARKETING');
    await verified(d);
    const done = await submit(d.session, { password: PASSWORD, consent: consent(), expectedVersion: d.version });
    assert.equal(done.status, 200, JSON.stringify(done.json));
    const ids = async (who) => {
      const r = await call('GET', '/admin/onboarding?limit=100', { token: staff[who].token });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      return r.json.items.map((x) => x.id);
    };
    const read = (who) => call('GET', `/admin/onboarding/${d.id}`, { token: staff[who].token });
    const assignments = ctx.db.collection('marketingPinAssignments');
    const who = { marketingUserId: new ObjectId(staff.MARKETING.id) };
    assert.equal((await ids('MARKETING')).includes(d.id), true, 'the one who onboarded it, in an assigned PIN code');
    assert.equal((await ids('MARKETING2')).includes(d.id), false, 'another Marketing user, same PIN codes');
    assert.equal((await ids('GENERAL_MANAGER')).includes(d.id), true);
    assert.equal((await read('MARKETING')).status, 200);
    const other = await read('MARKETING2');
    assert.equal(other.status, 403);
    assert.equal(other.json.code, 'SCOPE_DENIED');
    assert.equal(JSON.stringify((await read('MARKETING')).json).includes(PASSWORD), false);
    try {
      // The assignment shrinks to another place: the customer is no longer in scope, though they onboarded it.
      await assignments.updateOne(who, { $set: { pinCodeIds: [new ObjectId(UNSERVED_PIN_ID)] } });
      assert.equal((await ids('MARKETING')).includes(d.id), false);
      assert.equal((await read('MARKETING')).status, 403);
      // Back to both places, then the assignment ends.
      await assignments.updateOne(who, { $set: { pinCodeIds: [new ObjectId(PIN_ID), new ObjectId(UNSERVED_PIN_ID)] } });
      assert.equal((await ids('MARKETING')).includes(d.id), true);
      await assignments.updateOne(who, { $set: { effectiveTo: new Date(Date.now() - 1000) } });
      assert.equal((await ids('MARKETING')).includes(d.id), false);
      assert.equal((await read('MARKETING')).status, 403);
    } finally {
      await assignments.updateOne(who, { $set: { pinCodeIds: [new ObjectId(PIN_ID), new ObjectId(UNSERVED_PIN_ID)], effectiveTo: null } });
    }
  });

  test('purge (D-0108): a draft older than 30 days is removed with its address and hand-off; a young one, one with a live link and a submitted customer are not', async () => {
    const old = await newDraft();
    const young = await newDraft();
    const waiting = await newDraft();
    await issue(waiting.id);
    const submitted = await opened();
    await verified(submitted);
    assert.equal(
      (await submit(submitted.session, { password: PASSWORD, consent: consent(), expectedVersion: submitted.version })).status,
      200,
    );
    const oid = (d) => new ObjectId(d.id);
    await issue(old.id);
    await ctx.db
      .collection('onboardingHandoffs')
      .updateOne({ draftUserId: oid(old) }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    const longAgo = new Date(Date.now() - 31 * DAY);
    await profiles().updateMany({ userId: { $in: [oid(old), oid(waiting), oid(submitted)] } }, { $set: { createdAt: longAgo } });
    await profiles().updateOne({ userId: oid(young) }, { $set: { createdAt: new Date(Date.now() - 29 * DAY) } });
    const r = await purgeAbandonedDrafts({ db: ctx.db, days: 30 });
    assert.ok(r.purged >= 1);
    const count = async (coll, key, d) => ctx.db.collection(coll).countDocuments({ [key]: oid(d) });
    for (const [coll, key] of [
      ['users', '_id'],
      ['customerProfiles', 'userId'],
      ['customerAddresses', 'customerUserId'],
      ['onboardingHandoffs', 'draftUserId'],
    ])
      assert.equal(await count(coll, key, old), 0, coll);
    for (const d of [young, waiting, submitted]) assert.equal(await count('users', '_id', d), 1);
    assert.equal(await count('customerProfiles', 'userId', submitted), 1);
    assert.equal(await count('onboardingHandoffs', 'draftUserId', waiting), 1);
    // the person's own mobile number and email can be registered again
    const again = await create(draftBody({ customerData: { ...old.body.customerData } }));
    assert.equal(again.status, 201, JSON.stringify(again.json));
    const ev = await ctx.db.collection('auditEvents').findOne({ action: 'ABANDONED_DRAFTS_PURGED' });
    assert.ok(ev);
    assert.equal(JSON.stringify(ev).includes(old.email), false);
  });
});
