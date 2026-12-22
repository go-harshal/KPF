// End-to-end tests of the public account routes, sign-in, sessions, management MFA, the bank transaction number and the
// purge job, over real HTTP against the composed app and a real MongoDB replica set.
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
import { createConformanceMiddleware } from '../src/http/response-conformance.js';
import { createLogger } from '../src/logging/logger.js';
import { createBootstrapClaim } from '../src/services/bootstrap-service.js';
import { createMfaResetService } from '../src/services/mfa-reset-service.js';
import { hashPassword } from '../src/security/passwords.js';
import { createCaptureTransport } from '../src/email/outbox.js';
import { stubBreachCheck } from './helpers/breach-stub.js';
import { purgeUnverifiedRegistrations, sendQueuedEmails } from '../src/worker/jobs.js';

const URI = process.env.MONGODB_URI;
if (process.env.KPF_REQUIRE_DB === '1' && !URI) {
  test('MongoDB integration tests must not be skipped in CI', () => assert.fail('KPF_REQUIRE_DB=1 but MONGODB_URI is not set'));
}

const PASSWORD = 'correct horse battery staple 7';
// Long enough and not obvious, but the stand-in breach service knows it.
const LEAKED = 'a leaked but long passphrase 88';
const DAY = 86400 * 1000;

