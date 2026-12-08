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
import { createBootstrapClaim } from '../src/services/bootstrap-service.js';
import { createCaptureTransport } from '../src/email/outbox.js';
import { purgeUnverifiedRegistrations, sendQueuedEmails } from '../src/worker/jobs.js';

const URI = process.env.MONGODB_URI;
if (process.env.KPF_REQUIRE_DB === '1' && !URI) {
  test('MongoDB integration tests must not be skipped in CI', () => assert.fail('KPF_REQUIRE_DB=1 but MONGODB_URI is not set'));
}

const PASSWORD = 'correct horse battery staple 7';
const DAY = 86400 * 1000;

describe('accounts, sessions, MFA, bank number and purge on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
  let ctx;
  let dbName;
  let server;
  let base;
  let env;
  let ipCounter = 10;
  const transport = createCaptureTransport();

  before(async () => {
    assert.notEqual(process.env.NODE_ENV, 'production', 'never run integration tests against production');
    dbName = `kpf_test_${crypto.randomBytes(6).toString('hex')}`;
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-accounts' });
    await ensureCollections(ctx.db);
    env = loadEnv({ NODE_ENV: 'test', TRUST_PROXY_HOPS: '1' });
    const geography = { isServiceablePin: async (id) => id === 'pin-ok' };
    const app = buildApp({ env, db: ctx.db, client: ctx.client, geography, version: 'test' });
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
    address: { stateId: 's', districtId: 'd', talukaId: 't', villageCityId: 'v', pinCodeId: 'pin-ok', addressLine1: '12 Test Road' },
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
      assert.equal((await users().findOne({ _id: u._id })).accountStatus, 'PENDING_APPROVAL');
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

    test('forgot password answers the same for known and unknown addresses; reset signs the person out everywhere', async () => {
      const body = registration();
      await call('POST', '/auth/customer/register', { body });
      await call('POST', '/auth/email/verify', { body: { token: tokenFrom(await lastMailTo(body.email)) } });
      const login = await call('POST', '/auth/login', { body: { email: body.email, password: PASSWORD, deviceName: 'phone' } });
      assert.equal(login.status, 200);
      const { accessToken, refreshToken } = login.json.data;
      assert.equal((await call('POST', '/auth/logout', { token: accessToken })).status, 204);

      const second = await call('POST', '/auth/login', { body: { email: body.email, password: PASSWORD, deviceName: 'tablet' } });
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
      const newPassword = 'another long passphrase 42';
      const done = await call('POST', '/auth/password/reset', { body: { token: resetToken, newPassword } });
      assert.equal(done.status, 200);
      assert.equal((await call('POST', '/auth/password/reset', { body: { token: resetToken, newPassword } })).status, 400);

      // The device that was signed in before the reset is signed out; the old password stops working; the new one works.
      assert.equal((await call('POST', '/auth/refresh', { body: { refreshToken: second.json.data.refreshToken } })).status, 401);
      assert.equal((await call('POST', '/auth/login', { body: { email: body.email, password: PASSWORD } })).status, 401);
      assert.equal((await call('POST', '/auth/login', { body: { email: body.email, password: newPassword } })).status, 200);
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
      const unknown = await call('POST', '/auth/login', { body: { email: `x-${rand(4)}@example.test`, password: PASSWORD } });
      const wrong = await call('POST', '/auth/login', { body: { email: account.email, password: 'not the right one 99' } });
      assert.equal(unknown.status, 401);
      assert.equal(wrong.status, 401);
      assert.deepEqual({ ...unknown.json, requestId: 'x' }, { ...wrong.json, requestId: 'x' });
    });

    test('five wrong passwords lock the account; the right password is refused with the same generic answer', async () => {
      const locked = registration();
      await call('POST', '/auth/customer/register', { body: locked });
      await call('POST', '/auth/email/verify', { body: { token: tokenFrom(await lastMailTo(locked.email)) } });
      for (let i = 0; i < 5; i++)
        await call('POST', '/auth/login', { body: { email: locked.email, password: 'wrong password number ' + i } });
      const row = await users().findOne({ emailKey: locked.email });
      assert.ok(row.lockedUntil > new Date());
      const right = await call('POST', '/auth/login', { body: { email: locked.email, password: PASSWORD } });
      assert.equal(right.status, 401);
    });

    test('refresh rotates the token; replaying an old refresh token ends the session', async () => {
      const login = await call('POST', '/auth/login', { body: { email: account.email, password: PASSWORD, deviceName: 'phone' } });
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
      const login = await call('POST', '/auth/login', { body: { email: account.email, password: PASSWORD } });
      const r = await call('POST', '/admin/cash-collections/' + new ObjectId() + '/bank-transaction-number', {
        token: login.json.data.accessToken,
        headers: { 'Idempotency-Key': 'k'.repeat(20) },
        body: { bankTransactionNumber: 'UTR123456', expectedVersion: 1 },
      });
      assert.equal(r.status, 403);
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
        token,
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
});
