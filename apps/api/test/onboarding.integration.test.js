// End-to-end tests of the onboarding review (queue, one registration, approve, reject, Super Admin override) and the customer's
// own profile (GET and PATCH /customers/me), over real HTTP against the composed app and a real MongoDB replica set.
// Locally these SKIP when MONGODB_URI is unset. In CI (KPF_REQUIRE_DB=1) a missing database fails instead of skipping.
import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { once } from 'node:events';
import { Long, ObjectId } from 'mongodb';
import { totp } from '@kpf/shared';
import { loadEnv } from '../src/config/env.js';
import { connect } from '../src/db/client.js';
import { ensureCollections } from '../src/db/indexes.js';
import { buildApp } from '../src/compose.js';
import { stubBreachCheck } from './helpers/breach-stub.js';
import { createConformanceMiddleware } from '../src/http/response-conformance.js';
import { createLogger } from '../src/logging/logger.js';
import { hashPassword } from '../src/security/passwords.js';
import { createCaptureTransport } from '../src/email/outbox.js';
import { sendQueuedEmails } from '../src/worker/jobs.js';

const URI = process.env.MONGODB_URI;
if (process.env.KPF_REQUIRE_DB === '1' && !URI) {
  test('MongoDB integration tests must not be skipped in CI', () => assert.fail('KPF_REQUIRE_DB=1 but MONGODB_URI is not set'));
}

const PASSWORD = 'correct horse battery staple 7';
const MANAGER_PASSWORD = 'general manager pass 4455';
const REASON = 'Business name does not match the GSTIN';