describe('accounts, sessions, MFA, bank number and purge on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
  let ctx;
  let dbName;
  let server;
  let base;
  let env;
  let ipCounter = 10;
  const transport = createCaptureTransport();
  // Every response this suite provokes is also compared with the contract (see the last test of this suite).
  const conformance = createConformanceMiddleware();
  // Place ids are real-looking ObjectId strings, because the customer address row stores them as ObjectIds.
  const placeId = (n) => n.toString(16).padStart(24, '0');
  const PLACE_IDS = { stateId: placeId(1), districtId: placeId(2), talukaId: placeId(3), villageCityId: placeId(4), pinCodeId: placeId(5) };
  // Every log line the API writes during this suite is kept, and the second-to-last test reads them all back.
  const logLines = [];
  const log = createLogger({ write: (line) => logLines.push(line), service: 'kpf-test' });

  before(async () => {
    assert.notEqual(process.env.NODE_ENV, 'production', 'never run integration tests against production');
    dbName = `kpf_test_${crypto.randomBytes(6).toString('hex')}`;
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-accounts' });
    await ensureCollections(ctx.db);
    env = loadEnv({ NODE_ENV: 'test', TRUST_PROXY_HOPS: '1' });
    // Registration asks the geography service to resolve the address; here it knows exactly one served PIN code (a test value).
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
      breachCheck: stubBreachCheck([LEAKED]),
    });
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}/api/v1`;
  });
  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    if (!ctx) return;
    if (dbName.startsWith('kpf_test_')) await ctx.db.dropDatabase();
    await ctx.close();
  });

  // A fresh client address per call group, so the per-IP limits of one test never reach another.
  const newIp = () => `10.1.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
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
  const users = () => ctx.db.collection('users');
  const sentMail = async () => {
    await sendQueuedEmails({ db: ctx.db, transport, limit: 500 });
    return transport.sent;
  };
  const tokenFrom = (message) => /token=([A-Za-z0-9_-]+)/.exec(message.text)[1];
  async function lastMailTo(address) {
    const all = await sentMail();
    return [...all].reverse().find((m) => m.to === address);
  }

  describe('public account routes', () => {
    test('register -> verify email -> awaiting approval; the link works once', async () => {
      const body = registration();
      const r = await call('POST', '/auth/customer/register', { body });
      assert.equal(r.status, 202);
      assert.equal(r.json.data.message, 'Please check your email for the next step.');
      const u = await users().findOne({ emailKey: body.email });
      assert.equal(u.accountStatus, 'PENDING_EMAIL_VERIFICATION');
      assert.equal(u.mobile, `+91${body.mobile}`);
      assert.equal(u.passwordHash.startsWith('$argon2id$'), true);
      assert.equal(JSON.stringify(r.json).includes(PASSWORD), false);
      const mail = await lastMailTo(body.email);
      assert.ok(mail, 'a verification email was sent');
      assert.ok(mail.subject.includes('confirm your email'));
      const token = tokenFrom(mail);
      // The database holds only a hash of the token.
      assert.equal(await ctx.db.collection('emailVerificationTokens').countDocuments({ tokenHash: token }), 0);
      const v = await call('POST', '/auth/email/verify', { body: { token } });
      assert.equal(v.status, 200);
      const verified = await users().findOne({ _id: u._id });
      assert.equal(verified.accountStatus, 'PENDING_APPROVAL');
      assert.equal(verified.pendingRegistration, undefined, 'the registration answers move to the customer documents');
      // The three customer documents were created in the same step (D-0104).
      const profile = await ctx.db.collection('customerProfiles').findOne({ userId: u._id });
      assert.equal(profile.approval.status, 'PENDING');
      assert.equal(profile.source, 'SELF_REGISTRATION');
      assert.deepEqual(profile.requestedCustomerTypes, ['TRADER']);
      assert.deepEqual(profile.customerTypes, [], 'nothing is approved yet');
      assert.equal(profile.version, 1);
      assert.equal(profile.createdByMarketingUserId, null);
      const address = await ctx.db.collection('customerAddresses').findOne({ customerUserId: u._id });
      assert.equal(address.pinCode, '999999');
      assert.equal(address.villageCityName, 'Test Town');
      assert.equal(address.isDefault, true);
      assert.equal(address.contactMobile, `+91${body.mobile}`);
      const consent = await ctx.db.collection('consentRecords').findOne({ userId: u._id });
      assert.deepEqual(consent.scopes, ['ESSENTIAL']);
      assert.equal(consent.termsVersion, 't1');
      const event = await ctx.db.collection('auditEvents').findOne({ action: 'onboarding.submit', targetId: String(u._id) });
      assert.equal(event.after.accountStatus, 'PENDING_APPROVAL');
      assert.equal(event.actorRole, 'CUSTOMER');
      const again = await call('POST', '/auth/email/verify', { body: { token } });
      assert.equal(again.status, 400);
      assert.equal(again.json.code, 'LINK_INVALID_OR_EXPIRED');
      const junk = await call('POST', '/auth/email/verify', { body: { token: 'x'.repeat(43) } });
      assert.equal(junk.status, 400);
      assert.deepEqual(junk.json, { ...again.json, requestId: junk.json.requestId });
    });

    test('Hindi registrants get the Hindi email', async () => {
      const body = registration({ consent: { accepted: true, termsVersion: 't1', privacyNoticeVersion: 'p1', language: 'hi' } });
      await call('POST', '/auth/customer/register', { body });
      const mail = await lastMailTo(body.email);
      assert.ok(mail.subject.includes('ईमेल'), mail.subject);
    });

    test('a repeated email or mobile creates no second account and answers exactly like a new one', async () => {
      const first = registration();
      const a = await call('POST', '/auth/customer/register', { body: first });
      const sameEmail = await call('POST', '/auth/customer/register', { body: registration({ email: first.email }) });
      const sameMobileWithPrefix = await call('POST', '/auth/customer/register', {
        body: registration({ mobile: `+91${first.mobile}`, email: `other-${rand(4)}@example.test` }),
      });
      for (const r of [sameEmail, sameMobileWithPrefix]) {
        assert.equal(r.status, a.status);
        assert.deepEqual(
          { ...r.json, requestId: 'x', data: { ...r.json.data, requestId: 'x' } },
          { ...a.json, requestId: 'x', data: { ...a.json.data, requestId: 'x' } },
        );
      }
      assert.equal(await users().countDocuments({ mobileKey: first.mobile }), 1);
      assert.equal(await users().countDocuments({ emailKey: first.email }), 1);
      const notice = await lastMailTo(first.email);
      assert.ok(notice.subject.includes('already registered'));
      assert.equal(notice.text.includes('token='), false, 'the notice carries no link');
    });

    test('the alternate mobile is not compared with other accounts (owner 17:57 IST)', async () => {
      const first = registration();
      await call('POST', '/auth/customer/register', { body: first });
      const second = registration({ alternateMobile: first.mobile });
      const r = await call('POST', '/auth/customer/register', { body: second });
      assert.equal(r.status, 202);
      assert.equal(await users().countDocuments({ emailKey: second.email }), 1);
    });

    test('simultaneous registrations of the same email create exactly one account', async () => {
      const email = `race-${rand(5)}@example.test`;
      const results = await Promise.all([1, 2, 3].map(() => call('POST', '/auth/customer/register', { body: registration({ email }) })));
      assert.deepEqual(
        results.map((r) => r.status),
        [202, 202, 202],
      );
      assert.equal(await users().countDocuments({ emailKey: email }), 1);
    });

    test('a weak password and an unserved PIN are refused before anything is stored', async () => {
      const weak = registration({ password: 'password1234' });
      const w = await call('POST', '/auth/customer/register', { body: weak });
      assert.equal(w.status, 422);
      assert.equal(await users().countDocuments({ emailKey: weak.email }), 0);
      const unserved = registration({ address: { ...registration().address, pinCodeId: 'pin-unknown' } });
      const p = await call('POST', '/auth/customer/register', { body: unserved });
      assert.equal(p.status, 422);
      assert.equal(await users().countDocuments({ emailKey: unserved.email }), 0);
      const foreign = await call('POST', '/auth/customer/register', { body: registration({ mobile: '+441234567890' }) });
      assert.equal(foreign.status, 422);
    });

    test('a password from a public breach list is refused at registration and no account is made', async () => {
      const body = registration({ password: LEAKED });
      const r = await call('POST', '/auth/customer/register', { body });
      assert.equal(r.status, 422, JSON.stringify(r.json));
      assert.equal(r.json.code, 'PASSWORD_REJECTED');
      assert.equal(await users().countDocuments({ emailKey: body.email }), 0);
    });

    test('forgot password answers the same for known and unknown addresses; reset signs the person out everywhere', async () => {
      const body = registration();
      await call('POST', '/auth/customer/register', { body });
      await call('POST', '/auth/email/verify', { body: { token: tokenFrom(await lastMailTo(body.email)) } });
      const login = await call('POST', '/auth/login', { body: { identifier: body.email, password: PASSWORD, deviceName: 'phone' } });
      assert.equal(login.status, 200);
      const { accessToken, refreshToken } = login.json.data;
      assert.equal((await call('POST', '/auth/logout', { token: accessToken })).status, 204);

      const second = await call('POST', '/auth/login', { body: { identifier: body.email, password: PASSWORD, deviceName: 'tablet' } });
      const known = await call('POST', '/auth/password/forgot', { body: { email: body.email } });
      const unknown = await call('POST', '/auth/password/forgot', { body: { email: `nobody-${rand(4)}@example.test` } });
      assert.equal(known.status, 200);
      assert.equal(unknown.status, 200);
      assert.equal(known.json.data.message, unknown.json.data.message);
      const mail = await lastMailTo(body.email);
      assert.ok(mail.subject.includes('reset your password'));
      const resetToken = tokenFrom(mail);

      const weak = await call('POST', '/auth/password/reset', { body: { token: resetToken, newPassword: 'short' } });
      assert.equal(weak.status, 422);
      // A password from a public breach list is refused and the link stays usable (SEC-045).
      const leaked = await call('POST', '/auth/password/reset', { body: { token: resetToken, newPassword: LEAKED } });
      assert.equal(leaked.status, 422);
      assert.equal(leaked.json.code, 'PASSWORD_REJECTED');
      const newPassword = 'another long passphrase 42';
      const done = await call('POST', '/auth/password/reset', { body: { token: resetToken, newPassword } });
      assert.equal(done.status, 200);
      assert.equal((await call('POST', '/auth/password/reset', { body: { token: resetToken, newPassword } })).status, 400);

      // The device that was signed in before the reset is signed out; the old password stops working; the new one works.
      assert.equal((await call('POST', '/auth/refresh', { body: { refreshToken: second.json.data.refreshToken } })).status, 401);
      assert.equal((await call('POST', '/auth/login', { body: { identifier: body.email, password: PASSWORD } })).status, 401);
      assert.equal((await call('POST', '/auth/login', { body: { identifier: body.email, password: newPassword } })).status, 200);
      assert.ok(refreshToken);
    });

    test('resend only produces a new link for an account that is waiting for verification', async () => {
      const body = registration();
      await call('POST', '/auth/customer/register', { body });
      const firstToken = tokenFrom(await lastMailTo(body.email));
      const r1 = await call('POST', '/auth/email/resend', { body: { email: body.email } });
      const r2 = await call('POST', '/auth/email/resend', { body: { email: `nobody-${rand(4)}@example.test` } });
      assert.equal(r1.status, 200);
      assert.deepEqual(r1.json.data, { ...r2.json.data, requestId: r1.json.data.requestId });
      const secondToken = tokenFrom(await lastMailTo(body.email));
      assert.notEqual(secondToken, firstToken);
      assert.equal((await call('POST', '/auth/email/verify', { body: { token: firstToken } })).status, 400, 'the old link is dead');
      assert.equal((await call('POST', '/auth/email/verify', { body: { token: secondToken } })).status, 200);
    });

    test('the public routes are rate limited per address', async () => {
      const ip = newIp();
      let last;
      for (let i = 0; i < 6; i++) last = await call('POST', '/auth/customer/register', { ip, body: registration() });
      assert.equal(last.status, 429);
      assert.ok(Number(last.headers.get('retry-after')) > 0);
    });
  });

  describe('customer sign-in and sessions', () => {
    let account;
    before(async () => {
      account = registration();
      await call('POST', '/auth/customer/register', { body: account });
      await call('POST', '/auth/email/verify', { body: { token: tokenFrom(await lastMailTo(account.email)) } });
    });

    test('wrong password, unknown account and a locked account all look the same', async () => {
      const unknown = await call('POST', '/auth/login', { body: { identifier: `x-${rand(4)}@example.test`, password: PASSWORD } });
      const wrong = await call('POST', '/auth/login', { body: { identifier: account.email, password: 'not the right one 99' } });
      assert.equal(unknown.status, 401);
      assert.equal(wrong.status, 401);
      assert.deepEqual({ ...unknown.json, requestId: 'x' }, { ...wrong.json, requestId: 'x' });
    });

    test('five wrong passwords lock the account; the right password is refused with the same generic answer', async () => {
      const locked = registration();
      await call('POST', '/auth/customer/register', { body: locked });
      await call('POST', '/auth/email/verify', { body: { token: tokenFrom(await lastMailTo(locked.email)) } });
      for (let i = 0; i < 5; i++)
        await call('POST', '/auth/login', { body: { identifier: locked.email, password: 'wrong password number ' + i } });
      const row = await users().findOne({ emailKey: locked.email });
      assert.ok(row.lockedUntil > new Date());
      const right = await call('POST', '/auth/login', { body: { identifier: locked.email, password: PASSWORD } });
      assert.equal(right.status, 401);
    });

    test('a customer signs in with the registered mobile number as well as the email, written either way', async () => {
      const key = account.mobile; // the 10 digits as registered
      const byEmail = await call('POST', '/auth/login', { body: { identifier: account.email, password: PASSWORD } });
      assert.equal(byEmail.status, 200);
      for (const written of [key, `+91${key}`, ` ${key} `]) {
        const r = await call('POST', '/auth/login', { body: { identifier: written, password: PASSWORD, deviceName: 'phone' } });
        assert.equal(r.status, 200, `identifier written as "${written}"`);
        assert.equal(r.json.data.user.id, byEmail.json.data.user.id, 'the same account');
        assert.equal(r.json.data.user.email, account.email);
      }
    });

    test('mobile-number sign-in gives the same generic answer for every failure and shares the lockout with the email', async () => {
      const a = registration();
      await call('POST', '/auth/customer/register', { body: a });
      await call('POST', '/auth/email/verify', { body: { token: tokenFrom(await lastMailTo(a.email)) } });
      const unknownNumber = await call('POST', '/auth/login', { body: { identifier: mobile(), password: PASSWORD } });
      const wrongPassword = await call('POST', '/auth/login', { body: { identifier: a.mobile, password: 'not the right one 99' } });
      const notANumber = await call('POST', '/auth/login', { body: { identifier: '98765 43210', password: PASSWORD } });
      const sameShape = (r) => ({ ...r.json, requestId: 'x' });
      for (const r of [unknownNumber, wrongPassword, notANumber]) assert.equal(r.status, 401);
      assert.deepEqual(sameShape(unknownNumber), sameShape(wrongPassword));
      assert.deepEqual(sameShape(notANumber), sameShape(wrongPassword));
      assert.equal(wrongPassword.json.code, 'INVALID_CREDENTIALS');
      // Failures typed with the number and with the email count against the same account: 2 by mobile + 3 by email = locked.
      for (let i = 0; i < 2; i++) await call('POST', '/auth/login', { body: { identifier: a.mobile, password: 'wrong number ' + i } });
      for (let i = 0; i < 3; i++) await call('POST', '/auth/login', { body: { identifier: a.email, password: 'wrong email ' + i } });
      const row = await users().findOne({ emailKey: a.email });
      assert.ok(row.lockedUntil > new Date(), 'the account is locked');
      for (const identifier of [a.mobile, a.email]) {
        const right = await call('POST', '/auth/login', { body: { identifier, password: PASSWORD } });
        assert.equal(right.status, 401, 'locked: the right password is refused by either identifier');
      }
    });

    test('only the main mobile number signs in: the alternate number does not, and a number cannot be injected as a query', async () => {
      const a = registration({ alternateMobile: mobile() });
      await call('POST', '/auth/customer/register', { body: a });
      await call('POST', '/auth/email/verify', { body: { token: tokenFrom(await lastMailTo(a.email)) } });
      const alternate = await call('POST', '/auth/login', { body: { identifier: a.alternateMobile, password: PASSWORD } });
      assert.equal(alternate.status, 401);
      const injected = await call('POST', '/auth/login', { body: { identifier: { $ne: '' }, password: PASSWORD } });
      assert.equal(injected.status, 422, 'an object is refused by the contract schema before any lookup');
      const oldField = await call('POST', '/auth/login', { body: { email: a.email, password: PASSWORD } });
      assert.equal(oldField.status, 422, 'the old "email" field is not accepted any more');
    });

    test('refresh rotates the token; replaying an old refresh token ends the session', async () => {
      const login = await call('POST', '/auth/login', { body: { identifier: account.email, password: PASSWORD, deviceName: 'phone' } });
      assert.equal(login.status, 200);
      const first = login.json.data;
      const rotated = await call('POST', '/auth/refresh', { body: { refreshToken: first.refreshToken } });
      assert.equal(rotated.status, 200);
      assert.notEqual(rotated.json.data.refreshToken, first.refreshToken);
      const replay = await call('POST', '/auth/refresh', { body: { refreshToken: first.refreshToken } });
      assert.equal(replay.status, 401);
      const afterTheft = await call('POST', '/auth/refresh', { body: { refreshToken: rotated.json.data.refreshToken } });
      assert.equal(afterTheft.status, 401, 'the whole session was ended');
    });

    test('a customer waiting for approval cannot reach management routes', async () => {
      const login = await call('POST', '/auth/login', { body: { identifier: account.email, password: PASSWORD } });
      const r = await call('POST', '/admin/cash-collections/' + new ObjectId() + '/bank-transaction-number', {
        token: login.json.data.accessToken,
        headers: { 'Idempotency-Key': 'k'.repeat(20) },
        body: { bankTransactionNumber: 'UTR123456', expectedVersion: 1 },
      });
      assert.equal(r.status, 403);
    });
  });

  describe('my sessions (list and end), customers', () => {
    const register = async () => {
      const a = registration();
      await call('POST', '/auth/customer/register', { body: a });
      await call('POST', '/auth/email/verify', { body: { token: tokenFrom(await lastMailTo(a.email)) } });
      return a;
    };
    const signIn = async (a, deviceName) => {
      const r = await call('POST', '/auth/login', { body: { identifier: a.email, password: PASSWORD, deviceName } });
      assert.equal(r.status, 200);
      return r.json.data.accessToken;
    };

    test('the chosen language is saved to the account and comes back on another device; the version stays; only en and hi', async () => {
      const a = await register();
      const other = await register();
      const phone = await signIn(a, 'phone-1');
      const before = await users().findOne({ email: a.email });
      for (const body of [{ language: 'fr' }, {}, { language: 'hi', userId: 'x' }])
        assert.equal((await call('PUT', '/me/language', { token: phone, body })).status, 422, JSON.stringify(body));
      assert.equal((await call('PUT', '/me/language', { body: { language: 'hi' } })).status, 401);
      const saved = await call('PUT', '/me/language', { token: phone, body: { language: 'hi' } });
      assert.equal(saved.status, 200, JSON.stringify(saved.json));
      assert.deepEqual(saved.json.data, { language: 'hi' });
      const second = await call('POST', '/auth/login', { body: { identifier: a.email, password: PASSWORD, deviceName: 'phone-2' } });
      assert.equal(second.json.data.user.preferredLanguage, 'hi');
      assert.equal((await call('GET', '/me', { token: second.json.data.accessToken })).json.data.preferredLanguage, 'hi');
      const after = await users().findOne({ email: a.email });
      assert.equal(after.version, before.version);
      assert.equal((await users().findOne({ email: other.email })).language, before.language, 'nobody else changes');
    });

    test('a person lists only their own sessions, the calling one is marked, and no secret is shown', async () => {
      const mine = await register();
      const theirs = await register();
      const phone1 = await signIn(mine, 'phone-1');
      const phone2 = await signIn(mine, 'phone-2');
      const stranger = await signIn(theirs, 'stranger-phone');
      const list = await call('GET', '/me/sessions', { token: phone2 });
      assert.equal(list.status, 200);
      assert.deepEqual(Object.keys(list.json).sort(), ['items', 'nextCursor', 'requestId']);
      assert.equal(list.json.items.length, 2);
      assert.deepEqual(list.json.items.map((i) => i.deviceName).sort(), ['phone-1', 'phone-2']);
      const current = list.json.items.filter((i) => i.current);
      assert.equal(current.length, 1);
      assert.equal(current[0].deviceName, 'phone-2');
      const text = JSON.stringify(list.json);
      for (const secret of [phone1, phone2, stranger, 'stranger-phone', 'Hash', 'refresh'])
        assert.ok(!text.includes(secret), `the list must not contain ${secret.slice(0, 8)}`);
      for (const item of list.json.items)
        assert.deepEqual(Object.keys(item).sort(), ['createdAt', 'current', 'deviceName', 'expiresAt', 'id', 'lastSeenAt']);
    });

    test('paging walks every session once, newest first, and bad paging values are refused', async () => {
      const a = await register();
      const tokens = [];
      for (let i = 0; i < 3; i++) tokens.push(await signIn(a, `device-${i}`));
      const seen = [];
      let cursor;
      for (let guard = 0; guard < 5; guard++) {
        const r = await call('GET', `/me/sessions?limit=1${cursor ? `&cursor=${cursor}` : ''}`, { token: tokens[2] });
        assert.equal(r.status, 200);
        assert.equal(r.json.items.length, 1);
        seen.push(r.json.items[0].deviceName);
        cursor = r.json.nextCursor;
        if (!cursor) break;
      }
      assert.deepEqual(seen, ['device-2', 'device-1', 'device-0']);
      for (const bad of ['limit=0', 'limit=101', 'limit=abc', 'limit=1&limit=2'])
        assert.equal((await call('GET', `/me/sessions?${bad}`, { token: tokens[0] })).status, 422, bad);
      assert.equal((await call('GET', '/me/sessions?cursor=garbage', { token: tokens[0] })).status, 400);
      assert.equal((await call('GET', '/me/sessions')).status, 401);
    });

    test("ending a session stops that device at once; another person's session cannot be touched and looks missing", async () => {
      const mine = await register();
      const theirs = await register();
      const phone1 = await signIn(mine, 'phone-1');
      const phone2 = await signIn(mine, 'phone-2');
      const strangerToken = await signIn(theirs, 'stranger-phone');
      const own = await call('GET', '/me/sessions', { token: phone2 });
      const phone1Id = own.json.items.find((i) => i.deviceName === 'phone-1').id;
      const strangerId = (await call('GET', '/me/sessions', { token: strangerToken })).json.items[0].id;

      const touch = await call('DELETE', `/me/sessions/${strangerId}`, { token: phone2 });
      assert.equal(touch.status, 404);
      assert.equal((await call('GET', '/me/sessions', { token: strangerToken })).status, 200, 'their session is untouched');
      assert.equal((await call('DELETE', '/me/sessions/not-an-id', { token: phone2 })).status, 404);
      assert.equal((await call('DELETE', `/me/sessions/${new ObjectId()}`, { token: phone2 })).status, 404);
      assert.equal((await call('DELETE', `/me/sessions/${phone1Id}`)).status, 401);

      assert.equal((await call('DELETE', `/me/sessions/${phone1Id}`, { token: phone2 })).status, 204);
      assert.equal((await call('GET', '/me/sessions', { token: phone1 })).status, 401, 'the ended device is signed out');
      assert.equal((await call('DELETE', `/me/sessions/${phone1Id}`, { token: phone2 })).status, 204, 'ending it again is harmless');
      const after = await call('GET', '/me/sessions', { token: phone2 });
      assert.deepEqual(
        after.json.items.map((i) => i.deviceName),
        ['phone-2'],
      );

      const audit = await ctx.db
        .collection('auditEvents')
        .find({ action: 'auth.session.revoked_by_owner', targetId: String((await users().findOne({ emailKey: mine.email }))._id) })
        .toArray();
      assert.equal(audit.length, 1, 'one audit event for the one real change');
      assert.equal(JSON.stringify(audit[0]).includes(phone1), false);
      // a person may end the session they are using, which is the same as signing out
      const self = await call('GET', '/me/sessions', { token: phone2 });
      assert.equal((await call('DELETE', `/me/sessions/${self.json.items[0].id}`, { token: phone2 })).status, 204);
      assert.equal((await call('GET', '/me/sessions', { token: phone2 })).status, 401);
    });
  });

  describe('Super Admin bootstrap, MFA and the bank transaction number', () => {
    const adminEmail = `owner-${crypto.randomBytes(4).toString('hex')}@example.test`;
    const adminPassword = 'a much longer admin passphrase 2026';
    let token; // access token
    let secret;
    let usedCode;
    const cash = () => ctx.db.collection('cashCollectionRequests');
    const bank = (id, body, extra = {}) =>
      call('POST', `/admin/cash-collections/${id}/bank-transaction-number`, {
        token: extra.token ?? token,
        headers: { 'Idempotency-Key': extra.key ?? crypto.randomUUID() },
        body,
      });
    async function newEntry(over = {}) {
      const r = await cash().insertOne({
        status: 'APPROVED',
        amountPaise: 150000,
        approvalMode: 'WAIVED_SUPER_ADMIN_COUNTER',
        reconciliationStatus: 'AWAITING_BANK_NUMBER',
        version: 1,
        createdAt: new Date(),
        invoiceId: new ObjectId(),
        collectedBy: { id: new ObjectId(), displayName: 'Super Admin' },
        receiptReference: 'R-' + rand(3),
        ...over,
      });
      return String(r.insertedId);
    }

    test('the claim creates one Super Admin; a used or wrong token is refused; MFA is needed before privileged use', async () => {
      const claim = await createBootstrapClaim({ db: ctx.db, config: env, email: adminEmail, fullName: 'Owner Name' });
      const bad = await call('POST', '/auth/admin/bootstrap/claim', {
        body: { email: adminEmail, setupToken: 'z'.repeat(43), newPassword: adminPassword, deviceName: 'laptop' },
      });
      assert.equal(bad.status, 401);
      const weak = await call('POST', '/auth/admin/bootstrap/claim', {
        body: { email: adminEmail, setupToken: claim.token, newPassword: `${adminEmail.split('@')[0]}-1234`, deviceName: 'laptop' },
      });
      assert.equal(weak.status, 422, 'a weak password does not burn the one-time token');
      const leaked = await call('POST', '/auth/admin/bootstrap/claim', {
        body: { email: adminEmail, setupToken: claim.token, newPassword: LEAKED, deviceName: 'laptop' },
      });
      assert.equal(leaked.status, 422, 'nor does a breached one');
      const ok = await call('POST', '/auth/admin/bootstrap/claim', {
        body: { email: adminEmail, setupToken: claim.token, newPassword: adminPassword, deviceName: 'laptop' },
      });
      assert.equal(ok.status, 201, JSON.stringify(ok.json));
      assert.ok(ok.headers.get('x-csrf-token'));
      token = ok.json.data.accessToken;
      const again = await call('POST', '/auth/admin/bootstrap/claim', {
        body: { email: adminEmail, setupToken: claim.token, newPassword: adminPassword, deviceName: 'laptop' },
      });
      assert.equal(again.status, 401);
      assert.equal(await users().countDocuments({ managementRole: 'SUPER_ADMIN' }), 1);
      // Before MFA the session can do nothing privileged.
      const early = await bank(new ObjectId(), { bankTransactionNumber: 'UTR123456', expectedVersion: 1 });
      assert.equal(early.status, 403);
    });

    test('enrol and confirm TOTP: recovery codes are shown once; the session becomes fully privileged', async () => {
      const enrol = await call('POST', '/auth/admin/mfa/enrol', { token, body: { factor: 'TOTP' } });
      assert.equal(enrol.status, 200, JSON.stringify(enrol.json));
      secret = enrol.json.data.provisioning.secret;
      assert.match(enrol.json.data.provisioning.otpauthUri, /^otpauth:\/\/totp\//);
      const wrongCode = totp.totp(secret, Date.now()) === '000000' ? '111111' : '000000';
      const wrong = await call('POST', '/auth/admin/mfa/confirm', {
        token,
        body: { challengeId: enrol.json.data.challengeId, code: wrongCode },
      });
      assert.equal(wrong.status, 401);
      usedCode = totp.totp(secret, Date.now());
      const confirm = await call('POST', '/auth/admin/mfa/confirm', {
        token,
        body: { challengeId: enrol.json.data.challengeId, code: usedCode },
      });
      assert.equal(confirm.status, 200, JSON.stringify(confirm.json));
      assert.equal(confirm.json.data.recoveryCodes.length, 10);
      const stored = await ctx.db.collection('mfaRecoveryCodes').find({}).toArray();
      for (const code of confirm.json.data.recoveryCodes) assert.equal(JSON.stringify(stored).includes(code.replace('-', '')), false);
      const factor = await ctx.db.collection('mfaFactors').findOne({});
      assert.equal(factor.secretSealed.includes(secret), false, 'the seed is stored sealed');
      assert.equal((await call('POST', '/auth/admin/mfa/enrol', { token, body: { factor: 'TOTP' } })).status, 409);
      assert.equal((await call('POST', '/auth/admin/mfa/enrol', { token, body: { factor: 'WEBAUTHN' } })).status, 422);
    });

    test('a later sign-in needs the TOTP; a code already used is refused', async () => {
      const step1 = await call('POST', '/auth/admin/login', { body: { email: adminEmail, password: adminPassword, deviceName: 'laptop' } });
      assert.equal(step1.status, 200);
      assert.equal(step1.json.data.resultType, 'MFA_CHALLENGE');
      const challengeId = step1.json.data.challenge.challengeId;
      const replayed = await call('POST', '/auth/admin/mfa/challenge', { body: { challengeId, code: usedCode } });
      assert.equal(replayed.status, 401, 'a TOTP code cannot be used twice');
      const next = totp.totp(secret, Date.now() + 30_000);
      const ok = await call('POST', '/auth/admin/mfa/challenge', { body: { challengeId, code: next } });
      assert.equal(ok.status, 200, JSON.stringify(ok.json));
      assert.equal(ok.json.data.resultType, 'AUTHENTICATED');
      assert.ok(ok.headers.get('x-csrf-token'));
      const reuse = await call('POST', '/auth/admin/mfa/challenge', { body: { challengeId, code: next } });
      assert.equal(reuse.status, 401, 'a challenge works once');
    });

    test('records a bank number; the same request replays; a different request with the same key is refused', async () => {
      const id = await newEntry();
      const key = crypto.randomUUID();
      const body = { bankTransactionNumber: 'UTR-1234 5678', expectedVersion: 1 };
      const r = await bank(id, body, { key });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.data.bankTransactionNumber, 'UTR-1234 5678');
      assert.equal(r.json.data.reconciliationStatus, 'BANK_NUMBER_RECORDED');
      assert.equal(r.json.data.version, 2);
      const replay = await bank(id, body, { key });
      assert.equal(replay.status, 200);
      assert.deepEqual(replay.json.data, r.json.data);
      assert.equal((await cash().findOne({ _id: new ObjectId(id) })).version, 2, 'recorded once');
      const other = await bank(id, { ...body, bankTransactionNumber: 'DIFFERENT99' }, { key });
      assert.equal(other.status, 422);
      assert.equal(other.json.code, 'IDEMPOTENCY_KEY_REUSED');
      const audit = await ctx.db.collection('auditEvents').findOne({ action: 'CASH_BANK_NUMBER_RECORDED', targetId: id });
      assert.ok(audit);
      assert.equal(audit.before.bankTransactionNumber, null);
      assert.equal(audit.after.bankTransactionNumber, 'UTR-1234 5678');
    });

    test('no repeat number, including a number that was later replaced; replacing needs a reason', async () => {
      const a = await newEntry();
      const b = await newEntry();
      assert.equal((await bank(a, { bankTransactionNumber: 'NEFT2026AAA1', expectedVersion: 1 })).status, 200);
      const spelledDifferently = await bank(b, { bankTransactionNumber: 'neft 2026-aaa1', expectedVersion: 1 });
      assert.equal(spelledDifferently.status, 409);
      assert.equal(spelledDifferently.json.code, 'BANK_NUMBER_ALREADY_USED');
      assert.equal((await bank(a, { bankTransactionNumber: 'NEFT2026BBB2', expectedVersion: 2 })).status, 422, 'a reason is needed');
      const replaced = await bank(a, { bankTransactionNumber: 'NEFT2026BBB2', expectedVersion: 2, reason: 'typed the wrong number' });
      assert.equal(replaced.status, 200, JSON.stringify(replaced.json));
      const audit = await ctx.db.collection('auditEvents').findOne({ action: 'CASH_BANK_NUMBER_REPLACED', targetId: a });
      assert.equal(audit.before.bankTransactionNumber, 'NEFT2026AAA1');
      assert.equal(audit.after.bankTransactionNumber, 'NEFT2026BBB2');
      assert.equal(audit.reason, 'typed the wrong number');
      const reusedOld = await bank(b, { bankTransactionNumber: 'NEFT2026AAA1', expectedVersion: 1 });
      assert.equal(reusedOld.status, 409, 'a replaced number stays reserved');
      const sameAgain = await bank(a, { bankTransactionNumber: 'NEFT2026BBB2', expectedVersion: 3, reason: 'again' });
      assert.equal(sameAgain.status, 409);
    });

    test('only approved counter cash; stale versions; bad input; unknown ids', async () => {
      const approverRequired = await newEntry({ approvalMode: 'APPROVER_REQUIRED', reconciliationStatus: 'NOT_APPLICABLE' });
      assert.equal((await bank(approverRequired, { bankTransactionNumber: 'UTR000011112', expectedVersion: 1 })).status, 409);
      const pending = await newEntry({ status: 'PENDING_APPROVAL' });
      assert.equal((await bank(pending, { bankTransactionNumber: 'UTR000011113', expectedVersion: 1 })).status, 409);
      const stale = await newEntry();
      assert.equal((await bank(stale, { bankTransactionNumber: 'UTR000011114', expectedVersion: 7 })).status, 412);
      assert.equal(
        await ctx.db.collection('bankNumberReservations').countDocuments({ _id: 'UTR000011114' }),
        0,
        'a refused call reserves nothing',
      );
      assert.equal((await bank(stale, { bankTransactionNumber: 'A.-_', expectedVersion: 1 })).status, 422);
      assert.equal((await bank(stale, { bankTransactionNumber: '----', expectedVersion: 1 })).status, 422);
      assert.equal((await bank('not-an-id', { bankTransactionNumber: 'UTR000011115', expectedVersion: 1 })).status, 404);
      assert.equal((await bank(new ObjectId(), { bankTransactionNumber: 'UTR000011115', expectedVersion: 1 })).status, 404);
      const noKey = await call('POST', `/admin/cash-collections/${stale}/bank-transaction-number`, {
        token,
        body: { bankTransactionNumber: 'UTR000011116', expectedVersion: 1 },
      });
      assert.equal(noKey.status, 400);
      const anonymous = await call('POST', `/admin/cash-collections/${stale}/bank-transaction-number`, {
        headers: { 'Idempotency-Key': crypto.randomUUID() },
        body: { bankTransactionNumber: 'UTR000011117', expectedVersion: 1 },
      });
      assert.equal(anonymous.status, 401);
    });

    test('two people typing the same number at once: exactly one wins', async () => {
      const a = await newEntry();
      const b = await newEntry();
      const results = await Promise.all([
        bank(a, { bankTransactionNumber: 'RACE2026ZZ99', expectedVersion: 1 }),
        bank(b, { bankTransactionNumber: 'RACE2026ZZ99', expectedVersion: 1 }),
      ]);
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
      assert.equal(await ctx.db.collection('bankNumberReservations').countDocuments({ _id: 'RACE2026ZZ99' }), 1);
    });

    // ---- MFA reset (owner 2026-12-08 19:08 IST, OPEN-18): Super Admin is the custodian ----
    const GM_PASSWORD = 'general manager pass 4455';
    async function makeManager(role = 'GENERAL_MANAGER') {
      const email = `${role.toLowerCase()}-${rand(4)}@example.test`;
      const { insertedId } = await users().insertOne({
        principalType: 'MANAGEMENT',
        fullName: 'Test Manager',
        email,
        emailKey: email,
        emailVerifiedAt: new Date(),
        passwordHash: await hashPassword(GM_PASSWORD),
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
      return { id: String(insertedId), email };
    }
    // Sign in with the password only (no authenticator yet), set one up, and return a fully privileged token and the seed.
    async function enrolManager(m) {
      const login = await call('POST', '/auth/admin/login', { body: { email: m.email, password: GM_PASSWORD, deviceName: 'office pc' } });
      assert.equal(login.status, 200, JSON.stringify(login.json));
      assert.equal(login.json.data.resultType, 'AUTHENTICATED');
      assert.equal(login.json.data.session.activationOnly, true, 'no authenticator yet: a session that can only enrol');
      const t = login.json.data.session.accessToken;
      const enrol = await call('POST', '/auth/admin/mfa/enrol', { token: t, body: { factor: 'TOTP' } });
      assert.equal(enrol.status, 200, JSON.stringify(enrol.json));
      const seed = enrol.json.data.provisioning.secret;
      const confirm = await call('POST', '/auth/admin/mfa/confirm', {
        token: t,
        body: { challengeId: enrol.json.data.challengeId, code: totp.totp(seed, Date.now()) },
      });
      assert.equal(confirm.status, 200, JSON.stringify(confirm.json));
      return { token: t, seed, recoveryCodes: confirm.json.data.recoveryCodes };
    }
    const resetCall = (id, body, extra = {}) =>
      call('POST', `/admin/users/${id}/mfa/reset`, {
        token: extra.token ?? token,
        headers: extra.noKey ? {} : { 'Idempotency-Key': extra.key ?? crypto.randomUUID() },
        body,
      });

    test('Super Admin resets a manager: authenticator, recovery codes and sessions go, the password stays, one audit event, one notice, replay is safe', async () => {
      const gm = await makeManager();
      const first = await enrolManager(gm);
      assert.equal((await call('GET', '/me/sessions', { token: first.token })).status, 200);
      assert.equal(await ctx.db.collection('mfaRecoveryCodes').countDocuments({ userId: new ObjectId(gm.id) }), 10);

      const key = crypto.randomUUID();
      const r = await resetCall(gm.id, { reason: 'phone lost' }, { key });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.data.id, gm.id);
      assert.equal(r.json.data.managementRole, 'GENERAL_MANAGER');
      assert.ok(!JSON.stringify(r.json).includes('passwordHash'));
      const uid = new ObjectId(gm.id);
      assert.equal(await ctx.db.collection('mfaFactors').countDocuments({ userId: uid }), 0);
      assert.equal(await ctx.db.collection('mfaRecoveryCodes').countDocuments({ userId: uid }), 0);
      assert.equal((await call('GET', '/me/sessions', { token: first.token })).status, 401, 'every session of that user ended');
      assert.equal((await users().findOne({ _id: uid })).authVersion, 2);

      // replay: same answer, nothing done twice
      const replay = await resetCall(gm.id, { reason: 'phone lost' }, { key });
      assert.equal(replay.status, 200);
      assert.deepEqual(replay.json.data, r.json.data);
      const audits = await ctx.db.collection('auditEvents').find({ action: 'auth.admin.mfa.reset', targetId: gm.id }).toArray();
      assert.equal(audits.length, 1);
      assert.equal(audits[0].reason, 'phone lost');
      assert.equal(audits[0].before.unusedBackups, 10);
      assert.equal(audits[0].after.via, 'API');
      assert.equal(audits[0].actorRole, 'SUPER_ADMIN');
      const auditText = JSON.stringify(audits[0]);
      for (const c of first.recoveryCodes) assert.ok(!auditText.includes(c.replace('-', '')), 'no recovery code in the audit event');
      assert.ok(!auditText.includes(first.seed), 'no seed in the audit event');
      const notices = await ctx.db.collection('emailOutbox').find({ to: gm.email, template: 'mfa_reset_notice' }).toArray();
      assert.equal(notices.length, 1, 'one notice, not two, after a replay');
      const other = await resetCall(gm.id, { reason: 'a different reason' }, { key });
      assert.equal(other.status, 422);
      assert.equal(other.json.code, 'IDEMPOTENCY_KEY_REUSED');

      // the password still works and leads to a fresh enrolment, not to a session with access
      const second = await enrolManager(gm);
      assert.notEqual(second.seed, first.seed, 'a new authenticator seed');
      assert.equal((await call('GET', '/me/sessions', { token: second.token })).status, 200);
      // the person just reset cannot use the old codes
      const oldLogin = await call('POST', '/auth/admin/login', { body: { email: gm.email, password: GM_PASSWORD } });
      assert.equal(oldLogin.json.data.resultType, 'MFA_CHALLENGE');
      const oldRecovery = await call('POST', '/auth/admin/mfa/challenge', {
        body: { challengeId: oldLogin.json.data.challenge.challengeId, code: first.recoveryCodes[0] },
      });
      assert.equal(oldRecovery.status, 401, 'old recovery codes are dead');
    });

    const signInStep = async (m) => {
      const login = await call('POST', '/auth/admin/login', { body: { email: m.email, password: GM_PASSWORD, deviceName: 'office pc' } });
      assert.equal(login.json.data.resultType, 'MFA_CHALLENGE', JSON.stringify(login.json));
      return login.json.data.challenge.challengeId;
    };
    const answer = (challengeId, code) => call('POST', '/auth/admin/mfa/challenge', { body: { challengeId, code } });

    test('a recovery code signs in once and never again (GAP-10-01)', async () => {
      const m = await makeManager('ASSISTANT_MANAGER');
      const { recoveryCodes } = await enrolManager(m);
      const first = await answer(await signInStep(m), recoveryCodes[3]);
      assert.equal(first.status, 200, JSON.stringify(first.json));
      assert.equal(first.json.data.resultType, 'AUTHENTICATED');
      assert.equal((await answer(await signInStep(m), recoveryCodes[3])).status, 401, 'used');
      assert.equal((await answer(await signInStep(m), recoveryCodes[4])).status, 200, 'the others still work');
    });

    test('five wrong codes end a sign-in attempt, even for the right code afterwards (GAP-10-01)', async () => {
      const m = await makeManager('ASSISTANT_MANAGER');
      const { recoveryCodes } = await enrolManager(m);
      const challengeId = await signInStep(m);
      for (let i = 0; i < 5; i += 1) assert.equal((await answer(challengeId, 'AAAAA-AAAAA')).status, 401);
      assert.equal((await answer(challengeId, recoveryCodes[0])).status, 401);
    });

    test('refusals: yourself, nothing to reset, not a manager, not Super Admin, no key, bad body, no session', async () => {
      const sa = await users().findOne({ managementRole: 'SUPER_ADMIN' });
      const self = await resetCall(String(sa._id), { reason: 'testing' });
      assert.equal(self.status, 403);
      assert.equal(self.json.code, 'SELF_MFA_RESET_REFUSED');
      assert.equal(await ctx.db.collection('mfaFactors').countDocuments({ userId: sa._id, status: 'ACTIVE' }), 1, 'untouched');

      const fresh = await makeManager('ASSISTANT_MANAGER'); // never enrolled
      const none = await resetCall(fresh.id, { reason: 'nothing there' });
      assert.equal(none.status, 409);
      assert.equal(none.json.code, 'MFA_NOT_ENROLLED');

      const buyer = registration();
      await call('POST', '/auth/customer/register', { body: buyer });
      await call('POST', '/auth/email/verify', { body: { token: tokenFrom(await lastMailTo(buyer.email)) } });
      const buyerLogin = await call('POST', '/auth/login', { body: { identifier: buyer.email, password: PASSWORD } });
      assert.equal(buyerLogin.status, 200);
      const buyerRow = await users().findOne({ emailKey: buyer.email });
      assert.equal((await resetCall(String(buyerRow._id), { reason: 'not a manager' })).status, 404, 'a customer id is not a manager');
      assert.equal((await resetCall('not-an-id', { reason: 'bad id' })).status, 404);
      assert.equal((await resetCall(String(new ObjectId()), { reason: 'no such user' })).status, 404);

      const gm = await makeManager();
      const gmSession = await enrolManager(gm);
      const target = await makeManager('MARKETING');
      assert.equal(
        (await resetCall(target.id, { reason: 'a manager may not' }, { token: gmSession.token })).status,
        403,
        'General Manager is not the custodian',
      );
      assert.equal((await resetCall(target.id, { reason: 'a customer may not' }, { token: buyerLogin.json.data.accessToken })).status, 403);

      assert.equal((await resetCall(target.id, { reason: 'x' })).status, 422, 'reason must be at least 3 characters');
      assert.equal((await resetCall(target.id, {})).status, 422);
      assert.equal((await resetCall(target.id, { reason: 'extra field', role: 'SUPER_ADMIN' })).status, 422);
      assert.equal((await resetCall(target.id, { reason: 'no key here' }, { noKey: true })).status, 400);
      assert.equal((await resetCall(target.id, { reason: 'no session' }, { token: '' })).status, 401);
    });

    test('a stale re-authentication is refused for this action (critical window) and the person must re-authenticate', async () => {
      const sa = await users().findOne({ managementRole: 'SUPER_ADMIN' });
      const gm = await makeManager();
      await enrolManager(gm);
      await ctx.db
        .collection('authSessions')
        .updateMany({ userId: sa._id }, { $set: { recentAuthAt: new Date(Date.now() - 3 * 3600_000) } });
      try {
        const r = await resetCall(gm.id, { reason: 'stale session' });
        assert.equal(r.json.code, 'STEP_UP_REQUIRED', JSON.stringify(r.json));
        assert.equal(await ctx.db.collection('mfaFactors').countDocuments({ userId: new ObjectId(gm.id) }), 1, 'nothing was reset');
      } finally {
        await ctx.db.collection('authSessions').updateMany({ userId: sa._id }, { $set: { recentAuthAt: new Date() } });
      }
    });

    test("operator script path: dry run changes nothing; with confirmation it resets, audits the operator, and works for the Super Admin's own loss", async () => {
      const svc = createMfaResetService({ client: ctx.client, db: ctx.db });
      const gm = await makeManager();
      const enrolled = await enrolManager(gm);
      const dry = await svc.resetByOperator({ email: gm.email, reason: 'dry run check', operator: 'A. Operator' });
      assert.deepEqual({ ...dry, userId: undefined }, { userId: undefined, role: 'GENERAL_MANAGER', mfaEnrolled: true, changed: false });
      assert.equal((await call('GET', '/me/sessions', { token: enrolled.token })).status, 200, 'a dry run ends nothing');
      await assert.rejects(
        svc.resetByOperator({ email: 'nobody@example.test', reason: 'no such', operator: 'A. Operator' }),
        /no management user/,
      );
      await assert.rejects(svc.resetByOperator({ email: gm.email, reason: 'x', operator: 'A. Operator' }), /reason/);
      await assert.rejects(svc.resetByOperator({ email: gm.email, reason: 'fine reason', operator: '' }), /operator/);
      const customer = registration();
      await call('POST', '/auth/customer/register', { body: customer });
      await assert.rejects(
        svc.resetByOperator({ email: customer.email, reason: 'not a manager', operator: 'A. Operator' }),
        /no management user/,
      );

      const done = await svc.resetByOperator({
        email: gm.email,
        reason: 'lost phone, verified in person',
        operator: 'A. Operator',
        dryRun: false,
      });
      assert.equal(done.changed, true);
      assert.equal((await call('GET', '/me/sessions', { token: enrolled.token })).status, 401);
      const audit = await ctx.db.collection('auditEvents').findOne({ action: 'auth.admin.mfa.reset', targetId: gm.id });
      assert.equal(audit.actorRole, 'SYSTEM');
      assert.equal(audit.actorUserId, null);
      assert.match(audit.actorName, /A\. Operator/);
      assert.equal(audit.after.via, 'OPERATOR_SCRIPT');
      assert.equal(audit.reason, 'lost phone, verified in person');
      await assert.rejects(
        svc.resetByOperator({ email: gm.email, reason: 'again', operator: 'A. Operator', dryRun: false }),
        /nothing to reset|MFA_NOT_ENROLLED|set up two-step/i,
      );

      // the Super Admin lost their own authenticator: the only way is this script, and the password is still needed afterwards
      const sa = await users().findOne({ managementRole: 'SUPER_ADMIN' });
      await svc.resetByOperator({ email: sa.email, reason: 'Super Admin lost the phone', operator: 'A. Operator', dryRun: false });
      assert.equal((await call('GET', '/me/sessions', { token })).status, 401, 'the old Super Admin session is gone');
      const wrongPw = await call('POST', '/auth/admin/login', { body: { email: sa.email, password: 'not the password 12345' } });
      assert.equal(wrongPw.status, 401);
      const login = await call('POST', '/auth/admin/login', {
        body: { email: sa.email, password: adminPassword, deviceName: 'new phone' },
      });
      assert.equal(login.status, 200);
      assert.equal(login.json.data.session.activationOnly, true, 'password alone gives only an enrolment-only session');
      const early = await bank(
        new ObjectId(),
        { bankTransactionNumber: 'UTR999911112', expectedVersion: 1 },
        { token: login.json.data.session.accessToken },
      );
      assert.equal(early.status, 403, 'nothing privileged until a new authenticator is confirmed');
    });
  });

  describe('purge of unverified registrations and the email queue', () => {
    test('deletes only registrations older than 30 days that never verified, with their tokens, and audits a count only', async () => {
      const make = async () => {
        const body = registration();
        await call('POST', '/auth/customer/register', { body });
        return users().findOne({ emailKey: body.email });
      };
      const old = await make();
      const young = await make();
      const oldButVerified = await make();
      await call('POST', '/auth/email/verify', { body: { token: tokenFrom(await lastMailTo(oldButVerified.email)) } });
      const longAgo = new Date(Date.now() - 31 * DAY);
      await users().updateMany({ _id: { $in: [old._id, oldButVerified._id] } }, { $set: { createdAt: longAgo } });
      await users().updateOne({ _id: young._id }, { $set: { createdAt: new Date(Date.now() - 29 * DAY) } });

      const result = await purgeUnverifiedRegistrations({ db: ctx.db, days: 30 });
      assert.equal(result.purged, 1);
      assert.equal(await users().countDocuments({ _id: old._id }), 0);
      assert.equal(await users().countDocuments({ _id: young._id }), 1);
      assert.equal(await users().countDocuments({ _id: oldButVerified._id }), 1);
      assert.equal(await ctx.db.collection('emailVerificationTokens').countDocuments({ userId: old._id }), 0);
      assert.equal(await ctx.db.collection('emailVerificationTokens').countDocuments({ userId: young._id }), 1);
      const audit = await ctx.db.collection('auditEvents').findOne({ action: 'UNVERIFIED_REGISTRATIONS_PURGED' });
      assert.ok(audit);
      assert.equal(JSON.stringify(audit).includes(old.email), false, 'the audit event holds no personal data');
      assert.equal((await purgeUnverifiedRegistrations({ db: ctx.db, days: 30 })).purged, 0, 'a second run finds nothing');
    });

    test('queued email is sent once, the link is removed after sending, and a failing message is parked', async () => {
      const body = registration();
      await call('POST', '/auth/customer/register', { body });
      const row = await ctx.db.collection('emailOutbox').findOne({ to: body.email, template: 'verify_email' });
      assert.ok(row.payload.link.includes('token='));
      const sent = createCaptureTransport();
      await sendQueuedEmails({ db: ctx.db, transport: sent, limit: 500 });
      const done = await ctx.db.collection('emailOutbox').findOne({ _id: row._id });
      assert.equal(done.status, 'SENT');
      assert.equal(done.payload, null);
      const before = sent.sent.length;
      await sendQueuedEmails({ db: ctx.db, transport: sent, limit: 500 });
      assert.equal(sent.sent.length, before, 'not sent twice');

      await ctx.db.collection('emailOutbox').insertOne({
        to: 'fail@example.test',
        template: 'password_reset',
        locale: 'en',
        payload: { link: 'http://localhost/x', expiresMinutes: 30 },
        status: 'PENDING',
        attempts: 0,
        nextAttemptAt: new Date(),
        lockedUntil: null,
        createdAt: new Date(),
        sentAt: null,
        lastError: null,
        purgeAt: new Date(Date.now() + 7 * DAY),
      });
      const broken = { send: async () => Promise.reject(Object.assign(new Error('boom with fail@example.test'), { code: 'EBROKEN' })) };
      const out = await sendQueuedEmails({ db: ctx.db, transport: broken });
      assert.equal(out.failed, 1);
      const parked = await ctx.db.collection('emailOutbox').findOne({ to: 'fail@example.test' });
      assert.equal(parked.status, 'PENDING');
      assert.equal(parked.lastError, 'EBROKEN');
      assert.ok(parked.nextAttemptAt > new Date(), 'retried later, not at once');
    });
  });

  test('the log lines written during this suite name no password, email address or mobile number, and the expected security events are there', () => {
    const text = logLines.join('');
    assert.ok(logLines.length > 100, `only ${logLines.length} log lines were written`);
    assert.ok(!text.includes(PASSWORD) && !text.includes('a much longer admin passphrase 2026'), 'a password reached the log');
    const emails = text.match(/[A-Za-z0-9._%+-]{2,}@example\.test/g) ?? [];
    assert.deepEqual(emails, [], 'an unmasked email address reached the log');
    const mobiles = text.match(/(?<![0-9A-Za-z])[6-9][0-9]{9}(?![0-9A-Za-z])/g) ?? [];
    assert.deepEqual(mobiles, [], 'an unmasked mobile number reached the log');
    const parsed = logLines.map((l) => JSON.parse(l));
    assert.ok(parsed.every((l) => l.service === 'kpf-test' && typeof l.time === 'string'));
    const events = new Set(parsed.filter((l) => l.category === 'security').map((l) => l.event));
    for (const wanted of ['access.refused', 'auth.account_locked', 'mfa.reset'])
      assert.ok(events.has(wanted), `no ${wanted} event was logged`);
    assert.ok(
      parsed.some((l) => l.category === 'access' && l.status === 200 && typeof l.operationId === 'string' && l.operationId !== 'unmatched'),
    );
    assert.ok(!parsed.some((l) => l.event === 'request.failed'), 'a request failed with a 500 during the suite');
  });

  // Must stay the LAST test of this suite: node:test runs a suite's tests in order, and this one judges all the responses before it.
  test('every response this suite provoked matched the declared status, media type and schema of the v1.1 contract', () => {
    assert.ok(conformance.stats.checked > 100, `only ${conformance.stats.checked} responses were checked`);
    const lines = conformance.violations.map((v) => `${v.method} ${v.route} -> ${v.status} ${v.kind} ${JSON.stringify(v.detail)}`);
    assert.deepEqual(lines, [], `contract drift:\n${lines.join('\n')}`);
    // Anything answered 501 here is an operation without a handler yet; list it so it is never silently counted as covered.
    const notImplemented = [...new Set(conformance.tolerated.map((v) => v.operationId))];
    assert.deepEqual(notImplemented, [], `answered 501 NOT_IMPLEMENTED: ${notImplemented.join(', ')}`);
  });
});