describe('onboarding review and the customer own profile on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
  let ctx;
  let dbName;
  let server;
  let base;
  let env;
  let ipCounter = 10;
  const transport = createCaptureTransport();
  const conformance = createConformanceMiddleware();
  const placeId = (n) => n.toString(16).padStart(24, '0');
  const PLACE_IDS = { stateId: placeId(1), districtId: placeId(2), talukaId: placeId(3), villageCityId: placeId(4), pinCodeId: placeId(5) };
  const staff = {}; // role -> { id, email, token }
  const logLines = [];
  const log = createLogger({ write: (line) => logLines.push(line), service: 'kpf-test' });

  before(async () => {
    assert.notEqual(process.env.NODE_ENV, 'production', 'never run integration tests against production');
    dbName = `kpf_test_${crypto.randomBytes(6).toString('hex')}`;
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-onboarding' });
    await ensureCollections(ctx.db);
    // A short re-authentication window, so the override test can show an old sign-in being refused.
    env = loadEnv({ NODE_ENV: 'test', TRUST_PROXY_HOPS: '1', STEP_UP_MAX_AGE_SECONDS: '900' });
    const geography = {
      resolveServiceableAddress: async (address) =>
        address.pinCodeId === PLACE_IDS.pinCodeId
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
  });
  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    if (!ctx) return;
    if (dbName.startsWith('kpf_test_')) await ctx.db.dropDatabase();
    await ctx.close();
  });

  const newIp = () => `10.2.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
  async function call(method, path, { body, token, ip = newIp(), headers = {} } = {}) {
    const res = await fetch(base + path, {
      method,
      headers: {
        'X-Forwarded-For': ip,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    // A 500 is always a defect: show what the server logged, so the failure explains itself in the CI log.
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
  const mobile = () => `9${String(crypto.randomInt(0, 1e9)).padStart(9, '0')}`;
  const users = () => ctx.db.collection('users');
  const profiles = () => ctx.db.collection('customerProfiles');
  const audit = (action, targetId) => ctx.db.collection('auditEvents').find({ action, targetId }).toArray();
  const outbox = (to, template) => ctx.db.collection('emailOutbox').find({ to, template }).toArray();

  // ---- people --------------------------------------------------------------------------------------------------------------------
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
    assert.equal(enrol.status, 200, JSON.stringify(enrol.json));
    const confirm = await call('POST', '/auth/admin/mfa/confirm', {
      token,
      body: { challengeId: enrol.json.data.challengeId, code: totp.totp(enrol.json.data.provisioning.secret, Date.now()) },
    });
    assert.equal(confirm.status, 200, JSON.stringify(confirm.json));
    return { id: String(insertedId), email, token };
  }

  const registration = (over = {}) => ({
    fullName: 'Test Buyer',
    mobile: mobile(),
    email: `buyer-${rand(5)}@example.test`,
    password: PASSWORD,
    businessName: 'Test Traders',
    customerTypesRequested: ['TRADER'],
    address: { ...PLACE_IDS, addressLine1: '12 Test Road' },
    consent: { accepted: true, termsVersion: 't1', privacyNoticeVersion: 'p1', language: 'en' },
    ...over,
  });
  const transportMail = async (to) => {
    await sendQueuedEmails({ db: ctx.db, transport, limit: 500 });
    return [...transport.sent].reverse().find((m) => m.to === to);
  };
  // Register, confirm the email, sign in: a customer waiting for approval.
  async function newCustomer(over = {}) {
    const body = registration(over);
    const reg = await call('POST', '/auth/customer/register', { body });
    assert.equal(reg.status, 202, JSON.stringify(reg.json));
    const mail = await transportMail(body.email);
    const verify = await call('POST', '/auth/email/verify', { body: { token: /token=([A-Za-z0-9_-]+)/.exec(mail.text)[1] } });
    assert.equal(verify.status, 200, JSON.stringify(verify.json));
    const user = await users().findOne({ emailKey: body.email });
    const login = await call('POST', '/auth/login', { body: { identifier: body.email, password: PASSWORD, deviceName: 'phone' } });
    assert.equal(login.status, 200, JSON.stringify(login.json));
    return { id: String(user._id), email: body.email, body, token: login.json.data.accessToken };
  }

  const queue = (role, query = '') => call('GET', `/admin/onboarding${query}`, { token: staff[role].token });
  const one = (role, id) => call('GET', `/admin/onboarding/${id}`, { token: staff[role].token });
  const decide = (role, id, action, body, { key = crypto.randomUUID(), noKey = false, token } = {}) =>
    call('POST', `/admin/onboarding/${id}/${action}`, {
      token: token ?? staff[role].token,
      headers: noKey ? {} : { 'Idempotency-Key': key },
      body,
    });

  // ---- the queue and the single read ----------------------------------------------------------------------------------------------
  describe('the queue and one registration', () => {
    let c1;
    let c2;
    before(async () => {
      c1 = await newCustomer({ customerTypesRequested: ['TRADER', 'RESTAURANT'] });
      c2 = await newCustomer();
    });

    test('Super Admin, General Manager and Assistant Manager read the queue, oldest first, with the registration in full', async () => {
      for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER']) {
        const r = await queue(role);
        assert.equal(r.status, 200, `${role} ${JSON.stringify(r.json)}`);
        const ids = r.json.items.map((i) => i.id);
        assert.ok(ids.includes(c1.id) && ids.includes(c2.id), role);
        assert.ok(ids.indexOf(c1.id) < ids.indexOf(c2.id), 'the longer-waiting registration is first');
      }
      const item = (await queue('SUPER_ADMIN')).json.items.find((i) => i.id === c1.id);
      assert.equal(item.status, 'PENDING_APPROVAL');
      assert.equal(item.version, 1);
      assert.deepEqual(item.customer.requestedCustomerTypes, ['TRADER', 'RESTAURANT']);
      assert.equal(item.customer.approvedCustomerTypes, undefined, 'nothing is approved yet');
      assert.equal(item.customer.mobileMasked, `+91XXXXXX${c1.body.mobile.slice(-4)}`);
      assert.equal(item.customer.addresses[0].pinCode, '999999');
      assert.equal(item.customer.addresses[0].villageCity, 'Test Town');
      assert.deepEqual(item.approvalHistory, []);
      assert.equal(item.marketingOwner, undefined);
      const text = JSON.stringify(item);
      for (const leak of ['passwordHash', 'argon2', c1.body.mobile + '"', '+91' + c1.body.mobile])
        assert.equal(text.includes(leak), false, leak);
    });

    test('GET one: the same resource; an unknown id and a malformed id are both 404', async () => {
      const r = await one('GENERAL_MANAGER', c1.id);
      assert.equal(r.status, 200);
      assert.equal(r.json.data.id, c1.id);
      assert.equal(r.json.data.customer.email, c1.email);
      assert.equal((await one('GENERAL_MANAGER', placeId(99))).status, 404);
      assert.equal((await one('GENERAL_MANAGER', 'not-an-id')).status, 404);
      assert.equal((await one('GENERAL_MANAGER', c1.id + 'f')).status, 404);
    });

    test('paging, the status filter and the PIN code filter', async () => {
      const first = await queue('SUPER_ADMIN', '?limit=1');
      assert.equal(first.json.items.length, 1);
      assert.ok(first.json.nextCursor);
      const second = await queue('SUPER_ADMIN', `?limit=1&cursor=${first.json.nextCursor}`);
      assert.equal(second.status, 200);
      assert.notEqual(second.json.items[0].id, first.json.items[0].id);
      const walked = [];
      let cursor = null;
      for (let i = 0; i < 20; i++) {
        const page = await queue('SUPER_ADMIN', `?limit=1${cursor ? `&cursor=${cursor}` : ''}`);
        walked.push(...page.json.items.map((x) => x.id));
        cursor = page.json.nextCursor;
        if (!cursor) break;
      }
      assert.equal(new Set(walked).size, walked.length, 'no registration on two pages');
      assert.ok(walked.includes(c1.id) && walked.includes(c2.id));

      assert.equal((await queue('SUPER_ADMIN', '?cursor=not-a-cursor')).status, 400);
      assert.equal((await queue('SUPER_ADMIN', '?limit=0')).status, 422);
      assert.equal((await queue('SUPER_ADMIN', '?status=SUSPENDED')).status, 422);
      assert.equal((await queue('SUPER_ADMIN', '?status=ACTIVE&status=REJECTED')).status, 422, 'a repeated parameter is not a status');
      assert.equal((await queue('SUPER_ADMIN', '?pinCodeId=zzz')).status, 422);
      const here = await queue('SUPER_ADMIN', `?pinCodeId=${PLACE_IDS.pinCodeId}`);
      assert.ok(here.json.items.some((i) => i.id === c1.id));
      const elsewhere = await queue('SUPER_ADMIN', `?pinCodeId=${placeId(77)}`);
      assert.deepEqual(elsewhere.json.items, []);
      const approvedList = await queue('SUPER_ADMIN', '?status=ACTIVE');
      assert.equal(
        approvedList.json.items.some((i) => i.id === c1.id),
        false,
      );
    });

    test('who is refused: nobody signed in, a customer, and Marketing (who sees nothing until PIN codes are assigned to them)', async () => {
      assert.equal((await call('GET', '/admin/onboarding')).status, 401);
      assert.equal((await call('GET', `/admin/onboarding/${c1.id}`)).status, 401);
      assert.equal((await call('GET', '/admin/onboarding', { token: c1.token })).status, 403);
      assert.equal((await call('GET', `/admin/onboarding/${c1.id}`, { token: c1.token })).status, 403);
      const marketing = await queue('MARKETING');
      assert.equal(marketing.status, 200);
      assert.deepEqual(marketing.json.items, [], 'no assigned PIN codes: nothing is in scope');
      const owned = await one('MARKETING', c1.id);
      const missing = await one('MARKETING', placeId(99));
      assert.equal(owned.status, 403);
      assert.equal(owned.json.code, 'SCOPE_DENIED');
      assert.equal(missing.status, 403, 'a registration that does not exist is refused exactly like one outside their scope');
      assert.equal(missing.json.code, 'SCOPE_DENIED');
      assert.equal((await decide('MARKETING', c1.id, 'approve', { approvedCustomerTypes: ['TRADER'], expectedVersion: 1 })).status, 403);
    });
  });

  // ---- approve --------------------------------------------------------------------------------------------------------------------
  describe('approve', () => {
    let c;
    before(async () => {
      c = await newCustomer({ customerTypesRequested: ['TRADER', 'RESTAURANT'] });
    });

    test('who may decide: not Assistant Manager, not a customer, nobody signed in; no key is a 400', async () => {
      const body = { approvedCustomerTypes: ['TRADER'], expectedVersion: 1 };
      assert.equal((await decide('ASSISTANT_MANAGER', c.id, 'approve', body)).status, 403);
      assert.equal(
        (await decide('GENERAL_MANAGER', c.id, 'approve', body, { token: c.token })).status,
        403,
        'a customer is not a reviewer',
      );
      const anonymous = await call('POST', `/admin/onboarding/${c.id}/approve`, {
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        body,
      });
      assert.equal(anonymous.status, 401);
      assert.equal((await decide('GENERAL_MANAGER', c.id, 'approve', body, { noKey: true })).status, 400);
      assert.equal((await users().findOne({ _id: new ObjectId(c.id) })).accountStatus, 'PENDING_APPROVAL', 'nothing changed');
    });

    test('bad bodies are refused before anything is read: empty, repeated or unknown types, extra fields, long remarks, wrong version type', async () => {
      const ok = { approvedCustomerTypes: ['TRADER'], expectedVersion: 1 };
      for (const bad of [
        { ...ok, approvedCustomerTypes: [] },
        { ...ok, approvedCustomerTypes: ['TRADER', 'TRADER'] },
        { ...ok, approvedCustomerTypes: ['WHOLESALER'] },
        { ...ok, role: 'SUPER_ADMIN' },
        { ...ok, remarks: 'r'.repeat(501) },
        { ...ok, expectedVersion: '1' },
        { ...ok, expectedVersion: 0 },
        { approvedCustomerTypes: ['TRADER'] },
      ]) {
        const r = await decide('GENERAL_MANAGER', c.id, 'approve', bad);
        assert.equal(r.status, 422, JSON.stringify(bad));
      }
      const wrong = await decide('GENERAL_MANAGER', c.id, 'approve', { approvedCustomerTypes: ['SHOP_OWNER'], expectedVersion: 1 });
      assert.equal(wrong.status, 422);
      assert.equal(wrong.json.code, 'TYPE_NOT_REQUESTED', 'a type the customer did not ask for');
      const stale = await decide('GENERAL_MANAGER', c.id, 'approve', { approvedCustomerTypes: ['TRADER'], expectedVersion: 7 });
      assert.equal(stale.status, 412);
      assert.equal(stale.json.code, 'VERSION_MISMATCH');
      assert.equal((await decide('GENERAL_MANAGER', placeId(98), 'approve', ok)).status, 404);
      assert.equal((await users().findOne({ _id: new ObjectId(c.id) })).accountStatus, 'PENDING_APPROVAL', 'still waiting');
    });

    test('General Manager approves a subset of what was asked: account, profile, history, audit event and one email, together', async () => {
      const key = crypto.randomUUID();
      const r = await decide(
        'GENERAL_MANAGER',
        c.id,
        'approve',
        { approvedCustomerTypes: ['TRADER'], expectedVersion: 1, remarks: ' Visited the shop ' },
        { key },
      );
      assert.equal(r.status, 200, JSON.stringify(r.json));
      const d = r.json.data;
      assert.equal(d.status, 'ACTIVE');
      assert.equal(d.version, 2);
      assert.equal(d.customer.status, 'ACTIVE');
      assert.deepEqual(d.customer.approvedCustomerTypes, ['TRADER']);
      assert.deepEqual(d.customer.requestedCustomerTypes, ['TRADER', 'RESTAURANT'], 'what was asked is kept');
      assert.equal(d.customer.approvedBy.id, staff.GENERAL_MANAGER.id);
      assert.equal(d.customer.approvedBy.displayName, 'Test GENERAL_MANAGER');
      assert.equal(d.approvalHistory.length, 1);
      assert.equal(d.approvalHistory[0].decision, 'APPROVED');
      assert.equal(d.approvalHistory[0].actor.role, 'GENERAL_MANAGER');
      assert.equal(d.approvalHistory[0].remarks, 'Visited the shop', 'trimmed');

      const user = await users().findOne({ _id: new ObjectId(c.id) });
      const profile = await profiles().findOne({ userId: user._id });
      assert.equal(user.accountStatus, 'ACTIVE');
      assert.deepEqual(profile.customerTypes, ['TRADER']);
      assert.equal(profile.approval.status, 'APPROVED');
      assert.equal(profile.version, 2);

      const events = await audit('onboarding.approve', c.id);
      assert.equal(events.length, 1);
      assert.equal(events[0].actorRole, 'GENERAL_MANAGER');
      assert.equal(events[0].before.accountStatus, 'PENDING_APPROVAL');
      assert.equal(events[0].after.accountStatus, 'ACTIVE');
      assert.deepEqual(events[0].after.customerTypes, ['TRADER']);
      assert.equal(events[0].after.version, 2);

      const mail = await transportMail(c.email);
      assert.ok(mail.subject.includes('approved'), mail.subject);
      assert.equal((await outbox(c.email, 'account_approved')).length, 1);

      // The same request again, with the same key: the same answer, and nothing done twice.
      const replay = await decide(
        'GENERAL_MANAGER',
        c.id,
        'approve',
        { approvedCustomerTypes: ['TRADER'], expectedVersion: 1, remarks: ' Visited the shop ' },
        { key },
      );
      assert.equal(replay.status, 200);
      assert.deepEqual(replay.json.data, d);
      assert.equal((await audit('onboarding.approve', c.id)).length, 1);
      assert.equal((await outbox(c.email, 'account_approved')).length, 1, 'no second email');
      assert.equal((await profiles().findOne({ userId: user._id })).version, 2);
      const reused = await decide(
        'GENERAL_MANAGER',
        c.id,
        'approve',
        { approvedCustomerTypes: ['TRADER', 'RESTAURANT'], expectedVersion: 1 },
        { key },
      );
      assert.equal(reused.status, 422);
      assert.equal(reused.json.code, 'IDEMPOTENCY_KEY_REUSED');

      // A new decision on an account that is already active is a conflict, not a second approval.
      const again = await decide('SUPER_ADMIN', c.id, 'approve', { approvedCustomerTypes: ['TRADER'], expectedVersion: 2 });
      assert.equal(again.status, 409);
      assert.equal(again.json.code, 'ONBOARDING_STATE_INVALID');
      const rejectActive = await decide('SUPER_ADMIN', c.id, 'reject', { reason: REASON, expectedVersion: 2 });
      assert.equal(rejectActive.status, 409);
      assert.equal((await audit('onboarding.approve', c.id)).length, 1);
    });

    test('the approved customer sees the new status with the token they already had, without the approver; the queue moves them', async () => {
      const me = await call('GET', '/customers/me', { token: c.token });
      assert.equal(me.status, 200, JSON.stringify(me.json));
      assert.equal(me.json.data.status, 'ACTIVE');
      assert.deepEqual(me.json.data.approvedCustomerTypes, ['TRADER']);
      assert.equal(me.json.data.approvedBy, undefined);
      assert.equal(JSON.stringify(me.json).includes('Test GENERAL_MANAGER'), false);
      assert.equal(me.json.data.rejectionReason, undefined);
      const pending = await queue('SUPER_ADMIN');
      assert.equal(
        pending.json.items.some((i) => i.id === c.id),
        false,
      );
      const approved = await queue('SUPER_ADMIN', '?status=ACTIVE');
      assert.ok(approved.json.items.some((i) => i.id === c.id));
    });

    test('Super Admin can approve too; two decisions at once on one registration: exactly one wins', async () => {
      const a = await newCustomer();
      const r = await decide('SUPER_ADMIN', a.id, 'approve', { approvedCustomerTypes: ['TRADER'], expectedVersion: 1 });
      assert.equal(r.status, 200);
      assert.equal(r.json.data.approvalHistory[0].actor.role, 'SUPER_ADMIN');

      const b = await newCustomer();
      const results = await Promise.all([
        decide('GENERAL_MANAGER', b.id, 'approve', { approvedCustomerTypes: ['TRADER'], expectedVersion: 1 }),
        decide('SUPER_ADMIN', b.id, 'reject', { reason: 'Documents are not readable', expectedVersion: 1 }),
      ]);
      assert.deepEqual(results.map((x) => x.status).filter((s) => s === 200).length, 1, JSON.stringify(results.map((x) => x.status)));
      assert.ok(
        results.every((x) => [200, 409, 412].includes(x.status)),
        JSON.stringify(results.map((x) => x.status)),
      );
      const profile = await profiles().findOne({ userId: new ObjectId(b.id) });
      assert.equal(profile.version, 2, 'one decision applied');
      assert.equal(profile.approval.history.length, 1);
      const events = (await audit('onboarding.approve', b.id)).length + (await audit('onboarding.reject', b.id)).length;
      assert.equal(events, 1, 'one audit event');
      const mails = (await outbox(b.email, 'account_approved')).length + (await outbox(b.email, 'account_rejected')).length;
      assert.equal(mails, 1, 'one email');
    });
  });

  // ---- reject, the customer's view, and the override -------------------------------------------------------------------------------
  describe('reject and override', () => {
    let c;
    before(async () => {
      c = await newCustomer({ customerTypesRequested: ['RESTAURANT', 'SHOP_OWNER'] });
    });

    test('a reason is required: too short, only spaces, missing, or an extra field', async () => {
      for (const bad of [
        { expectedVersion: 1 },
        { reason: 'abcd', expectedVersion: 1 },
        { reason: 'x'.repeat(1001), expectedVersion: 1 },
        { reason: REASON, expectedVersion: 1, approvedCustomerTypes: ['RESTAURANT'] },
      ]) {
        assert.equal((await decide('GENERAL_MANAGER', c.id, 'reject', bad)).status, 422, JSON.stringify(bad).slice(0, 60));
      }
      const spaces = await decide('GENERAL_MANAGER', c.id, 'reject', { reason: '       ', expectedVersion: 1 });
      assert.equal(spaces.status, 422);
      assert.equal(spaces.json.code, 'REASON_REQUIRED', 'five spaces satisfy the length, not the rule');
      assert.equal((await decide('ASSISTANT_MANAGER', c.id, 'reject', { reason: REASON, expectedVersion: 1 })).status, 403);
      assert.equal((await decide('GENERAL_MANAGER', c.id, 'reject', { reason: REASON, expectedVersion: 1 }, { noKey: true })).status, 400);
      assert.equal((await users().findOne({ _id: new ObjectId(c.id) })).accountStatus, 'PENDING_APPROVAL');
    });

    test('General Manager rejects: the reason is kept and shown to the customer, never emailed; the queue and the audit event follow', async () => {
      const key = crypto.randomUUID();
      const r = await decide('GENERAL_MANAGER', c.id, 'reject', { reason: `  ${REASON}  `, expectedVersion: 1 }, { key });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.data.status, 'REJECTED');
      assert.equal(r.json.data.customer.rejectionReason, REASON, 'trimmed');
      assert.equal(r.json.data.customer.approvedCustomerTypes, undefined);
      assert.equal(r.json.data.version, 2);
      assert.equal(r.json.data.approvalHistory[0].decision, 'REJECTED');
      assert.equal(r.json.data.approvalHistory[0].reason, REASON);
      assert.equal((await users().findOne({ _id: new ObjectId(c.id) })).accountStatus, 'REJECTED');
      assert.equal((await profiles().findOne({ userId: new ObjectId(c.id) })).customerTypes.length, 0);
      const events = await audit('onboarding.reject', c.id);
      assert.equal(events.length, 1);
      assert.equal(events[0].reason, REASON);

      const mail = await transportMail(c.email);
      assert.ok(mail.subject.includes('not approved'), mail.subject);
      assert.equal(mail.text.includes(REASON), false, 'the reason is not in the email');
      const queued = await outbox(c.email, 'account_rejected');
      assert.equal(queued.length, 1);
      assert.equal(JSON.stringify(queued[0]).includes(REASON), false);
      const replay = await decide('GENERAL_MANAGER', c.id, 'reject', { reason: `  ${REASON}  `, expectedVersion: 1 }, { key });
      assert.deepEqual(replay.json.data, r.json.data);
      assert.equal((await outbox(c.email, 'account_rejected')).length, 1);

      const listed = await queue('GENERAL_MANAGER', '?status=REJECTED');
      assert.ok(listed.json.items.some((i) => i.id === c.id));
      assert.equal(
        (await queue('GENERAL_MANAGER')).json.items.some((i) => i.id === c.id),
        false,
      );
      assert.equal((await decide('SUPER_ADMIN', c.id, 'reject', { reason: REASON, expectedVersion: 2 })).status, 409);
      assert.equal(
        (await decide('SUPER_ADMIN', c.id, 'approve', { approvedCustomerTypes: ['RESTAURANT'], expectedVersion: 2 })).status,
        409,
      );
    });

    test('the rejected customer signs in, reads the reason, and cannot change the profile', async () => {
      const me = await call('GET', '/customers/me', { token: c.token });
      assert.equal(me.status, 200, JSON.stringify(me.json));
      assert.equal(me.json.data.status, 'REJECTED');
      assert.equal(me.json.data.rejectionReason, REASON);
      assert.equal(JSON.stringify(me.json).includes('Test GENERAL_MANAGER'), false);
      const patch = await call('PATCH', '/customers/me', { token: c.token, body: { additionalInformation: 'please look again' } });
      assert.equal(patch.status, 403);
      assert.equal((await call('GET', '/customers/me')).status, 401);
      assert.equal(
        (await call('GET', '/customers/me', { token: staff.SUPER_ADMIN.token })).status,
        403,
        'a manager has no customer profile',
      );
    });

    test('account details: the Super Admin corrects a rejected sign-up; SA and GM change mobile and business name (D-0269)', async () => {
      const x = await newCustomer();
      assert.equal((await decide('GENERAL_MANAGER', x.id, 'reject', { reason: REASON, expectedVersion: 1 })).status, 200);
      const send = (role, id, body) =>
        call('POST', `/admin/customers/${id}/account-details`, {
          token: staff[role].token,
          body: { reason: 'Customer showed their documents', ...body },
        });
      const version = async (id) => (await profiles().findOne({ userId: new ObjectId(id) })).version;
      const address = { ...PLACE_IDS, addressLine1: '14 Corrected Road', landmark: 'Near the pond' };
      let v = await version(x.id);
      assert.equal((await send('ASSISTANT_MANAGER', x.id, { expectedVersion: v, businessName: 'Right Traders' })).status, 403);
      assert.equal((await send('MARKETING', x.id, { expectedVersion: v, businessName: 'Right Traders' })).status, 403);
      assert.equal((await send('GENERAL_MANAGER', x.id, { expectedVersion: v, address })).json.code, 'SUPER_ADMIN_ONLY');
      assert.equal((await send('SUPER_ADMIN', x.id, { expectedVersion: v })).status, 422, 'nothing to change');
      assert.equal((await send('SUPER_ADMIN', x.id, { expectedVersion: v + 1, businessName: 'Right Traders' })).status, 412);
      const taken = x.body.mobile === '9000000001' ? '9000000002' : '9000000001';
      const newMobile = mobile();
      const done = await send('SUPER_ADMIN', x.id, { expectedVersion: v, businessName: 'Right Traders', mobile: newMobile, address });
      assert.equal(done.status, 200, JSON.stringify(done.json));
      assert.equal(done.json.data.businessName, 'Right Traders');
      assert.equal(done.json.data.addresses[0].addressLine1, '14 Corrected Road');
      assert.equal(done.json.data.addresses[0].businessName, 'Right Traders');
      assert.equal((await call('GET', '/customers/me', { token: x.token })).status, 401, 'signed out after a mobile change');
      const login = await call('POST', '/auth/login', { body: { identifier: newMobile, password: PASSWORD, deviceName: 'phone' } });
      assert.equal(login.status, 200, 'signs in with the new number');
      const [event] = await audit('customer.account_details.correct', x.id);
      assert.equal(JSON.stringify(event).includes(newMobile), false, 'the number is masked in the audit log');
      assert.equal(event.reason, 'Customer showed their documents');

      const other = await newCustomer();
      v = await version(x.id);
      assert.equal((await send('SUPER_ADMIN', x.id, { expectedVersion: v, mobile: other.body.mobile })).json.code, 'MOBILE_IN_USE');
      const elsewhere = { ...address, pinCodeId: new ObjectId().toString() };
      assert.equal((await send('SUPER_ADMIN', x.id, { expectedVersion: v, address: elsewhere })).status, 422, 'not a served place');
      // an approved customer keeps their own addresses; taken is not used by anyone
      assert.equal(
        (await decide('SUPER_ADMIN', other.id, 'approve', { approvedCustomerTypes: ['TRADER'], expectedVersion: 1 })).status,
        200,
      );
      const ov = await version(other.id);
      assert.equal((await send('SUPER_ADMIN', other.id, { expectedVersion: ov, address })).json.code, 'ADDRESS_ONLY_FOR_REJECTED');
      assert.equal((await send('GENERAL_MANAGER', other.id, { expectedVersion: ov, mobile: taken })).status, 200);
    });

    test('override: Super Admin only, with a recent sign-in, with a reason; it approves exactly what was asked', async () => {
      const body = { reason: 'Owner checked the documents in person', expectedVersion: 2 };
      assert.equal((await decide('GENERAL_MANAGER', c.id, 'override-approve', body)).status, 403, 'General Manager cannot override');
      assert.equal((await decide('ASSISTANT_MANAGER', c.id, 'override-approve', body)).status, 403);
      assert.equal((await decide('SUPER_ADMIN', c.id, 'override-approve', body, { noKey: true })).status, 400);
      assert.equal((await decide('SUPER_ADMIN', c.id, 'override-approve', { expectedVersion: 2 })).status, 422);

      // A sign-in older than the re-authentication window is refused with the step-up signal.
      await ctx.db
        .collection('authSessions')
        .updateMany({ userId: new ObjectId(staff.SUPER_ADMIN.id) }, { $set: { recentAuthAt: new Date(Date.now() - 3600 * 1000) } });
      const old = await decide('SUPER_ADMIN', c.id, 'override-approve', body);
      assert.equal(old.status, 403);
      assert.equal(old.json.code, 'STEP_UP_REQUIRED');
      assert.equal((await users().findOne({ _id: new ObjectId(c.id) })).accountStatus, 'REJECTED', 'nothing changed');
      await ctx.db
        .collection('authSessions')
        .updateMany({ userId: new ObjectId(staff.SUPER_ADMIN.id) }, { $set: { recentAuthAt: new Date() } });

      const key = crypto.randomUUID();
      const r = await decide('SUPER_ADMIN', c.id, 'override-approve', body, { key });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.data.status, 'ACTIVE');
      assert.equal(r.json.data.version, 3);
      assert.deepEqual(r.json.data.customer.approvedCustomerTypes, ['RESTAURANT', 'SHOP_OWNER'], 'exactly what was asked');
      assert.equal(r.json.data.customer.rejectionReason, undefined, 'the reason no longer applies');
      assert.deepEqual(
        r.json.data.approvalHistory.map((h) => h.decision),
        ['REJECTED', 'OVERRIDE_APPROVED'],
      );
      assert.equal(r.json.data.approvalHistory[1].reason, 'Owner checked the documents in person');
      assert.equal(r.json.data.approvalHistory[1].actor.role, 'SUPER_ADMIN');
      const events = await audit('onboarding.override_approve', c.id);
      assert.equal(events.length, 1);
      assert.equal(events[0].before.accountStatus, 'REJECTED');
      assert.equal(events[0].after.accountStatus, 'ACTIVE');
      assert.equal((await audit('onboarding.reject', c.id)).length, 1, 'the earlier rejection stays on record');
      assert.equal((await outbox(c.email, 'account_approved')).length, 1);
      assert.deepEqual((await decide('SUPER_ADMIN', c.id, 'override-approve', body, { key })).json.data, r.json.data);
      assert.equal((await outbox(c.email, 'account_approved')).length, 1, 'no second email on replay');
      // An active account cannot be overridden again.
      assert.equal(
        (await decide('SUPER_ADMIN', c.id, 'override-approve', { reason: 'second time round', expectedVersion: 3 })).status,
        409,
      );
    });
  });

  // ---- the customer's own profile -------------------------------------------------------------------------------------------------
  describe('GET and PATCH /customers/me', () => {
    let c;
    const photoOf = async (ownerId, extra = {}) =>
      (
        await ctx.db.collection('fileAssets').insertOne({
          ownerId: new ObjectId(ownerId),
          ownerType: 'CUSTOMER',
          purpose: 'PROFILE_IMAGE',
          displayName: 'me.jpg',
          declaredType: 'image/jpeg',
          declaredSize: 10,
          maxBytes: 100,
          status: 'AVAILABLE',
          tokenHash: rand(32),
          storageKey: rand(16),
          expiresAt: new Date(),
          createdAt: new Date(),
          updatedAt: new Date(),
          ...extra,
        })
      ).insertedId;
    before(async () => {
      c = await newCustomer({ alternateMobile: '9123456780' });
    });

    test('a customer waiting for approval sees their profile as not yet approved', async () => {
      const me = await call('GET', '/customers/me', { token: c.token });
      assert.equal(me.status, 200, JSON.stringify(me.json));
      assert.equal(me.json.data.status, 'PENDING_APPROVAL');
      assert.equal(me.json.data.approvedCustomerTypes, undefined);
      assert.equal(me.json.data.email, c.email);
      assert.equal(me.json.data.version, 1);
      assert.equal(me.json.data.addresses.length, 1);
      assert.equal(me.json.data.mobileMasked, `+91XXXXXX${c.body.mobile.slice(-4)}`);
      assert.equal(me.json.data.alternateMobile, '+919123456780', 'the customer can read back their own alternate number (D-0215)');
      assert.equal(JSON.stringify(me.json).includes(c.body.mobile + '"'), false, 'the full number is not sent back');
    });

    test('a customer who is not approved yet cannot change the profile', async () => {
      const r = await call('PATCH', '/customers/me', { token: c.token, body: { additionalInformation: 'too early' } });
      assert.equal(r.status, 403);
      assert.equal((await profiles().findOne({ userId: new ObjectId(c.id) })).version, 1);
    });

    test('after approval: the five allowed fields change, the version moves once, one audit event, nothing else is touched', async () => {
      const approve = await decide('GENERAL_MANAGER', c.id, 'approve', { approvedCustomerTypes: ['TRADER'], expectedVersion: 1 });
      assert.equal(approve.status, 200);
      const before = await profiles().findOne({ userId: new ObjectId(c.id) });
      const photo = String(await photoOf(c.id));
      const r = await call('PATCH', '/customers/me', {
        token: c.token,
        body: {
          fullName: '  Asha Verma  ',
          alternateMobile: '+919876500001',
          gstin: '27AAPFU0939F1ZV',
          profileImageAssetId: photo,
          additionalInformation: 'Delivery contact is my brother',
        },
      });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.data.fullName, 'Asha Verma');
      assert.equal(r.json.data.gstin, '27AAPFU0939F1ZV');
      assert.equal(r.json.data.additionalInformation, 'Delivery contact is my brother');
      assert.equal(r.json.data.version, before.version + 1);
      const after = await profiles().findOne({ userId: new ObjectId(c.id) });
      assert.equal(after.alternateMobile, '+919876500001');
      assert.equal(after.gstin, '27AAPFU0939F1ZV');
      assert.equal(after.profilePhotoAssetId, photo);
      assert.equal(r.json.data.profileImageAssetId, photo, 'the customer reads it back');
      assert.equal(after.additionalInfo, 'Delivery contact is my brother');
      assert.equal(after.businessName, before.businessName, 'the business name is not editable here');
      assert.deepEqual(after.customerTypes, ['TRADER']);
      assert.equal((await users().findOne({ _id: new ObjectId(c.id) })).fullName, 'Asha Verma', 'the account name follows');
      const events = await audit('customer.profile.update', c.id);
      assert.equal(events.length, 1);
      assert.equal(events[0].actorRole, 'CUSTOMER');
      assert.equal(events[0].after.gstin, '27AAPFU0939F1ZV');
      assert.equal(events[0].before.fullName, 'Test Buyer');
    });

    test('sending what is already stored changes nothing: no new version, no audit event', async () => {
      const v = (await profiles().findOne({ userId: new ObjectId(c.id) })).version;
      const r = await call('PATCH', '/customers/me', { token: c.token, body: { gstin: '27AAPFU0939F1ZV', fullName: 'Asha Verma' } });
      assert.equal(r.status, 200);
      assert.equal(r.json.data.version, v);
      assert.equal((await audit('customer.profile.update', c.id)).length, 1);
      const empty = await call('PATCH', '/customers/me', { token: c.token, body: {} });
      assert.equal(empty.status, 200);
      assert.equal(empty.json.data.version, v);
    });

    test('values the contract refuses are 422, and the largest values it accepts are stored without a database refusal', async () => {
      for (const bad of [
        { businessName: 'Another Name' },
        { email: 'x@example.test' },
        { mobile: '9000000000' },
        { fullName: 'a' },
        { fullName: 'N'.repeat(121) },
        { alternateMobile: '12345' },
        { alternateMobile: '+441234567890' },
        { gstin: 'short' },
        { gstin: '27aapfu0939f1zv' },
        { gstin: '27AAPFU0939F1ZV0' },
        { profileImageAssetId: 'a'.repeat(65) },
        { additionalInformation: 'i'.repeat(1001) },
        { fullName: { $ne: '' } },
      ]) {
        assert.equal((await call('PATCH', '/customers/me', { token: c.token, body: bad })).status, 422, JSON.stringify(bad).slice(0, 60));
      }
      const biggest = await call('PATCH', '/customers/me', {
        token: c.token,
        body: {
          fullName: 'N'.repeat(120),
          additionalInformation: 'i'.repeat(1000),
          gstin: '29ABCDE1234F1Z5',
        },
      });
      assert.equal(biggest.status, 200, JSON.stringify(biggest.json).slice(0, 300));
      const stored = await profiles().findOne({ userId: new ObjectId(c.id) });
      assert.equal(stored.fullName.length, 120);
      assert.equal(stored.additionalInfo.length, 1000);
    });

    test("a photograph must be the customer's own checked profile photograph; an empty value takes it off (D-0294)", async () => {
      const send = (profileImageAssetId) => call('PATCH', '/customers/me', { token: c.token, body: { profileImageAssetId } });
      const before = (await profiles().findOne({ userId: new ObjectId(c.id) })).profilePhotoAssetId;
      for (const bad of [
        'asset-1',
        'a'.repeat(64),
        String(new ObjectId()),
        String(await photoOf(new ObjectId())),
        String(await photoOf(c.id, { purpose: 'TICKET_ATTACHMENT' })),
        String(await photoOf(c.id, { status: 'PENDING_UPLOAD' })),
      ]) {
        const r = await send(bad);
        assert.equal(r.status, 422, `${bad}: ${JSON.stringify(r.json)}`);
      }
      assert.equal((await profiles().findOne({ userId: new ObjectId(c.id) })).profilePhotoAssetId, before, 'nothing changed');
      const off = await send('');
      assert.equal(off.status, 200, JSON.stringify(off.json));
      assert.equal(off.json.data.profileImageAssetId, undefined);
      assert.equal((await profiles().findOne({ userId: new ObjectId(c.id) })).profilePhotoAssetId, null);
    });

    test('a customer changes only their own profile: the token decides, not any id in the request', async () => {
      const other = await newCustomer();
      await decide('SUPER_ADMIN', other.id, 'approve', { approvedCustomerTypes: ['TRADER'], expectedVersion: 1 });
      const r = await call('PATCH', `/customers/me?userId=${c.id}`, { token: other.token, body: { additionalInformation: 'mine only' } });
      assert.equal(r.status, 200);
      assert.equal((await profiles().findOne({ userId: new ObjectId(other.id) })).additionalInfo, 'mine only');
      assert.notEqual((await profiles().findOne({ userId: new ObjectId(c.id) })).additionalInfo, 'mine only');
    });
  });

  // ---- registrations with the largest values the contract accepts ---------------------------------------------------------------------
  describe('registration then verification with the largest accepted values', () => {
    test('nothing the contract accepts at registration is refused by the customer collections at verification', async () => {
      const c = await newCustomer({
        fullName: 'N'.repeat(120),
        businessName: 'B'.repeat(150),
        customerTypesRequested: ['TRADER', 'RESTAURANT', 'SHOP_OWNER', 'CUSTOMER'],
        alternateMobile: '9123456780',
        gstin: '27AAPFU0939F1ZV',
        additionalInformation: 'i'.repeat(1000),
        address: {
          ...PLACE_IDS,
          addressLine1: 'L'.repeat(200),
          addressLine2: 'M'.repeat(200),
          landmark: 'K'.repeat(150),
          businessName: 'B'.repeat(150),
          contactPerson: 'P'.repeat(100),
          contactMobile: mobile(),
        },
        consent: {
          accepted: true,
          termsVersion: 't'.repeat(40),
          privacyNoticeVersion: 'p'.repeat(40),
          language: 'hi',
          marketingConsent: true,
        },
      });
      const r = await one('SUPER_ADMIN', c.id);
      assert.equal(r.status, 200, JSON.stringify(r.json).slice(0, 300));
      assert.equal(r.json.data.customer.requestedCustomerTypes.length, 4);
      assert.equal(r.json.data.customer.businessName.length, 150);
      const consent = await ctx.db.collection('consentRecords').findOne({ userId: new ObjectId(c.id) });
      assert.deepEqual(consent.scopes, ['ESSENTIAL', 'MARKETING']);
    });
  });

  describe('the customer own addresses (D-0109)', () => {
    let a;
    let b;
    const path = '/customers/me/addresses';
    const newAddress = (over = {}) => ({ ...PLACE_IDS, addressLine1: '45 Market Lane', ...over });
    const activate = async (c) => {
      const r = await decide('GENERAL_MANAGER', c.id, 'approve', { approvedCustomerTypes: ['TRADER'], expectedVersion: 1 });
      assert.equal(r.status, 200, JSON.stringify(r.json));
    };
    before(async () => {
      a = await newCustomer();
      b = await newCustomer();
      await activate(a);
      await activate(b);
    });

    test('a customer who is not approved cannot list or add addresses; a manager has none', async () => {
      const pending = await newCustomer();
      assert.equal((await call('GET', path, { token: pending.token })).status, 403);
      assert.equal((await call('POST', path, { token: pending.token, body: newAddress() })).status, 403);
      assert.equal((await call('GET', path)).status, 401);
      assert.equal((await call('GET', path, { token: staff.SUPER_ADMIN.token })).status, 403);
    });

    test('the list starts with the registered address as the default', async () => {
      const r = await call('GET', path, { token: a.token });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.items.length, 1);
      assert.equal(r.json.items[0].isDefault, true);
      assert.equal(r.json.items[0].addressLine1, '12 Test Road');
      assert.equal(r.json.nextCursor, null);
    });

    test('add: saved under the PIN code copies, not the default, audited; the same address twice is 409', async () => {
      const r = await call('POST', path, { token: a.token, body: newAddress({ landmark: 'Near the temple', contactPerson: 'Ravi' }) });
      assert.equal(r.status, 201, JSON.stringify(r.json));
      assert.equal(r.json.data.pinCode, '999999');
      assert.equal(r.json.data.villageCity, 'Test Town');
      assert.equal(r.json.data.isDefault, false);
      assert.equal(r.json.data.contactPerson, 'Ravi');
      assert.equal(r.headers.get('etag') !== null, true);
      assert.equal((await audit('customer.address.create', r.json.data.id)).length, 1);
      const again = await call('POST', path, { token: a.token, body: newAddress({ addressLine1: '45 market lane' }) });
      assert.equal(again.status, 409);
      assert.equal(again.json.code, 'ADDRESS_EXISTS');
    });

    test('add: a place outside the served area, a broken chain and an unknown field are refused', async () => {
      const outside = await call('POST', path, { token: a.token, body: newAddress({ pinCodeId: placeId(77) }) });
      assert.equal(outside.status, 422);
      assert.equal((await call('POST', path, { token: a.token, body: newAddress({ addressLine1: 'ab' }) })).status, 422);
      assert.equal((await call('POST', path, { token: a.token, body: { ...newAddress(), customerUserId: b.id } })).status, 422);
      assert.equal((await call('POST', path, { token: a.token, body: newAddress({ contactMobile: '12345' }) })).status, 422);
    });

    test('edit: text fields change, an empty optional field clears, nothing sent that differs is no write', async () => {
      const list = (await call('GET', path, { token: a.token })).json.items;
      const second = list.find((i) => i.addressLine1 === '45 Market Lane');
      const r = await call('PATCH', `${path}/${second.id}`, { token: a.token, body: { addressLine2: 'Floor 2', landmark: '' } });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.data.addressLine2, 'Floor 2');
      assert.equal(r.json.data.landmark, undefined);
      const same = await call('PATCH', `${path}/${second.id}`, { token: a.token, body: { addressLine2: 'Floor 2' } });
      assert.equal(same.status, 200);
      assert.equal((await audit('customer.address.update', second.id)).length, 1, 'the repeat wrote no audit event');
      assert.equal((await call('PATCH', `${path}/${second.id}`, { token: a.token, body: { addressLine1: '' } })).status, 422);
      assert.equal((await call('PATCH', `${path}/${second.id}`, { token: a.token, body: { pinCodeId: placeId(5) } })).status, 422);
    });

    test('default: making another the default moves it; turning the only default off is refused', async () => {
      const list = (await call('GET', path, { token: a.token })).json.items;
      const first = list.find((i) => i.isDefault);
      const second = list.find((i) => !i.isDefault);
      assert.equal((await call('PATCH', `${path}/${first.id}`, { token: a.token, body: { isDefault: false } })).status, 422);
      assert.equal((await call('PATCH', `${path}/${second.id}`, { token: a.token, body: { isDefault: true } })).status, 200);
      const after = (await call('GET', path, { token: a.token })).json.items;
      assert.equal(after.filter((i) => i.isDefault).length, 1);
      assert.equal(after[0].id, second.id, 'the default comes first');
    });

    test('another customer cannot read, edit or remove my address: the same 404 as a missing one', async () => {
      const mine = (await call('GET', path, { token: a.token })).json.items[0];
      for (const [method, body] of [
        ['PATCH', { landmark: 'stolen' }],
        ['DELETE', undefined],
      ]) {
        const theirs = await call(method, `${path}/${mine.id}`, { token: b.token, body });
        const missing = await call(method, `${path}/${placeId(98)}`, { token: b.token, body });
        assert.equal(theirs.status, 404, method);
        assert.equal(missing.status, 404, method);
      }
      assert.equal(
        (await call('GET', path, { token: b.token })).json.items.some((i) => i.id === mine.id),
        false,
      );
    });

    test('remove: deactivates, promotes another default, and the last address cannot be removed', async () => {
      const list = (await call('GET', path, { token: a.token })).json.items;
      const def = list.find((i) => i.isDefault);
      const other = list.find((i) => !i.isDefault);
      const gone = await call('DELETE', `${path}/${def.id}`, { token: a.token });
      assert.equal(gone.status, 204, JSON.stringify(gone.json));
      const after = (await call('GET', path, { token: a.token })).json.items;
      assert.deepEqual(
        after.map((i) => [i.id, i.isDefault]),
        [[other.id, true]],
      );
      const row = await ctx.db.collection('customerAddresses').findOne({ _id: new ObjectId(def.id) });
      assert.equal(row.isActive, false, 'the row is kept');
      assert.equal((await call('DELETE', `${path}/${def.id}`, { token: a.token })).status, 404, 'already removed');
      const last = await call('DELETE', `${path}/${other.id}`, { token: a.token });
      assert.equal(last.status, 409);
      assert.equal((await audit('customer.address.deactivate', def.id)).length, 1);
    });

    test('at most ten active addresses, and two adds at the same moment never break the one-default rule', async () => {
      const c = await newCustomer();
      await activate(c);
      const adds = await Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          call('POST', path, { token: c.token, body: newAddress({ addressLine1: `Shop number ${i + 1}` }) }),
        ),
      );
      const created = adds.filter((r) => r.status === 201).length;
      assert.equal(created, 9, 'one registered address plus nine more is the limit of ten');
      assert.equal(adds.filter((r) => r.status === 409).length, 3);
      const rows = await ctx.db
        .collection('customerAddresses')
        .find({ customerUserId: new ObjectId(c.id), isActive: true })
        .toArray();
      assert.equal(rows.length, 10);
      assert.equal(rows.filter((r) => r.isDefault).length, 1);
    });
  });

  describe('who am I, the staff view of customers, and management users (D-0110)', () => {
    const etag = (r) => r.headers.get('etag');
    let cust;
    let mk;
    let am2;
    before(async () => {
      cust = await newCustomer();
      assert.equal(
        (await decide('GENERAL_MANAGER', cust.id, 'approve', { approvedCustomerTypes: ['TRADER'], expectedVersion: 1 })).status,
        200,
      );
      mk = await signedInManager('MARKETING');
      am2 = await signedInManager('ASSISTANT_MANAGER');
    });

    test('GET /me: a customer sees their approved types, a manager their role; nothing secret', async () => {
      const c = await call('GET', '/me', { token: cust.token });
      assert.equal(c.status, 200, JSON.stringify(c.json));
      assert.deepEqual(c.json.data.customerTypes, ['TRADER']);
      assert.equal(c.json.data.status, 'ACTIVE');
      const m = await call('GET', '/me', { token: staff.GENERAL_MANAGER.token });
      assert.equal(m.json.data.managementRole, 'GENERAL_MANAGER');
      for (const r of [c, m])
        for (const leak of ['passwordHash', 'argon2', 'authVersion']) assert.equal(JSON.stringify(r.json).includes(leak), false, leak);
      assert.equal((await call('GET', '/me')).status, 401);
    });

    test('customers for staff: three roles read, Marketing sees only its own, edit needs If-Match and a version', async () => {
      for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER']) {
        const r = await call('GET', '/admin/customers', { token: staff[role].token });
        assert.equal(r.status, 200, `${role} ${JSON.stringify(r.json)}`);
        assert.ok(
          r.json.items.some((i) => i.id === cust.id),
          role,
        );
      }
      const mine = await call('GET', '/admin/customers', { token: staff.MARKETING.token });
      assert.equal(mine.status, 200);
      assert.equal(
        mine.json.items.some((i) => i.id === cust.id),
        false,
        'a customer Marketing did not onboard',
      );
      assert.equal((await call('GET', `/admin/customers/${cust.id}`, { token: staff.MARKETING.token })).status, 403);
      const one = await call('GET', `/admin/customers/${cust.id}`, { token: staff.GENERAL_MANAGER.token });
      assert.equal(one.status, 200);
      assert.equal(etag(one), `"${one.json.data.version}"`);
      const viewed = await audit('CUSTOMER_VIEWED', cust.id);
      assert.equal(viewed.length, 1, 'opening the record is recorded; a refusal and the list are not');
      assert.equal(viewed[0].actorRole, 'GENERAL_MANAGER');
      const url = `/admin/customers/${cust.id}`;
      const body = { additionalInformation: 'Called the office, confirmed the shop name' };
      assert.equal((await call('PATCH', url, { token: staff.GENERAL_MANAGER.token, body })).status, 428);
      assert.equal((await call('PATCH', url, { token: staff.GENERAL_MANAGER.token, body, headers: { 'If-Match': '"99"' } })).status, 412);
      for (const role of ['ASSISTANT_MANAGER', 'MARKETING'])
        assert.equal((await call('PATCH', url, { token: staff[role].token, body, headers: { 'If-Match': etag(one) } })).status, 403, role);
      assert.equal(
        (
          await call('PATCH', url, {
            token: staff.GENERAL_MANAGER.token,
            body: { email: 'x@example.test' },
            headers: { 'If-Match': etag(one) },
          })
        ).status,
        422,
      );
      const ok = await call('PATCH', url, { token: staff.GENERAL_MANAGER.token, body, headers: { 'If-Match': etag(one) } });
      assert.equal(ok.status, 200, JSON.stringify(ok.json));
      assert.equal(ok.json.data.version, one.json.data.version + 1);
      assert.equal((await audit('customer.profile.update.staff', cust.id)).length, 1);
      assert.equal(
        (await call('PATCH', url, { token: staff.GENERAL_MANAGER.token, body, headers: { 'If-Match': etag(one) } })).status,
        412,
        'the old version is stale now',
      );
      assert.equal((await call('GET', '/admin/customers/not-an-id', { token: staff.SUPER_ADMIN.token })).status, 404);
    });

    test('staff find a customer by name, business, e-mail or mobile digits, inside their own scope; the text is never a pattern', async () => {
      const gm = staff.GENERAL_MANAGER.token;
      const find = async (q, token = gm) => {
        const r = await call('GET', `/admin/customers?limit=100&q=${encodeURIComponent(q)}`, { token });
        assert.equal(r.status, 200, `${q} ${JSON.stringify(r.json)}`);
        return r.json.items.map((i) => i.id);
      };
      const user = await ctx.db.collection('users').findOne({ _id: new ObjectId(cust.id) });
      const profile = await ctx.db.collection('customerProfiles').findOne({ userId: user._id });
      for (const q of [profile.fullName.slice(0, 6).toUpperCase(), profile.businessName, user.email.toUpperCase(), user.mobile.slice(-6)])
        assert.ok((await find(q)).includes(cust.id), q);
      assert.deepEqual(await find('zz-nobody-zz'), []);
      assert.deepEqual(await find('.*'), [], 'a pattern is only text');
      assert.equal((await find(profile.fullName.slice(0, 6), staff.MARKETING.token)).includes(cust.id), false, 'outside Marketing scope');
      for (const bad of ['a', 'x'.repeat(61)])
        assert.equal((await call('GET', `/admin/customers?q=${bad}`, { token: gm })).status, 422, bad);
      assert.equal((await call('GET', '/admin/customers?q=ab&q=cd', { token: gm })).status, 422, 'two values are not a text');
    });

    test('masking for Assistant Managers: the Super Admin chooses, every staff answer is masked, hidden details cannot be searched', async () => {
      const sa = staff.SUPER_ADMIN.token;
      const am = staff.ASSISTANT_MANAGER.token;
      const gm = staff.GENERAL_MANAGER.token;
      const url = '/admin/settings/AM_MASKING';
      const user = await ctx.db.collection('users').findOne({ _id: new ObjectId(cust.id) });
      const read = async (token) => (await call('GET', `/admin/customers/${cust.id}`, { token })).json.data;
      const before = await read(am);
      assert.equal(before.email, user.email, 'nothing is masked until it is chosen');
      for (const role of ['GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING'])
        assert.notEqual((await call('PATCH', url, { token: staff[role].token, body: { value: { fields: [] } } })).status, 200, role);
      assert.equal((await call('PATCH', url, { token: sa, body: { value: { fields: ['NAME'] } } })).status, 422);
      const saved = await call('PATCH', url, { token: sa, body: { value: { fields: ['EMAIL', 'MOBILE'] } } });
      assert.equal(saved.status, 200, JSON.stringify(saved.json));
      assert.deepEqual(saved.json.data.value.fields, ['MOBILE', 'EMAIL']);
      assert.ok(saved.json.data.updatedBy.displayName);
      try {
        const masked = await read(am);
        assert.match(before.mobileMasked, new RegExp(`${user.mobile.slice(-4)}$`));
        assert.equal(masked.mobileMasked, '+91XXXXXXXXXX');
        assert.equal(masked.email, `${user.email[0]}***${user.email.slice(user.email.indexOf('@'))}`);
        assert.equal((await read(gm)).mobileMasked, before.mobileMasked, 'other roles see it as before');
        const list = await call('GET', '/admin/customers?limit=100', { token: am });
        assert.equal(JSON.stringify(list.json).includes(user.email), false);
        const colleagues = await call('GET', '/admin/users?limit=100', { token: am });
        assert.equal(colleagues.status, 200);
        assert.ok(colleagues.json.items.every((u) => u.email.includes('***')));
        const mine = await call('GET', '/me', { token: am });
        assert.equal(JSON.stringify(mine.json).includes('***'), false, 'their own account is not masked');
        const events = await call('GET', '/admin/audit-events?limit=100', { token: am });
        assert.equal(JSON.stringify(events.json).includes(user.email), false);
        for (const q of [user.mobile.slice(-6), user.email]) {
          const found = await call('GET', `/admin/customers?limit=100&q=${encodeURIComponent(q)}`, { token: am });
          assert.equal(found.status, 200);
          assert.deepEqual(found.json.items, [], `${q} must not confirm a hidden detail`);
          const forGm = await call('GET', `/admin/customers?limit=100&q=${encodeURIComponent(q)}`, { token: gm });
          assert.ok(forGm.json.items.some((i) => i.id === cust.id));
        }
      } finally {
        const off = await call('PATCH', url, { token: sa, body: { value: { fields: [] } }, headers: { 'If-Match': '"1"' } });
        assert.equal(off.status, 200, JSON.stringify(off.json));
      }
      assert.equal((await read(am)).email, user.email);
    });

    test('management users: three roles read, Marketing and customers are refused, a customer id is a 404', async () => {
      for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER']) {
        const r = await call('GET', '/admin/users?role=MARKETING', { token: staff[role].token });
        assert.equal(r.status, 200, `${role} ${JSON.stringify(r.json)}`);
        assert.ok(r.json.items.length >= 1 && r.json.items.every((i) => i.managementRole === 'MARKETING'));
      }
      assert.equal((await call('GET', '/admin/users', { token: staff.MARKETING.token })).status, 403);
      assert.equal((await call('GET', '/admin/users', { token: cust.token })).status, 403);
      assert.equal((await call('GET', '/admin/users?role=OWNER', { token: staff.SUPER_ADMIN.token })).status, 422);
      assert.equal((await call('GET', `/admin/users/${cust.id}`, { token: staff.SUPER_ADMIN.token })).status, 404);
      const one = await call('GET', `/admin/users/${mk.id}`, { token: staff.ASSISTANT_MANAGER.token });
      assert.equal(one.status, 200);
      assert.equal(one.json.data.version, 1);
      assert.equal(one.json.data.mobileMasked, undefined, 'the test account has no mobile');
    });

    test('edit a user: the General Manager works below its own role only; role, reporting line and mobile rules hold', async () => {
      const gm = staff.GENERAL_MANAGER.token;
      const url = `/admin/users/${mk.id}`;
      const v1 = await call('GET', url, { token: gm });
      const hdr = (r) => ({ 'If-Match': etag(r) });
      assert.equal((await call('PATCH', url, { token: gm, body: { fullName: 'Ravi Marketing' } })).status, 428);
      const named = await call('PATCH', url, { token: gm, body: { fullName: 'Ravi  Marketing' }, headers: hdr(v1) });
      assert.equal(named.status, 200, JSON.stringify(named.json));
      assert.equal(named.json.data.fullName, 'Ravi Marketing');
      assert.equal(named.json.data.version, 2);
      assert.equal((await call('PATCH', url, { token: gm, body: { fullName: 'Late' }, headers: hdr(v1) })).status, 412);
      assert.equal(
        (await call('PATCH', url, { token: staff.ASSISTANT_MANAGER.token, body: { fullName: 'No' }, headers: hdr(named) })).status,
        403,
      );
      for (const bad of [
        { email: 'a@example.test' },
        { permissions: {} },
        { assignedPinCodeIds: [] },
        { fieldMaskingPolicy: {} },
        { customerTypes: ['TRADER'] },
        { mobile: '12345' },
      ])
        assert.equal((await call('PATCH', url, { token: gm, body: bad, headers: hdr(named) })).status, 422, JSON.stringify(bad));
      // the General Manager cannot reach itself, a peer or the Super Admin
      for (const target of [staff.GENERAL_MANAGER.id, staff.SUPER_ADMIN.id]) {
        const t = await call('GET', `/admin/users/${target}`, { token: gm });
        assert.equal(
          (await call('PATCH', `/admin/users/${target}`, { token: gm, body: { fullName: 'Hijack' }, headers: hdr(t) })).status,
          403,
          target,
        );
      }
      // roles: up to General Manager is above its line; Super Admin is fixed for everyone
      const cur = await call('GET', url, { token: gm });
      assert.equal((await call('PATCH', url, { token: gm, body: { role: 'GENERAL_MANAGER' }, headers: hdr(cur) })).status, 403);
      assert.equal(
        (await call('PATCH', url, { token: staff.SUPER_ADMIN.token, body: { role: 'SUPER_ADMIN' }, headers: hdr(cur) })).status,
        403,
      );
      // reporting line: a Marketing user reports to a General or Assistant Manager, never to another Marketing user
      assert.equal((await call('PATCH', url, { token: gm, body: { reportsToUserId: am2.id }, headers: hdr(cur) })).status, 200);
      const cur2 = await call('GET', url, { token: gm });
      assert.equal(cur2.json.data.reportsToUserId, am2.id);
      const other = await signedInManager('MARKETING');
      assert.equal((await call('PATCH', url, { token: gm, body: { reportsToUserId: other.id }, headers: hdr(cur2) })).status, 422);
      assert.equal((await call('PATCH', url, { token: gm, body: { reportsToUserId: mk.id }, headers: hdr(cur2) })).status, 422);
      // an Assistant Manager must report to a General Manager: promoting Marketing to Assistant Manager drops the line that no longer fits... it was an Assistant Manager, so it is cleared
      const promoted = await call('PATCH', url, { token: gm, body: { role: 'ASSISTANT_MANAGER' }, headers: hdr(cur2) });
      assert.equal(promoted.status, 200, JSON.stringify(promoted.json));
      assert.equal(promoted.json.data.managementRole, 'ASSISTANT_MANAGER');
      assert.equal(promoted.json.data.reportsToUserId, undefined);
      assert.equal((await call('GET', '/me', { token: mk.token })).status, 401, 'the role change ended the old sessions');
      // mobile: stored once, masked, and never shared by two accounts
      const withMobile = await call('PATCH', url, { token: gm, body: { mobile: '9123456789' }, headers: hdr(promoted) });
      assert.equal(withMobile.status, 200, JSON.stringify(withMobile.json));
      assert.equal(withMobile.json.data.mobileMasked, '+91XXXXXX6789');
      const clash = await call('PATCH', `/admin/users/${other.id}`, {
        token: gm,
        body: { mobile: '9123456789' },
        headers: hdr(await call('GET', `/admin/users/${other.id}`, { token: gm })),
      });
      assert.equal(clash.status, 409);
      assert.equal((await audit('user.update', mk.id)).length >= 3, true);
    });

    test('deactivate and reactivate: sessions end at once, the Super Admin and oneself are protected, reactivation needs a fresh sign-in', async () => {
      const gm = staff.GENERAL_MANAGER.token;
      const victim = await signedInManager('MARKETING');
      const url = `/admin/users/${victim.id}`;
      const v = await call('GET', url, { token: gm });
      const body = { reason: 'Left the company', expectedVersion: v.json.data.version };
      const hdr = { 'If-Match': etag(v) };
      assert.equal((await call('POST', `${url}/deactivate`, { token: gm, body })).status, 428);
      assert.equal((await call('POST', `${url}/deactivate`, { token: staff.ASSISTANT_MANAGER.token, body, headers: hdr })).status, 403);
      assert.equal(
        (await call('POST', `${url}/deactivate`, { token: gm, body: { ...body, expectedVersion: 9 }, headers: hdr })).status,
        422,
      );
      const off = await call('POST', `${url}/deactivate`, { token: gm, body, headers: hdr });
      assert.equal(off.status, 200, JSON.stringify(off.json));
      assert.equal(off.json.data.status, 'DEACTIVATED');
      assert.equal((await call('GET', '/me', { token: victim.token })).status, 401, 'signed out at once');
      const login = await call('POST', '/auth/admin/login', {
        body: { email: victim.email, password: MANAGER_PASSWORD, deviceName: 'laptop' },
      });
      assert.notEqual(login.status, 200, 'a deactivated user cannot sign in');
      assert.equal(
        (
          await call('POST', `${url}/deactivate`, {
            token: gm,
            body: { ...body, expectedVersion: off.json.data.version },
            headers: { 'If-Match': etag(off) },
          })
        ).status,
        409,
      );
      assert.equal((await audit('user.deactivate', victim.id)).length, 1);
      const back = await call('POST', `${url}/reactivate`, {
        token: gm,
        body: { reason: 'Returned', expectedVersion: off.json.data.version },
        headers: { 'If-Match': etag(off) },
      });
      assert.equal(back.status, 200, JSON.stringify(back.json));
      assert.equal(back.json.data.status, 'ACTIVE');
      // protected accounts
      const sa = await call('GET', `/admin/users/${staff.SUPER_ADMIN.id}`, { token: staff.SUPER_ADMIN.token });
      const self = await call('POST', `/admin/users/${staff.SUPER_ADMIN.id}/deactivate`, {
        token: staff.SUPER_ADMIN.token,
        body: { reason: 'test', expectedVersion: 1 },
        headers: { 'If-Match': etag(sa) },
      });
      assert.equal(self.status, 409);
      assert.equal(
        (
          await call('POST', `/admin/users/${staff.SUPER_ADMIN.id}/deactivate`, {
            token: gm,
            body: { reason: 'test', expectedVersion: 1 },
            headers: { 'If-Match': etag(sa) },
          })
        ).status,
        403,
      );
      assert.equal((await call('GET', '/me', { token: staff.SUPER_ADMIN.token })).status, 200, 'the Super Admin is still signed in');
    });
  });

  describe('the account pricing class is set when a customer is approved (D-0114)', () => {
    const makeClass = async (code, status) => {
      const now = new Date();
      const { insertedId } = await ctx.db
        .collection('pricingClasses')
        .insertOne({ code, name: { en: code, hi: 'वर्ग' }, status, version: 1, createdAt: now, updatedAt: now });
      return String(insertedId);
    };

    test('a class is optional, must be active, and shows on the account for roles that read prices; the audit names it', async () => {
      const live = await makeClass('ACCTCLS-LIVE', 'ACTIVE');
      const dead = await makeClass('ACCTCLS-DEAD', 'INACTIVE');
      const c = await newCustomer();
      for (const bad of [dead, String(new ObjectId()), 'not-an-id']) {
        const r = await decide('GENERAL_MANAGER', c.id, 'approve', {
          approvedCustomerTypes: ['TRADER'],
          expectedVersion: 1,
          pricingClassId: bad,
        });
        assert.equal(r.status, 422, JSON.stringify([bad, r.json]));
      }
      const ok = await decide('GENERAL_MANAGER', c.id, 'approve', {
        approvedCustomerTypes: ['TRADER'],
        expectedVersion: 1,
        pricingClassId: live,
      });
      assert.equal(ok.status, 200, JSON.stringify(ok.json));
      assert.equal(ok.json.data.customer.pricingClassId, live);
      for (const role of ['SUPER_ADMIN', 'ASSISTANT_MANAGER']) {
        const got = await call('GET', `/admin/customers/${c.id}`, { token: staff[role].token });
        assert.equal(got.status, 200, role);
        assert.equal(got.json.data.pricingClassId, live, role);
      }
      const stored = await ctx.db.collection('customerProfiles').findOne({ userId: new ObjectId(c.id) });
      assert.equal(String(stored.pricingClassId), live);
      const events = await audit('onboarding.approve', c.id);
      assert.equal(events.length, 1);
      assert.equal(events[0].after.pricingClassId, live);
      assert.equal(
        (await call('GET', '/customers/me', { token: c.token })).json.data.pricingClassId,
        undefined,
        'the customer is not shown it',
      );
      const plain = await newCustomer();
      const none = await decide('GENERAL_MANAGER', plain.id, 'approve', { approvedCustomerTypes: ['TRADER'], expectedVersion: 1 });
      assert.equal(none.status, 200);
      assert.equal(none.json.data.customer.pricingClassId, undefined, 'no class unless one is chosen');
    });
  });

  describe('allowed types and pricing class after approval (D-0245)', () => {
    const put = (role, id, body, token) =>
      call('PUT', `/admin/customers/${id}/classification`, { token: token ?? staff[role].token, body });
    const profileOf = (id) => ctx.db.collection('customerProfiles').findOne({ userId: new ObjectId(id) });

    test('only the Super Admin changes them, against the version seen, for an approved customer; the change is audited once', async () => {
      const c = await newCustomer();
      const early = { approvedCustomerTypes: ['TRADER'], pricingClassId: null, reason: 'Too early', expectedVersion: 1 };
      assert.equal((await put('SUPER_ADMIN', c.id, early)).status, 409, 'not approved yet');
      assert.equal(
        (await decide('GENERAL_MANAGER', c.id, 'approve', { approvedCustomerTypes: ['TRADER'], expectedVersion: 1 })).status,
        200,
      );
      const v = (await profileOf(c.id)).version;
      const body = {
        approvedCustomerTypes: ['RESTAURANT', 'TRADER'],
        pricingClassId: null,
        reason: 'Opened a restaurant',
        expectedVersion: v,
      };
      for (const role of ['GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING'])
        assert.equal((await put(role, c.id, body)).status, 403, role);
      assert.equal((await put('SUPER_ADMIN', c.id, body, c.token)).status, 403, 'not the customer');
      for (const bad of [
        { ...body, approvedCustomerTypes: [] },
        { ...body, approvedCustomerTypes: ['TRADER', 'TRADER'] },
        { ...body, approvedCustomerTypes: ['FARMER'] },
        { ...body, reason: 'no' },
        { ...body, pricingClassId: String(new ObjectId()) },
      ])
        assert.equal((await put('SUPER_ADMIN', c.id, bad)).status, 422, JSON.stringify(bad));
      assert.equal((await put('SUPER_ADMIN', c.id, { ...body, expectedVersion: v + 3 })).status, 412);
      assert.equal((await put('SUPER_ADMIN', placeId(96), body)).status, 404);
      assert.deepEqual((await profileOf(c.id)).customerTypes, ['TRADER'], 'nothing changed so far');

      const ok = await put('SUPER_ADMIN', c.id, body);
      assert.equal(ok.status, 200, JSON.stringify(ok.json));
      assert.deepEqual(ok.json.data.approvedCustomerTypes, ['TRADER', 'RESTAURANT']);
      const me = await call('GET', '/customers/me', { token: c.token });
      assert.deepEqual(me.json.data.approvedCustomerTypes, ['TRADER', 'RESTAURANT'], 'the customer sees it at once');
      const again = await put('SUPER_ADMIN', c.id, { ...body, expectedVersion: v + 1 });
      assert.equal(again.status, 200, 'the same values change nothing');
      const events = await audit('customer.classification.update', c.id);
      assert.equal(events.length, 1);
      assert.deepEqual(events[0].before.approvedCustomerTypes, ['TRADER']);
      assert.equal(events[0].reason, 'Opened a restaurant');
    });
  });

  describe('customer account status: suspend, deactivate, reactivate (D-0207)', () => {
    const act = (role, id, verb, body, token) =>
      call('POST', `/admin/customers/${id}/${verb}`, { token: token ?? staff[role].token, body });
    const statusOf = async (id) => (await users().findOne({ _id: new ObjectId(id) })).accountStatus;
    const versionOf = async (id) => (await ctx.db.collection('customerProfiles').findOne({ userId: new ObjectId(id) })).version;
    let c;
    before(async () => {
      c = await newCustomer();
      const ok = await decide('GENERAL_MANAGER', c.id, 'approve', { approvedCustomerTypes: ['TRADER'], expectedVersion: 1 });
      assert.equal(ok.status, 200, JSON.stringify(ok.json));
    });

    test('who may change a status: not Assistant Manager, not Marketing, not the customer; a bad body or version is refused', async () => {
      const v = await versionOf(c.id);
      const body = { reason: 'Unpaid dues reported', expectedVersion: v };
      assert.equal((await act('ASSISTANT_MANAGER', c.id, 'suspend', body)).status, 403);
      assert.equal((await act('GENERAL_MANAGER', c.id, 'suspend', body, c.token)).status, 403);
      assert.equal((await call('POST', `/admin/customers/${c.id}/suspend`, { body })).status, 401);
      for (const bad of [{ expectedVersion: v }, { reason: 'ab', expectedVersion: v }, { reason: 'fine reason' }, { ...body, extra: 1 }])
        assert.equal((await act('GENERAL_MANAGER', c.id, 'suspend', bad)).status, 422, JSON.stringify(bad));
      assert.equal((await act('GENERAL_MANAGER', c.id, 'suspend', { ...body, expectedVersion: v + 5 })).status, 412);
      assert.equal((await act('GENERAL_MANAGER', placeId(97), 'suspend', body)).status, 404);
      assert.equal(await statusOf(c.id), 'ACTIVE', 'nothing changed');
    });

    test('suspend signs the customer out and keeps sign-in, then reactivate restores access; each writes an audit event and one e-mail', async () => {
      const before1 = await act('GENERAL_MANAGER', c.id, 'reactivate', { reason: 'Not suspended', expectedVersion: await versionOf(c.id) });
      assert.equal(before1.status, 409, 'an Active customer cannot be reactivated');
      const r = await act('GENERAL_MANAGER', c.id, 'suspend', { reason: 'Unpaid dues reported', expectedVersion: await versionOf(c.id) });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.data.status, 'SUSPENDED');
      assert.equal(await statusOf(c.id), 'SUSPENDED');
      assert.equal((await call('GET', '/customers/me', { token: c.token })).status, 401, 'the old token stopped working');
      const login = await call('POST', '/auth/login', { body: { identifier: c.email, password: PASSWORD, deviceName: 'phone' } });
      assert.equal(login.status, 200, 'a suspended customer can still sign in');
      assert.equal((await call('GET', '/catalogue/products', { token: login.json.data.accessToken })).status, 403, 'but cannot browse');
      assert.equal(
        (await act('GENERAL_MANAGER', c.id, 'suspend', { reason: 'Again', expectedVersion: await versionOf(c.id) })).status,
        409,
      );
      const back = await act('GENERAL_MANAGER', c.id, 'reactivate', { reason: 'Dues paid', expectedVersion: await versionOf(c.id) });
      assert.equal(back.status, 200, JSON.stringify(back.json));
      assert.equal(await statusOf(c.id), 'ACTIVE');
      const audits = await ctx.db
        .collection('auditEvents')
        .find({ targetId: c.id, action: { $regex: '^customer\\.' } })
        .toArray();
      assert.deepEqual(audits.map((a) => a.action).sort(), ['customer.reactivate', 'customer.suspend']);
      assert.ok(audits.every((a) => typeof a.reason === 'string' && a.reason.length >= 3));
      assert.equal((await outbox(c.email, 'account_suspended')).length, 1);
      assert.equal((await outbox(c.email, 'account_reactivated')).length, 1);
      const mail = (await outbox(c.email, 'account_suspended'))[0];
      assert.ok(!JSON.stringify(mail).includes('Unpaid dues'), 'the reason is never e-mailed');
    });

    test('deactivate removes all access, and a customer who was never approved cannot be made active', async () => {
      const r = await act('SUPER_ADMIN', c.id, 'deactivate', { reason: 'Closed the business', expectedVersion: await versionOf(c.id) });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(await statusOf(c.id), 'DEACTIVATED');
      const login = await call('POST', '/auth/login', { body: { identifier: c.email, password: PASSWORD, deviceName: 'phone' } });
      assert.notEqual(login.status, 200, 'a deactivated customer cannot sign in');
      assert.equal((await outbox(c.email, 'account_deactivated')).length, 1);
      const raw = await users().findOne({ _id: new ObjectId(c.id) });
      assert.equal(raw.deactivationReason, 'Closed the business');
      const fresh = await newCustomer();
      assert.equal(
        (await act('SUPER_ADMIN', fresh.id, 'deactivate', { reason: 'Test', expectedVersion: 1 })).status,
        409,
        'not Active yet',
      );
      const back = await act('SUPER_ADMIN', c.id, 'reactivate', { reason: 'Reopened', expectedVersion: await versionOf(c.id) });
      assert.equal(back.status, 200, JSON.stringify(back.json));
      assert.equal((await users().findOne({ _id: new ObjectId(c.id) })).deactivationReason, null);
    });
  });

  // Orders are inserted directly (valid to the collection's own rules): placing one needs a catalogue, prices and stock, which are
  // not what these tests are about.
  let orderSeq = 0;
  async function insertOrder(customer, status) {
    const address = await ctx.db.collection('customerAddresses').findOne({ customerUserId: new ObjectId(customer.id) });
    const at = new Date();
    orderSeq += 1;
    const { insertedId } = await ctx.db.collection('orders').insertOne({
      orderNumber: `KPF-ORD-${String(90000000 + orderSeq)}`,
      customerUserId: new ObjectId(customer.id),
      addressId: address._id,
      pinCodeId: address.pinCodeId,
      pinCode: '999999',
      selectedCustomerType: 'TRADER',
      lines: [
        {
          productId: new ObjectId(),
          variantId: null,
          quantity: '1',
          quantityMicro: Long.fromNumber(1_000_000),
          unitCode: 'KG',
          unitPricePaise: 10000,
          lineTotalPaise: 10000,
          gstRateBps: null,
          gstIncludedPaise: 0,
          priceRuleId: 'r1',
        },
      ],
      subtotalPaise: 10000,
      discountPaise: 0,
      gstIncludedPaise: 0,
      totalPaise: 10000,
      status,
      acceptedTermsVersion: 't1',
      quoteId: new ObjectId(),
      statusHistory: [],
      version: 1,
      createdAt: at,
      updatedAt: at,
    });
    return insertedId;
  }
  const orderRow = (id) => ctx.db.collection('orders').findOne({ _id: id });
  const approved = async () => {
    const x = await newCustomer();
    const ok = await decide('GENERAL_MANAGER', x.id, 'approve', { approvedCustomerTypes: ['TRADER'], expectedVersion: 1 });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    return x;
  };
  const statusCall = (role, id, verb, reason) =>
    ctx.db
      .collection('customerProfiles')
      .findOne({ userId: new ObjectId(id) })
      .then((p) =>
        call('POST', `/admin/customers/${id}/${verb}`, { token: staff[role].token, body: { reason, expectedVersion: p.version } }),
      );

  describe('open orders are held when a customer is suspended or deactivated (D-0208)', () => {
    test('suspend holds every moving order and leaves finished ones; reactivate does not release; staff resume goes back to where each was', async () => {
      const h = await approved();
      const confirmed = await insertOrder(h, 'CONFIRMED');
      const processing = await insertOrder(h, 'PROCESSING');
      const completed = await insertOrder(h, 'COMPLETED');
      const r = await statusCall('GENERAL_MANAGER', h.id, 'suspend', 'Unpaid dues reported');
      assert.equal(r.status, 200, JSON.stringify(r.json));
      for (const [id, from] of [
        [confirmed, 'CONFIRMED'],
        [processing, 'PROCESSING'],
      ]) {
        const o = await orderRow(id);
        assert.deepEqual([o.status, o.heldFrom, o.version], ['ON_HOLD', from, 2]);
        assert.match(o.statusReason, /suspended: Unpaid dues reported/);
        assert.equal(o.statusHistory.at(-1).status, 'ON_HOLD');
      }
      assert.deepEqual([(await orderRow(completed)).status, (await orderRow(completed)).version], ['COMPLETED', 1]);
      const audit = await ctx.db.collection('auditEvents').findOne({ targetId: h.id, action: 'customer.suspend' });
      assert.equal(audit.after.ordersHeld, 2);
      assert.equal((await statusCall('GENERAL_MANAGER', h.id, 'reactivate', 'Dues paid')).status, 200);
      assert.equal((await orderRow(confirmed)).status, 'ON_HOLD', 'reactivating does not release the orders');
      const resume = await call('POST', `/admin/orders/${confirmed}/processing`, {
        token: staff.GENERAL_MANAGER.token,
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: { expectedVersion: 2 },
      });
      assert.equal(resume.status, 200, JSON.stringify(resume.json));
      const back = await orderRow(confirmed);
      assert.deepEqual([back.status, back.heldFrom], ['CONFIRMED', null]);
    });

    test('deactivate holds the orders too', async () => {
      const h = await approved();
      const pending = await insertOrder(h, 'PENDING_APPROVAL');
      assert.equal((await statusCall('SUPER_ADMIN', h.id, 'deactivate', 'Closed the business')).status, 200);
      const o = await orderRow(pending);
      assert.deepEqual([o.status, o.heldFrom], ['ON_HOLD', 'PENDING_APPROVAL']);
      assert.match(o.statusReason, /deactivated: Closed the business/);
    });
  });

  describe('deactivating a PIN code (PRD 8.3, D-0208)', () => {
    const nodeId = (n) => new ObjectId(placeId(n));
    const patchPin = (status, version) =>
      call('PATCH', '/admin/geo/nodes/' + placeId(5), {
        token: staff.SUPER_ADMIN.token,
        headers: { 'If-Match': `"${version}"` },
        body: { level: 'PIN_CODE', code: '999999', name: { en: 'Test PIN', hi: 'परीक्षण पिन' }, parentId: placeId(4), status },
      });
    before(async () => {
      const at = new Date();
      const chain = [
        ['STATE', 'TSTATE', null],
        ['DISTRICT', 'TDIST', 1],
        ['TALUKA', 'TTALUK', 2],
        ['VILLAGE_CITY', 'TTOWN', 3],
        ['PIN_CODE', '999999', 4],
      ];
      await ctx.db.collection('geoNodes').insertMany(
        chain.map(([type, code, parent], i) => ({
          _id: nodeId(i + 1),
          type,
          code,
          parentId: parent ? nodeId(parent) : null,
          nameEn: `Test ${code}`,
          nameHi: `परीक्षण ${code}`,
          active: true,
          sortOrder: 0,
          version: 1,
          createdAt: at,
          updatedAt: at,
        })),
      );
    });

    test('the Super Admin may choose kept customers to deactivate too; anyone else listed is refused (D-0213)', async () => {
      const at = new Date();
      await ctx.db.collection('geoNodes').insertOne({
        _id: nodeId(6),
        type: 'PIN_CODE',
        code: '999998',
        parentId: nodeId(4),
        nameEn: 'Test 999998',
        nameHi: 'परीक्षण 999998',
        active: true,
        sortOrder: 0,
        version: 1,
        createdAt: at,
        updatedAt: at,
      });
      const here = { pinCodeId: nodeId(6), pinCode: '999998' };
      const lone = await approved(); // lives only here
      const kept = await approved(); // here and elsewhere, chosen
      const stays = await approved(); // here and elsewhere, not chosen
      const outsider = await approved(); // not here at all
      for (const c of [lone, kept, stays])
        await ctx.db.collection('customerAddresses').updateMany({ customerUserId: new ObjectId(c.id) }, { $set: here });
      for (const c of [kept, stays]) {
        const first = await ctx.db.collection('customerAddresses').findOne({ customerUserId: new ObjectId(c.id) });
        const { _id, ...rest } = first;
        void _id;
        await ctx.db.collection('customerAddresses').insertOne({
          ...rest,
          label: 'Elsewhere',
          isDefault: false,
          pinCodeId: new ObjectId(),
          talukaId: new ObjectId(),
          pinCode: '777777',
        });
      }
      const patch = (status, extra, version = 1, id = 6) =>
        call('PATCH', '/admin/geo/nodes/' + placeId(id), {
          token: staff.SUPER_ADMIN.token,
          headers: { 'If-Match': `"${version}"` },
          body: {
            level: 'PIN_CODE',
            code: '999998',
            name: { en: 'Test 999998', hi: 'परीक्षण 999998' },
            parentId: placeId(4),
            status,
            ...extra,
          },
        });
      const refuse = async (r, message) => {
        assert.equal(r.status, 422, JSON.stringify(r.json));
        assert.ok(JSON.stringify(r.json).includes(message), JSON.stringify(r.json));
      };
      await refuse(await patch('INACTIVE', { alsoDeactivateCustomerIds: [outsider.id] }), 'ALSO_DEACTIVATE_NOT_ALLOWED');
      await refuse(await patch('INACTIVE', { alsoDeactivateCustomerIds: [lone.id] }), 'ALSO_DEACTIVATE_NOT_ALLOWED');
      assert.equal(
        (await patch('INACTIVE', { alsoDeactivateCustomerIds: ['nope'] })).status,
        422,
        'a malformed id is refused by the contract',
      );
      await refuse(await patch('ACTIVE', { alsoDeactivateCustomerIds: [kept.id] }), 'ALSO_DEACTIVATE_NOT_APPLICABLE');
      const createWith = await call('POST', '/admin/geo/nodes', {
        token: staff.SUPER_ADMIN.token,
        body: {
          level: 'PIN_CODE',
          code: '999997',
          name: { en: 'X', hi: 'क' },
          parentId: placeId(4),
          status: 'ACTIVE',
          alsoDeactivateCustomerIds: [kept.id],
        },
      });
      assert.equal(createWith.status, 422);
      for (const c of [lone, kept, stays, outsider])
        assert.equal((await users().findOne({ _id: new ObjectId(c.id) })).accountStatus, 'ACTIVE', 'a refused change touches nobody');

      const preview = await call('GET', `/admin/geo/nodes/${placeId(6)}/deactivation-preview`, { token: staff.SUPER_ADMIN.token });
      assert.deepEqual(preview.json.data.keptCustomers.map((c) => c.id).sort(), [kept.id, stays.id].sort());
      const done = await patch('INACTIVE', { alsoDeactivateCustomerIds: [kept.id] });
      assert.equal(done.status, 200, JSON.stringify(done.json));
      const status = async (c) => (await users().findOne({ _id: new ObjectId(c.id) })).accountStatus;
      assert.equal(await status(lone), 'DEACTIVATED');
      assert.equal(await status(kept), 'DEACTIVATED', 'the chosen customer is deactivated');
      assert.equal(await status(stays), 'ACTIVE', 'a kept customer who was not chosen stays');
      assert.equal(await status(outsider), 'ACTIVE');
      const node = await ctx.db.collection('auditEvents').findOne({ action: 'nodes.update', targetId: placeId(6) });
      assert.equal(node.after.customersDeactivatedByChoice, 1);
      const why = await ctx.db.collection('auditEvents').findOne({ targetId: kept.id, action: 'customer.deactivate' });
      assert.match(why.reason, /chosen by the Super Admin/);
      assert.equal((await outbox(kept.email, 'account_deactivated')).length, 1);

      // D-0214: the way back. Review, switch the place on, reactivate the chosen customers.
      const reviewUrl = `/admin/geo/nodes/${placeId(6)}/reactivation-preview`;
      const review = await call('GET', reviewUrl, { token: staff.SUPER_ADMIN.token });
      assert.equal(review.status, 200, JSON.stringify(review.json));
      assert.equal(review.json.data.placeActive, false);
      assert.deepEqual(
        review.json.data.customers.map((c) => c.id).sort(),
        [lone.id, kept.id].sort(),
        'only the customers this place switched off',
      );
      assert.equal((await call('GET', reviewUrl, { token: staff.GENERAL_MANAGER.token })).status, 403);
      const back = (ids, reason = 'The place is open again', token = staff.SUPER_ADMIN.token) =>
        call('POST', `/admin/geo/nodes/${placeId(6)}/reactivate-customers`, { token, body: { customerIds: ids, reason } });
      const early = await back([lone.id]);
      assert.equal(early.status, 409, JSON.stringify(early.json));
      assert.equal(early.json.code, 'GEO_PLACE_NOT_ACTIVE');
      const on = await patch('ACTIVE', {}, 2);
      assert.equal(on.status, 200, JSON.stringify(on.json));
      assert.equal(await status(lone), 'DEACTIVATED', 'switching the place on does not reactivate anyone by itself');
      assert.equal((await back([lone.id], 'x')).status, 422, 'a reason is needed');
      assert.equal((await back([lone.id, outsider.id])).status, 422, 'a customer this place did not switch off is refused');
      assert.equal(await status(lone), 'DEACTIVATED', 'a refused request changes nobody');
      assert.equal((await back([lone.id], 'ok then', staff.GENERAL_MANAGER.token)).status, 403);
      const ok = await back([lone.id, kept.id]);
      assert.equal(ok.status, 200, JSON.stringify(ok.json));
      assert.equal(ok.json.data.reactivated, 2);
      assert.equal(await status(lone), 'ACTIVE');
      assert.equal(await status(kept), 'ACTIVE');
      assert.equal((await users().findOne({ _id: new ObjectId(lone.id) })).deactivatedByAreaId, null);
      assert.equal((await outbox(lone.email, 'account_reactivated')).length, 1);
      assert.ok(await ctx.db.collection('auditEvents').findOne({ action: 'nodes.reactivate_customers', targetId: placeId(6) }));
      assert.equal((await call('GET', reviewUrl, { token: staff.SUPER_ADMIN.token })).json.data.customers.length, 0);
      assert.equal((await back([lone.id])).status, 422, 'the same customer cannot be reactivated twice');

      // D-0218: switching the place on and bringing customers back is ONE save, all or none.
      const off = await patch('INACTIVE', {}, 3);
      assert.equal(off.status, 200, JSON.stringify(off.json));
      assert.equal(await status(lone), 'DEACTIVATED');
      const mailsBefore = (await outbox(lone.email, 'account_reactivated')).length;
      const placeOn = async () => (await ctx.db.collection('geoNodes').findOne({ _id: new ObjectId(placeId(6)) })).active;
      const one = (extra, token) =>
        call('PATCH', '/admin/geo/nodes/' + placeId(6), {
          token,
          headers: { 'If-Match': '"4"' },
          body: {
            level: 'PIN_CODE',
            code: '999998',
            name: { en: 'Test 999998', hi: 'परीक्षण 999998' },
            parentId: placeId(4),
            status: 'ACTIVE',
            ...extra,
          },
        });
      const SA = staff.SUPER_ADMIN.token;
      const reason = 'The place is open again';
      // a bad request leaves the place off AND everyone deactivated
      assert.equal((await one({ alsoReactivateCustomerIds: [lone.id] }, SA)).status, 422, 'a reason is needed');
      assert.equal((await one({ alsoReactivateCustomerIds: [lone.id, outsider.id], alsoReactivateReason: reason }, SA)).status, 422);
      assert.equal(await placeOn(), false, 'a customer who cannot come back keeps the place off too');
      assert.equal(await status(lone), 'DEACTIVATED');
      assert.equal(
        (await one({ alsoReactivateCustomerIds: [], alsoReactivateReason: reason }, SA)).status,
        422,
        'empty list refused by the contract',
      );
      // without a recent authenticator check, the critical window decides (403 with the step-up hint), but a plain switch-on does not need it
      await ctx.db
        .collection('authSessions')
        .updateMany({ userId: new ObjectId(staff.SUPER_ADMIN.id) }, { $set: { recentAuthAt: new Date(Date.now() - 3 * 3600 * 1000) } });
      const stale = await one({ alsoReactivateCustomerIds: [lone.id], alsoReactivateReason: reason }, SA);
      assert.equal(stale.status, 403, JSON.stringify(stale.json));
      assert.equal(stale.json.meta?.stepUpTier, 'critical');
      assert.equal(await placeOn(), false);
      await ctx.db
        .collection('authSessions')
        .updateMany({ userId: new ObjectId(staff.SUPER_ADMIN.id) }, { $set: { recentAuthAt: new Date() } });
      assert.equal(
        (await one({ alsoReactivateCustomerIds: [lone.id], alsoReactivateReason: reason }, staff.GENERAL_MANAGER.token)).status,
        403,
      );
      const both = await one({ alsoReactivateCustomerIds: [lone.id], alsoReactivateReason: reason }, SA);
      assert.equal(both.status, 200, JSON.stringify(both.json));
      assert.equal(await placeOn(), true, 'the place is on');
      assert.equal(await status(lone), 'ACTIVE', 'and the customer is back, from one request');
      assert.equal((await outbox(lone.email, 'account_reactivated')).length, mailsBefore + 1);
      const audit = await ctx.db
        .collection('auditEvents')
        .findOne({ action: 'nodes.update', targetId: placeId(6), 'after.customersReactivated': 1 });
      assert.ok(audit, 'the place audit event says how many came back');
      assert.equal(audit.reason, reason);
      assert.ok(await ctx.db.collection('auditEvents').findOne({ targetId: lone.id, action: 'customer.reactivate' }));
      // a place that is already on cannot take the field
      const already = await call('PATCH', '/admin/geo/nodes/' + placeId(6), {
        token: SA,
        headers: { 'If-Match': '"5"' },
        body: {
          level: 'PIN_CODE',
          code: '999998',
          name: { en: 'Test 999998', hi: 'परीक्षण 999998' },
          parentId: placeId(4),
          status: 'ACTIVE',
          alsoReactivateCustomerIds: [kept.id],
          alsoReactivateReason: reason,
        },
      });
      assert.equal(already.status, 422, JSON.stringify(already.json));
    });

    test('a pending order in the PIN code blocks the change; once it is finished the customers who live only there are deactivated', async () => {
      const only = await approved();
      const both = await approved();
      const waiting = await newCustomer(); // never approved
      const open = await insertOrder(only, 'CONFIRMED');
      // the second customer also has an active address in another PIN code
      const first = await ctx.db.collection('customerAddresses').findOne({ customerUserId: new ObjectId(both.id) });
      const { _id, ...rest } = first;
      void _id;
      await ctx.db.collection('customerAddresses').insertOne({
        ...rest,
        label: 'Second',
        isDefault: false,
        pinCodeId: new ObjectId(),
        talukaId: new ObjectId(),
        pinCode: '888888',
      });
      // D-0209: the preview shows the split before anything changes, and changes nothing
      const peek = () => call('GET', `/admin/geo/nodes/${placeId(5)}/deactivation-preview`, { token: staff.SUPER_ADMIN.token });
      const before = await peek();
      assert.equal(before.status, 200, JSON.stringify(before.json));
      assert.equal(before.json.data.level, 'PIN_CODE');
      assert.ok(before.json.data.toDeactivate >= 1 && before.json.data.keptWithOtherAddress >= 1);
      assert.equal(before.json.data.pendingOrders, true);
      assert.ok(before.json.data.keptCustomers.some((c) => c.id === both.id && c.otherAddresses === 1));
      assert.equal((await users().findOne({ _id: new ObjectId(only.id) })).accountStatus, 'ACTIVE', 'a preview changes nothing');
      assert.equal(
        (await call('GET', `/admin/geo/nodes/${placeId(5)}/deactivation-preview`, { token: staff.GENERAL_MANAGER.token })).status,
        403,
        'only the Super Admin sees customer names here',
      );
      assert.equal(
        (await call('GET', `/admin/geo/nodes/${placeId(1)}/deactivation-preview`, { token: staff.SUPER_ADMIN.token })).status,
        422,
        'a State cannot be previewed',
      );
      assert.equal(
        (await call('GET', `/admin/geo/nodes/${new ObjectId()}/deactivation-preview`, { token: staff.SUPER_ADMIN.token })).status,
        404,
      );
      const blocked = await patchPin('INACTIVE', 1);
      assert.equal(blocked.status, 409, JSON.stringify(blocked.json));
      assert.equal(blocked.json.code, 'GEO_AREA_HAS_PENDING_ORDERS');
      assert.equal((await users().findOne({ _id: new ObjectId(only.id) })).accountStatus, 'ACTIVE');
      // the orders held earlier in this suite (D-0208) count as pending too, so every order here is finished before the retry
      await ctx.db.collection('orders').updateMany({ _id: { $ne: null } }, { $set: { status: 'COMPLETED' } });
      void open;

      assert.equal((await peek()).json.data.pendingOrders, false);
      const done = await patchPin('INACTIVE', 1);
      assert.equal(done.status, 200, JSON.stringify(done.json));
      assert.equal((await users().findOne({ _id: new ObjectId(only.id) })).accountStatus, 'DEACTIVATED');
      assert.equal((await users().findOne({ _id: new ObjectId(both.id) })).accountStatus, 'ACTIVE', 'another address keeps the account');
      assert.equal(
        (await users().findOne({ _id: new ObjectId(waiting.id) })).accountStatus,
        'PENDING_APPROVAL',
        'a waiting account is not touched',
      );
      assert.equal((await outbox(only.email, 'account_deactivated')).length, 1);
      const node = await ctx.db.collection('auditEvents').findOne({ action: 'nodes.update', targetId: placeId(5) });
      assert.ok(node.after.customersDeactivated >= 1 && node.after.customersKeptWithOtherAddress >= 1);
      const cust = await ctx.db.collection('auditEvents').findOne({ targetId: only.id, action: 'customer.deactivate' });
      assert.match(cust.reason, /^Area deactivated/);
      assert.equal((await call('GET', '/customers/me', { token: only.token })).status, 401, 'signed out');
    });
  });

  describe('a customer changes their own password (D-0210)', () => {
    const change = (token, currentPassword, newPassword) =>
      call('POST', '/customers/me/password', { token, body: { currentPassword, newPassword } });

    test('the current password is checked, the new one must pass the rules; success ends the other devices only', async () => {
      const c = await newCustomer(); // waiting for approval: a pending customer may change the password too
      const other = await call('POST', '/auth/login', { body: { identifier: c.email, password: PASSWORD, deviceName: 'tablet' } });
      assert.equal(other.status, 200);
      const otherToken = other.json.data.accessToken;
      const NEW = 'A-brand-new-passphrase-2027';

      assert.equal((await call('POST', '/customers/me/password', { body: {} })).status, 401);
      const wrong = await change(c.token, 'not-the-password', NEW);
      assert.equal(wrong.status, 422, JSON.stringify(wrong.json));
      assert.equal(wrong.json.code, 'CURRENT_PASSWORD_WRONG');
      const weak = await change(c.token, PASSWORD, 'password1234');
      assert.equal(weak.status, 422, JSON.stringify(weak.json));
      assert.equal(weak.json.code, 'PASSWORD_REJECTED');
      assert.equal((await change(c.token, PASSWORD, 'a leaked buyer passphrase 66')).json.code, 'PASSWORD_REJECTED', 'breach list');
      const same = await change(c.token, PASSWORD, PASSWORD);
      assert.equal(same.status, 422);
      assert.equal(same.json.code, 'PASSWORD_REJECTED');
      assert.equal((await call('GET', '/customers/me', { token: otherToken })).status, 200, 'nothing changed yet');

      const done = await change(c.token, PASSWORD, NEW);
      assert.equal(done.status, 204, JSON.stringify(done.json));
      assert.equal((await call('GET', '/customers/me', { token: c.token })).status, 200, 'this device stays signed in');
      assert.equal((await call('GET', '/customers/me', { token: otherToken })).status, 401, 'the other device is signed out');
      const old = await call('POST', '/auth/login', { body: { identifier: c.email, password: PASSWORD, deviceName: 'phone' } });
      assert.equal(old.status, 401);
      const fresh = await call('POST', '/auth/login', { body: { identifier: c.email, password: NEW, deviceName: 'phone' } });
      assert.equal(fresh.status, 200);
      assert.equal((await outbox(c.email, 'password_changed')).length, 1);
      const audit = await ctx.db.collection('auditEvents').findOne({ targetId: c.id, action: 'customer.password_change' });
      assert.ok(audit);
      assert.equal(JSON.stringify(audit).includes(NEW), false, 'the audit event never holds a password');
    });
  });

  describe('approval after the area was switched off (SEC-064, D-0304)', () => {
    test('approval is refused while no address is served, rejection still works, and it succeeds once the area is back', async () => {
      const c = await newCustomer();
      // This suite's stand-in serves one PIN code only, so moving the address elsewhere is an area that is not served.
      const books = ctx.db.collection('customerAddresses');
      const mine = { customerUserId: new ObjectId(c.id) };
      assert.equal((await books.updateOne(mine, { $set: { pinCodeId: new ObjectId() } })).matchedCount, 1);
      try {
        const refused = await decide('GENERAL_MANAGER', c.id, 'approve', { approvedCustomerTypes: ['TRADER'], expectedVersion: 1 });
        assert.equal(refused.status, 409, JSON.stringify(refused.json));
        assert.equal(refused.json.code, 'AREA_NOT_SERVED');
        assert.equal((await users().findOne({ _id: new ObjectId(c.id) })).accountStatus, 'PENDING_APPROVAL');
      } finally {
        await books.updateOne(mine, { $set: { pinCodeId: new ObjectId(PLACE_IDS.pinCodeId) } });
      }
      const ok = await decide('GENERAL_MANAGER', c.id, 'approve', { approvedCustomerTypes: ['TRADER'], expectedVersion: 1 });
      assert.equal(ok.status, 200, JSON.stringify(ok.json));
    });
  });

  describe('a photograph id from someone else (SEC-063, D-0303)', () => {
    const picture = async (ownerId) =>
      (
        await ctx.db.collection('fileAssets').insertOne({
          ownerId: new ObjectId(ownerId),
          ownerType: 'CUSTOMER',
          purpose: 'PROFILE_IMAGE',
          displayName: 'me.jpg',
          declaredType: 'image/jpeg',
          declaredSize: 10,
          maxBytes: 100,
          status: 'AVAILABLE',
          tokenHash: rand(32),
          storageKey: rand(16),
          expiresAt: new Date(),
          createdAt: new Date(),
          updatedAt: new Date(),
        })
      ).insertedId;

    test('sign-up refuses a photograph id, and deleting an account never removes another customer’s picture', async () => {
      const victim = await newCustomer();
      const theirs = await picture(victim.id);
      const sent = await call('POST', '/auth/customer/register', { body: registration({ profileImageAssetId: String(theirs) }) });
      assert.equal(sent.status, 422, JSON.stringify(sent.json));
      assert.match(JSON.stringify(sent.json), /ASSET_NOT_USABLE/);

      // A record written before the rule, naming someone else's picture.
      const other = await newCustomer();
      await profiles().updateOne({ userId: new ObjectId(other.id) }, { $set: { profilePhotoAssetId: String(theirs) } });
      const own = await picture(other.id);
      await decide('GENERAL_MANAGER', other.id, 'approve', { approvedCustomerTypes: ['TRADER'], expectedVersion: 1 });
      await users().updateOne({ _id: new ObjectId(other.id) }, { $set: { accountStatus: 'DEACTIVATED' } });
      const gone = await call('POST', `/admin/customers/${other.id}/delete`, {
        token: staff.SUPER_ADMIN.token,
        body: { reason: 'asked to be deleted', confirmed: true },
      });
      assert.equal(gone.status, 200, JSON.stringify(gone.json));
      assert.equal((await ctx.db.collection('fileAssets').findOne({ _id: theirs })).status, 'AVAILABLE', 'not theirs to remove');
      assert.equal((await ctx.db.collection('fileAssets').findOne({ _id: own })).status, 'REJECTED', 'their own goes');
    });
  });

  describe('deleting a customer account (D-0266)', () => {
    const remove = (who, id, body = { reason: 'asked to be deleted', confirmed: true }) =>
      call('POST', `/admin/customers/${id}/delete`, { token: staff[who].token, body });
    const approve = async (c) =>
      assert.equal(
        (await decide('GENERAL_MANAGER', c.id, 'approve', { approvedCustomerTypes: ['TRADER'], expectedVersion: 1 })).status,
        200,
      );
    const deactivate = async (c) => {
      const got = await call('GET', `/admin/customers/${c.id}`, { token: staff.SUPER_ADMIN.token });
      const off = await call('POST', `/admin/customers/${c.id}/deactivate`, {
        token: staff.SUPER_ADMIN.token,
        headers: { 'If-Match': got.headers.get('etag') },
        body: { expectedVersion: got.json.data.version, reason: 'asked to close' },
      });
      assert.equal(off.status, 200, JSON.stringify(off.json));
    };

    test('only a closed account with nothing to keep is deleted; who they were is erased, consent and audit stay', async () => {
      const c = await newCustomer();
      await approve(c);
      const userId = new ObjectId(c.id);
      const early = await remove('SUPER_ADMIN', c.id);
      assert.equal(early.status, 409, JSON.stringify(early.json));
      assert.equal(early.json.code, 'STATUS_NOT_ALLOWED');
      const filed = await call('POST', '/customers/me/privacy-requests', {
        token: c.token,
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: { requestType: 'ERASURE', details: 'my words' },
      });
      assert.equal(filed.status, 201, JSON.stringify(filed.json));
      await deactivate(c);
      assert.equal((await remove('GENERAL_MANAGER', c.id)).status, 403, 'only Super Admin deletes');

      await ctx.db.collection('tickets').insertOne({ customerUserId: userId }, { bypassDocumentValidation: true });
      const kept = await remove('SUPER_ADMIN', c.id);
      assert.equal(kept.status, 409, JSON.stringify(kept.json));
      assert.equal(kept.json.code, 'CUSTOMER_HAS_RECORDS');
      await ctx.db.collection('tickets').deleteMany({ customerUserId: userId });
      await ctx.db.collection('privacyRequests').updateOne({ customerUserId: userId }, { $set: { legalHoldApplied: true } });
      assert.equal((await remove('SUPER_ADMIN', c.id)).json.code, 'LEGAL_HOLD');
      await ctx.db.collection('privacyRequests').updateMany({ customerUserId: userId }, { $set: { legalHoldApplied: false } });
      assert.equal(await profiles().countDocuments({ userId }), 1, 'a refusal changes nothing');

      const { insertedId: fileId } = await ctx.db.collection('fileAssets').insertOne({
        ownerId: userId,
        ownerType: 'CUSTOMER',
        purpose: 'PROFILE_IMAGE',
        displayName: 'my-face.jpg',
        declaredType: 'image/jpeg',
        declaredSize: 10,
        maxBytes: 100,
        status: 'AVAILABLE',
        tokenHash: rand(32),
        storageKey: rand(16),
        expiresAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const gone = await remove('SUPER_ADMIN', c.id);
      assert.equal(gone.status, 200, JSON.stringify(gone.json));
      const row = await users().findOne({ _id: userId });
      assert.equal(row.accountStatus, 'DELETED');
      for (const key of ['email', 'emailKey', 'mobile', 'mobileKey']) assert.equal(row[key], undefined, key);
      assert.equal(row.passwordHash, null);
      assert.equal(await profiles().countDocuments({ userId }), 0);
      const file = await ctx.db.collection('fileAssets').findOne({ _id: fileId });
      assert.deepEqual([file.status, file.rejectReason, file.displayName, file.storageKey], ['REJECTED', 'OWNER_DELETED', 'deleted', null]);
      assert.equal(await ctx.db.collection('customerAddresses').countDocuments({ customerUserId: userId }), 0);
      assert.equal(await ctx.db.collection('authSessions').countDocuments({ userId }), 0);
      assert.equal(await ctx.db.collection('emailOutbox').countDocuments({ to: c.email }), 0);
      assert.equal(await ctx.db.collection('consentRecords').countDocuments({ userId }), 1, 'evidence of consent stays');
      assert.equal((await ctx.db.collection('privacyRequests').findOne({ customerUserId: userId })).details, null);
      const [event] = await audit('customer.delete', c.id);
      assert.ok(!JSON.stringify(event).includes(c.email));
      assert.equal((await call('GET', `/admin/customers/${c.id}`, { token: staff.SUPER_ADMIN.token })).status, 404);
      assert.equal((await remove('SUPER_ADMIN', c.id)).status, 404);
      const login = await call('POST', '/auth/login', { body: { identifier: c.email, password: PASSWORD, deviceName: 'phone' } });
      assert.equal(login.status, 401);
      assert.ok((await newCustomer({ email: c.email, mobile: c.body.mobile })).id, 'the address and number are free again');
    });
  });

  describe('closing an account that has records (D-0355)', () => {
    const remove = (id, extra = {}) =>
      call('POST', `/admin/customers/${id}/delete`, {
        token: staff.SUPER_ADMIN.token,
        body: { reason: 'asked to be deleted', confirmed: true, ...extra },
      });

    test('P1-803 open items block it; then sign-in and contact details go and the records stay under the name', async () => {
      const c = await newCustomer();
      const approved = await decide('GENERAL_MANAGER', c.id, 'approve', { approvedCustomerTypes: ['TRADER'], expectedVersion: 1 });
      assert.equal(approved.status, 200);
      const userId = new ObjectId(c.id);
      await users().updateOne({ _id: userId }, { $set: { accountStatus: 'DEACTIVATED' } });
      const name = (await users().findOne({ _id: userId })).fullName;
      // stand-in records, only as much of each as the closure reads
      const put = (collection, doc) => ctx.db.collection(collection).insertOne(doc, { bypassDocumentValidation: true });
      const change = (collection, filter, set) =>
        ctx.db.collection(collection).updateMany(filter, { $set: set }, { bypassDocumentValidation: true });
      const made = ['orders', 'tickets', 'grievances', 'payments', 'cashCollectionRequests', 'ledgerEntries'];
      try {
        await put('tickets', { customerUserId: userId, status: 'RESOLVED' });
        await put('orders', { customerUserId: userId, status: 'PROCESSING' });
        assert.equal((await remove(c.id)).json.code, 'CUSTOMER_HAS_RECORDS');
        assert.equal((await remove(c.id, { keepRecords: false })).json.code, 'CUSTOMER_HAS_RECORDS');
        const stillOpen = async () => {
          const r = await remove(c.id, { keepRecords: true });
          assert.equal(r.status, 409, JSON.stringify(r.json));
          assert.equal(r.json.code, 'CUSTOMER_HAS_OPEN_ITEMS');
          return JSON.stringify(r.json);
        };
        assert.match(await stillOpen(), /OPEN_ORDERS/);
        await change('orders', { customerUserId: userId }, { status: 'COLLECTED' });
        await put('grievances', { customerUserId: userId, status: 'ACKNOWLEDGED' });
        await put('payments', { customerUserId: userId, status: 'CAPTURED', refundRequired: true });
        await put('cashCollectionRequests', { customerId: userId, status: 'DISPUTED' });
        const accountId = new ObjectId();
        await put('ledgerEntries', { customerUserId: userId, accountId, side: 'DEBIT', amountPaise: 500, sourceId: 'x1' });
        const all = await stillOpen();
        for (const word of ['OPEN_COMPLAINTS', 'MONEY_PENDING', 'BALANCE_NOT_ZERO']) assert.match(all, new RegExp(word));
        await change('grievances', { customerUserId: userId }, { status: 'RESOLVED' });
        await change('payments', { customerUserId: userId }, { refundRequired: null });
        await ctx.db.collection('cashCollectionRequests').deleteMany({ customerId: userId });
        await put('ledgerEntries', { customerUserId: userId, accountId, side: 'CREDIT', amountPaise: 500, sourceId: 'x2' });
        await profiles().updateOne({ userId }, { $set: { alternateMobile: '+919812345678', additionalInfo: 'note' } });

        const done = await remove(c.id, { keepRecords: true });
        assert.equal(done.status, 200, JSON.stringify(done.json));
        assert.equal(done.json.data.recordsKept, true);
        const row = await users().findOne({ _id: userId });
        assert.deepEqual([row.accountStatus, row.fullName, row.passwordHash], ['DELETED', name, null]);
        for (const key of ['email', 'emailKey', 'mobile', 'mobileKey']) assert.equal(row[key], undefined, key);
        const profile = await profiles().findOne({ userId });
        assert.deepEqual([profile.alternateMobile, profile.additionalInfo, profile.profilePhotoAssetId], [null, null, null]);
        const addresses = await ctx.db.collection('customerAddresses').find({ customerUserId: userId }).toArray();
        assert.ok(addresses.length > 0, 'the billing address stays with the records');
        for (const a of addresses) assert.deepEqual([a.contactMobile, a.isActive], [null, false]);
        assert.equal(await ctx.db.collection('authSessions').countDocuments({ userId }), 0);
        assert.equal(await ctx.db.collection('orders').countDocuments({ customerUserId: userId }), 1);
        const [event] = await audit('customer.close', c.id);
        assert.deepEqual(event.after.recordsKept, ['ORDERS', 'TICKETS', 'GRIEVANCES', 'PAYMENTS', 'LEDGER']);
        assert.ok(!JSON.stringify(event).includes(c.email));
        // gone from every customer screen, and nothing can be done with it
        const T = staff.SUPER_ADMIN.token;
        assert.equal((await call('GET', `/admin/customers/${c.id}`, { token: T })).status, 404);
        const listed = await call('GET', '/admin/customers?limit=100', { token: T });
        assert.ok(!listed.json.items.some((x) => x.id === c.id));
        const classify = await call('PUT', `/admin/customers/${c.id}/classification`, {
          token: T,
          headers: { 'If-Match': `"${profile.version}"` },
          body: { approvedCustomerTypes: ['TRADER'], pricingClassId: null, reason: 'after closing', expectedVersion: profile.version },
        });
        assert.equal(classify.status, 404, JSON.stringify(classify.json));
        assert.equal((await remove(c.id, { keepRecords: true })).status, 404);
        const login = await call('POST', '/auth/login', { body: { identifier: c.email, password: PASSWORD, deviceName: 'phone' } });
        assert.equal(login.status, 401);
        assert.ok((await newCustomer({ email: c.email, mobile: c.body.mobile })).id, 'the address and number are free again');
      } finally {
        for (const name of made) await ctx.db.collection(name).deleteMany({ $or: [{ customerUserId: userId }, { customerId: userId }] });
      }
    });
  });

  test('every response this suite provoked matches the contract', () => {
    assert.ok(conformance.stats.checked > 100, `only ${conformance.stats.checked} responses were checked`);
    const lines = conformance.violations.map((v) => `${v.method} ${v.route} -> ${v.status} ${v.kind} ${JSON.stringify(v.detail)}`);
    assert.deepEqual(lines, []);
  });
});
