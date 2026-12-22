// Staff password recovery (D-0189) over real HTTP against a real MongoDB replica set: ask for a link, the e-mailed single-use link,
// choosing a new password, and what the link may never do. Locally these SKIP when MONGODB_URI is unset. In CI (KPF_REQUIRE_DB=1) a
// missing database fails instead of skipping. EVERY NAME, ADDRESS AND NUMBER BELOW IS SYNTHETIC TEST DATA.
import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { once } from 'node:events';
import { ObjectId } from 'mongodb';
import { totp, userAdminRules } from '@kpf/shared';
import { loadEnv } from '../src/config/env.js';
import { connect } from '../src/db/client.js';
import { ensureCollections } from '../src/db/indexes.js';
import { buildApp } from '../src/compose.js';
import { stubBreachCheck } from './helpers/breach-stub.js';
import { createConformanceMiddleware } from '../src/http/response-conformance.js';
import { createLogger } from '../src/logging/logger.js';
import { hashPassword } from '../src/security/passwords.js';
import { createCaptureTransport, createOutbox } from '../src/email/outbox.js';
import { createStaffRecoveryService } from '../src/services/staff-recovery-service.js';
import { sendQueuedEmails } from '../src/worker/jobs.js';

const URI = process.env.MONGODB_URI;
if (process.env.KPF_REQUIRE_DB === '1' && !URI) {
  test('MongoDB integration tests must not be skipped in CI', () => assert.fail('KPF_REQUIRE_DB=1 but MONGODB_URI is not set'));
}
const OLD_PASSWORD = 'general manager pass 4455';
const NEW_PASSWORD = 'a long new staff passphrase 2026';
const MINUTE = 60 * 1000;

describe('staff password recovery on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
  let ctx;
  let env;
  let dbName;
  let server;
  let base;
  let recovery;
  let ipCounter = 10;
  const conformance = createConformanceMiddleware();
  const transport = createCaptureTransport();
  const staff = {};
  const logLines = [];
  const log = createLogger({ write: (line) => logLines.push(line), service: 'kpf-test' });

  before(async () => {
    assert.notEqual(process.env.NODE_ENV, 'production', 'never run integration tests against production');
    dbName = `kpf_test_${crypto.randomBytes(6).toString('hex')}`;
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-staff-recovery' });
    await ensureCollections(ctx.db);
    env = loadEnv({ NODE_ENV: 'test', TRUST_PROXY_HOPS: '1' });
    const app = buildApp({
      env,
      db: ctx.db,
      client: ctx.client,
      version: 'test',
      responseCheck: conformance.middleware,
      log,
      breachCheck: stubBreachCheck(['a leaked staff passphrase 55']),
    });
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}/api/v1`;
    // A second copy of the service over the same database, so the pause between two HTTP requests for one address does not get in the way
    // of the tests that need two links.
    recovery = createStaffRecoveryService({ client: ctx.client, db: ctx.db, config: env, outbox: createOutbox({ db: ctx.db }) });
    staff.SUPER_ADMIN = await signedInManager('SUPER_ADMIN');
  });
  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    if (!ctx) return;
    if (dbName.startsWith('kpf_test_')) await ctx.db.dropDatabase();
    await ctx.close();
  });

  const rand = (n) => crypto.randomBytes(n).toString('hex');
  const newIp = () => `10.8.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
  async function call(method, p, { body, token, headers = {} } = {}) {
    const res = await fetch(base + p, {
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
    if (res.status >= 500) console.error(`SERVER ERROR on ${method} ${p}:\n${logLines.slice(-6).join('\n')}`);
    let json;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { raw: text };
    }
    return { status: res.status, json, headers: res.headers };
  }

  const users = () => ctx.db.collection('users');
  const claims = () => ctx.db.collection('activationClaims');
  const sessions = () => ctx.db.collection('authSessions');

  // A management user made the way a finished activation leaves it (ACTIVE, with a password). Super Admin and General Manager also
  // enrol the authenticator when `signIn` is used, because without it their session can do nothing (PRD 7.2).
  async function makeStaff(role = 'ASSISTANT_MANAGER', over = {}) {
    const email = `${role.toLowerCase()}-${rand(4)}@example.test`;
    const doc = {
      principalType: 'MANAGEMENT',
      fullName: 'Asha Verma',
      email,
      emailKey: email,
      emailVerifiedAt: new Date(),
      passwordHash: await hashPassword(OLD_PASSWORD),
      managementRole: role,
      accountStatus: 'ACTIVE',
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: null,
      authVersion: 1,
      mfaRequired: ['SUPER_ADMIN', 'GENERAL_MANAGER'].includes(role),
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...over,
    };
    const { insertedId } = await users().insertOne(doc);
    return { id: String(insertedId), oid: insertedId, email, role };
  }
  async function signedInManager(role) {
    const u = await makeStaff(role);
    const login = await call('POST', '/auth/admin/login', { body: { email: u.email, password: OLD_PASSWORD, deviceName: 'office pc' } });
    assert.equal(login.status, 200, JSON.stringify(login.json));
    const token = login.json.data.session.accessToken;
    if (['SUPER_ADMIN', 'GENERAL_MANAGER'].includes(role)) {
      const enrol = await call('POST', '/auth/admin/mfa/enrol', { token, body: { factor: 'TOTP' } });
      const confirm = await call('POST', '/auth/admin/mfa/confirm', {
        token,
        body: { challengeId: enrol.json.data.challengeId, code: totp.totp(enrol.json.data.provisioning.secret, Date.now()) },
      });
      assert.equal(confirm.status, 200, JSON.stringify(confirm.json));
    }
    return { ...u, token };
  }

  const forgot = (email, opts) => call('POST', '/auth/admin/password/forgot', { body: { email }, ...opts });
  const reset = (resetToken, newPassword = NEW_PASSWORD) =>
    call('POST', '/auth/admin/password/reset', { body: { resetToken, newPassword } });
  async function mailsTo(address) {
    await sendQueuedEmails({ db: ctx.db, transport, limit: 500 });
    return transport.sent.filter((m) => m.to === address);
  }
  const tokenOf = (mail) => /#token=([A-Za-z0-9_-]+)/.exec(mail.text)[1];
  const linkMails = async (address) => (await mailsTo(address)).filter((m) => m.subject.includes('reset your management portal password'));
  const lastToken = async (address) => tokenOf((await linkMails(address)).at(-1));
  const audit = (action, targetId) =>
    ctx.db
      .collection('auditEvents')
      .find({ action, ...(targetId ? { targetId } : {}) })
      .toArray();
  const login = (email, password) => call('POST', '/auth/admin/login', { body: { email, password, deviceName: 'pc' } });

  describe('asking for a link', () => {
    test('an active staff member is e-mailed one link at the registered address; a stranger gets the same answer and nothing', async () => {
      const u = await makeStaff('ASSISTANT_MANAGER');
      const stranger = `nobody-${rand(4)}@example.test`;
      const known = await forgot(u.email);
      const unknown = await forgot(stranger);
      assert.equal(known.status, 200, JSON.stringify(known.json));
      assert.equal(unknown.status, 200);
      assert.equal(known.json.data.message, userAdminRules.ADMIN_FORGOT_MESSAGE);
      assert.equal(known.json.data.message, unknown.json.data.message, 'the same words for every address');
      assert.deepEqual(Object.keys(known.json.data).sort(), ['message', 'requestId']);

      const mails = await linkMails(u.email);
      assert.equal(mails.length, 1, 'exactly one e-mail');
      assert.ok(mails[0].subject.includes('Kunal Poultry Farms'));
      assert.match(mails[0].text, /\/reset-password#token=[A-Za-z0-9_-]{40,}/);
      assert.ok(!mails[0].text.includes('?token='), 'the token is after #, never in the query string');
      assert.ok(mails[0].text.includes('Hello Asha Verma'));
      assert.ok(mails[0].text.includes('expires in 30 minutes'));
      assert.equal((await mailsTo(stranger)).length, 0, 'nothing is sent to an address with no staff account');
      assert.equal(await claims().countDocuments({ emailKey: stranger }), 0);

      const token = tokenOf(mails[0]);
      const row = await claims().findOne({ userId: u.oid });
      assert.equal(row.purpose, 'STAFF_RESET');
      assert.equal(row.tokenHash.length, 64);
      assert.equal(row.usedAt, null);
      assert.equal(row.issuedBy, null, 'nobody issued it but the person asking');
      const lives = row.expiresAt.getTime() - Date.now();
      assert.ok(lives > 29 * MINUTE && lives <= 30 * MINUTE + 5000, `the link lasts about 30 minutes, got ${lives} ms`);
      // The database holds only a hash; the token is in no answer, no audit event and no log line.
      assert.equal(JSON.stringify(row).includes(token), false);
      assert.equal(JSON.stringify(known.json).includes(token), false);
      const events = await audit('auth.admin.password.reset.requested', u.id);
      assert.equal(events.length, 1);
      assert.equal(events[0].actorUserId, u.id);
      assert.equal(JSON.stringify(events[0]).includes(token), false);
      assert.equal(logLines.join('\n').includes(token), false);
      const queued = await ctx.db.collection('emailOutbox').findOne({ to: u.email });
      assert.equal(queued.status, 'SENT');
      assert.equal(queued.payload, null, 'the worker removed the link from the queue row once it sent the message');
      // Asking changes nothing about the account.
      const doc = await users().findOne({ _id: u.oid });
      assert.equal(doc.authVersion, 1);
      assert.equal(doc.version, 1);
      assert.ok((await login(u.email, OLD_PASSWORD)).status === 200, 'the old password still works until the link is used');
    });

    test('only an active staff account with a password is sent a link: waiting, deactivated, suspended and customer accounts get the same answer and nothing', async () => {
      const waiting = await makeStaff('MARKETING', { accountStatus: 'PENDING_ACTIVATION', passwordHash: null });
      const off = await makeStaff('MARKETING', { accountStatus: 'DEACTIVATED' });
      const held = await makeStaff('MARKETING', { accountStatus: 'SUSPENDED' });
      const noPassword = await makeStaff('MARKETING', { passwordHash: null });
      const customerEmail = `customer-${rand(4)}@example.test`;
      await users().insertOne({
        principalType: 'CUSTOMER',
        email: customerEmail,
        emailKey: customerEmail,
        emailVerifiedAt: new Date(),
        passwordHash: await hashPassword(OLD_PASSWORD),
        accountStatus: 'ACTIVE',
        failedLoginCount: 0,
        lockedUntil: null,
        authVersion: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const real = await forgot((await makeStaff('MARKETING')).email);
      for (const email of [waiting.email, off.email, held.email, noPassword.email, customerEmail]) {
        const r = await forgot(email);
        assert.equal(r.status, 200, email);
        assert.equal(r.json.data.message, real.json.data.message);
        assert.equal((await mailsTo(email)).length, 0, `no e-mail to ${email}`);
        assert.equal(await claims().countDocuments({ emailKey: email }), 0, `no link for ${email}`);
      }
    });

    test('a second request for the same address inside a minute is paused, and the first link stays the live one', async () => {
      const u = await makeStaff();
      assert.equal((await forgot(u.email)).status, 200);
      const again = await forgot(u.email, { headers: {} });
      assert.equal(again.status, 429, 'the pause between two requests for one address');
      assert.ok(Number(again.headers.get('retry-after')) > 0);
      assert.equal(await claims().countDocuments({ userId: u.oid, usedAt: null }), 1, 'the paused request made no second link');
      assert.equal((await linkMails(u.email)).length, 1);
    });

    test('a newer link ends the older one', async () => {
      const u = await makeStaff();
      await recovery.forgot({ email: u.email }, { requestId: 'req-a', ip: '10.0.0.1' });
      const first = await lastToken(u.email);
      await recovery.forgot({ email: u.email }, { requestId: 'req-b', ip: '10.0.0.1' });
      const second = await lastToken(u.email);
      assert.notEqual(first, second);
      const rows = await claims().find({ userId: u.oid }).sort({ createdAt: 1 }).toArray();
      assert.equal(rows.length, 2);
      assert.ok(rows[0].usedAt instanceof Date);
      assert.equal(rows[0].revokedReason, 'REPLACED');
      assert.equal(rows[1].usedAt, null);
      const old = await reset(first);
      assert.equal(old.status, 400);
      assert.equal(old.json.code, 'LINK_INVALID_OR_EXPIRED');
      assert.equal((await reset(second)).status, 200);
    });

    test('a bad body is refused before anything happens', async () => {
      assert.equal((await call('POST', '/auth/admin/password/forgot', { body: {} })).status, 422);
      assert.equal((await call('POST', '/auth/admin/password/forgot', { body: { email: 'not an address' } })).status, 422);
      assert.equal((await call('POST', '/auth/admin/password/forgot', { body: { email: 'a@example.test', extra: 1 } })).status, 422);
      assert.equal((await call('POST', '/auth/admin/password/forgot')).status, 415);
    });
  });

  describe('choosing a new password', () => {
    test('a refused password does not use the link up; the right one signs every device out and clears the lock; no session is made', async () => {
      const u = await makeStaff('ASSISTANT_MANAGER', { failedLoginCount: 4, lockedUntil: new Date(Date.now() + 10 * MINUTE) });
      // An older session of the same account (made before it was locked, so it is written straight to the store as a sign-in would).
      await users().updateOne({ _id: u.oid }, { $set: { failedLoginCount: 0, lockedUntil: null } });
      const before = await login(u.email, OLD_PASSWORD);
      assert.equal(before.status, 200);
      const oldToken = before.json.data.session.accessToken;
      assert.equal((await call('GET', '/admin/users', { token: oldToken })).status, 200);
      await users().updateOne({ _id: u.oid }, { $set: { failedLoginCount: 4, lockedUntil: new Date(Date.now() + 10 * MINUTE) } });

      assert.equal((await forgot(u.email)).status, 200);
      const token = await lastToken(u.email);
      const sessionsBefore = await sessions().countDocuments({ userId: u.oid, revokedAt: null });
      assert.ok(sessionsBefore >= 1);

      const wrongToken = await reset('z'.repeat(43));
      assert.equal(wrongToken.status, 400);
      assert.equal(wrongToken.json.code, 'LINK_INVALID_OR_EXPIRED');
      assert.equal((await reset(token, 'short')).status, 422, 'the contract minimum');
      const byName = await reset(token, 'ashaverma-2026-x');
      assert.equal(byName.status, 422);
      assert.equal(byName.json.code, 'PASSWORD_REJECTED');
      assert.equal((await reset(token, 'a leaked staff passphrase 55')).json.code, 'PASSWORD_REJECTED', 'breach list');
      const common = await reset(token, 'kunalpoultryfarms');
      assert.equal(common.status, 422);
      assert.equal(common.json.code, 'PASSWORD_REJECTED');
      assert.equal((await claims().findOne({ userId: u.oid })).usedAt, null, 'a refused password leaves the link usable');
      assert.equal((await users().findOne({ _id: u.oid })).authVersion, 1, 'and changes nothing');

      const ok = await reset(token);
      assert.equal(ok.status, 200, JSON.stringify(ok.json));
      assert.deepEqual(ok.json.data, { reset: true });
      assert.equal(ok.headers.get('x-csrf-token'), null, 'no session is created');
      assert.equal(JSON.stringify(ok.json).includes(NEW_PASSWORD), false);
      assert.equal(JSON.stringify(ok.json).includes(token), false);

      const doc = await users().findOne({ _id: u.oid });
      assert.ok(doc.passwordHash.startsWith('$argon2id$'));
      assert.equal(JSON.stringify(doc).includes(NEW_PASSWORD), false);
      assert.equal(doc.failedLoginCount, 0, 'the sign-in lock is cleared');
      assert.equal(doc.lockedUntil, null);
      assert.equal(doc.authVersion, 2);
      assert.equal(doc.version, 2, 'the change counts as a version, so an old edit form is refused');
      assert.equal(doc.accountStatus, 'ACTIVE');
      assert.equal(await sessions().countDocuments({ userId: u.oid, revokedAt: null }), 0, 'every device is signed out');
      assert.equal((await call('GET', '/admin/users', { token: oldToken })).status, 401, 'the old session no longer works');

      assert.equal((await login(u.email, OLD_PASSWORD)).status, 401, 'the old password stops working');
      const fresh = await login(u.email, NEW_PASSWORD);
      assert.equal(fresh.status, 200, JSON.stringify(fresh.json));
      assert.equal(fresh.json.data.resultType, 'AUTHENTICATED');
      assert.equal((await call('GET', '/admin/users', { token: fresh.json.data.session.accessToken })).status, 200);

      const row = await claims().findOne({ userId: u.oid });
      assert.ok(row.usedAt instanceof Date);
      const completed = await audit('auth.admin.password.reset.completed', u.id);
      assert.equal(completed.length, 1);
      assert.equal(completed[0].actorUserId, u.id, 'the person is the actor of their own reset');
      assert.ok(completed[0].after.sessionsEnded >= 1);
      assert.equal(JSON.stringify(completed[0]).includes(token), false);
      assert.equal(JSON.stringify(completed[0]).includes(NEW_PASSWORD), false);

      // The person is told by e-mail, in a message that holds no link and no secret.
      const notice = (await mailsTo(u.email)).filter((m) => m.subject.includes('password was changed'));
      assert.equal(notice.length, 1);
      assert.ok(!notice[0].text.includes('https://') && !notice[0].text.includes(NEW_PASSWORD) && !notice[0].text.includes(token));

      // The link works once.
      const again = await reset(token, 'another long passphrase 2027');
      assert.equal(again.status, 400);
      assert.equal(again.json.code, 'LINK_INVALID_OR_EXPIRED');
    });

    test('a General Manager who resets the password still needs the authenticator to sign in', async () => {
      const gm = await signedInManager('GENERAL_MANAGER');
      assert.equal((await call('GET', '/admin/users', { token: gm.token })).status, 200);
      assert.equal((await forgot(gm.email)).status, 200);
      assert.equal((await reset(await lastToken(gm.email))).status, 200);
      assert.equal((await call('GET', '/admin/users', { token: gm.token })).status, 401, 'the session from before the reset is gone');
      const next = await login(gm.email, NEW_PASSWORD);
      assert.equal(next.status, 200);
      assert.equal(next.json.data.resultType, 'MFA_CHALLENGE', 'the password alone opens nothing');
      assert.equal(next.json.data.session, undefined);
      assert.equal(await ctx.db.collection('mfaFactors').countDocuments({ userId: gm.oid }), 1, 'the authenticator is untouched');
    });

    test('every unusable link answers the same refusal: unknown, expired, replaced, deactivated, wrong kind', async () => {
      const refusals = [];
      const same = (r) => {
        assert.equal(r.status, 400);
        refusals.push({ code: r.json.code, title: r.json.title });
      };

      // expired
      const a = await makeStaff();
      await forgot(a.email);
      const aToken = await lastToken(a.email);
      await claims().updateMany({ userId: a.oid }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
      same(await reset(aToken));
      assert.equal((await users().findOne({ _id: a.oid })).authVersion, 1, 'nothing changed');

      // deactivated by Super Admin after the link was sent
      const b = await makeStaff();
      await forgot(b.email);
      const bToken = await lastToken(b.email);
      const got = await call('GET', `/admin/users/${b.id}`, { token: staff.SUPER_ADMIN.token });
      assert.equal(got.status, 200);
      const off = await call('POST', `/admin/users/${b.id}/deactivate`, {
        token: staff.SUPER_ADMIN.token,
        headers: { 'If-Match': got.headers.get('etag') },
        body: { expectedVersion: got.json.data.version, reason: 'left the company' },
      });
      assert.equal(off.status, 200, JSON.stringify(off.json));
      const ended = await claims().findOne({ userId: b.oid });
      assert.ok(ended.usedAt instanceof Date);
      assert.equal(ended.revokedReason, 'USER_DEACTIVATED', 'deactivating ends a waiting reset link too');
      same(await reset(bToken));
      assert.equal((await users().findOne({ _id: b.oid })).accountStatus, 'DEACTIVATED');

      // a link whose account stopped being active some other way (the claim row is still live)
      const c = await makeStaff();
      await forgot(c.email);
      const cToken = await lastToken(c.email);
      await users().updateOne({ _id: c.oid }, { $set: { accountStatus: 'SUSPENDED' } });
      same(await reset(cToken));
      assert.equal((await users().findOne({ _id: c.oid })).authVersion, 1);

      // a made-up link
      same(await reset(crypto.randomBytes(32).toString('base64url')));

      // an activation link is not a reset link, and a reset link is not an activation link
      const invitee = {
        fullName: 'Test Invitee',
        email: `invitee-${rand(4)}@example.test`,
        mobile: `9${String(crypto.randomInt(0, 1e9)).padStart(9, '0')}`,
        role: 'ASSISTANT_MANAGER',
      };
      const made = await call('POST', '/admin/users', {
        token: staff.SUPER_ADMIN.token,
        headers: { 'Idempotency-Key': `idem-${rand(10)}` },
        body: invitee,
      });
      assert.equal(made.status, 201, JSON.stringify(made.json));
      const inviteToken = tokenOf((await mailsTo(invitee.email)).at(-1));
      same(await reset(inviteToken));
      assert.equal((await claims().findOne({ userId: new ObjectId(made.json.data.id) })).usedAt, null, 'the invitation is not used up');
      const d = await makeStaff();
      await forgot(d.email);
      const dToken = await lastToken(d.email);
      const wrongPlace = await call('POST', '/auth/admin/activation/claim', {
        body: { email: d.email, activationToken: dToken, newPassword: NEW_PASSWORD },
      });
      assert.equal(wrongPlace.status, 400);
      assert.equal(wrongPlace.json.code, 'ACTIVATION_LINK_INVALID');
      const bootstrap = await call('POST', '/auth/admin/bootstrap/claim', {
        body: { email: d.email, setupToken: dToken, newPassword: 'a much longer admin passphrase 2026', deviceName: 'pc' },
      });
      assert.equal(bootstrap.status, 401);
      assert.equal((await claims().findOne({ userId: d.oid })).usedAt, null, 'the reset link is not used up by the wrong routes');
      assert.equal(await users().countDocuments({ managementRole: 'SUPER_ADMIN' }), 1);
      assert.equal((await reset(dToken)).status, 200, 'the link still works where it belongs');

      assert.ok(refusals.length >= 5);
      assert.deepEqual([...new Set(refusals.map((r) => JSON.stringify(r)))].length, 1, 'one answer for every reason');
    });

    test('two requests with the same link at the same moment: exactly one resets', async () => {
      const u = await makeStaff();
      await forgot(u.email);
      const token = await lastToken(u.email);
      const both = await Promise.all([reset(token), reset(token, 'a second long passphrase 2027')]);
      assert.deepEqual(both.map((r) => r.status).sort(), [200, 400]);
      assert.equal((await users().findOne({ _id: u.oid })).authVersion, 2);
      assert.equal((await audit('auth.admin.password.reset.completed', u.id)).length, 1);
    });

    test('a bad body is refused and uses nothing up', async () => {
      const u = await makeStaff();
      await forgot(u.email);
      const token = await lastToken(u.email);
      assert.equal((await call('POST', '/auth/admin/password/reset', { body: {} })).status, 422);
      assert.equal((await call('POST', '/auth/admin/password/reset', { body: { resetToken: token } })).status, 422);
      assert.equal(
        (await call('POST', '/auth/admin/password/reset', { body: { resetToken: 'short', newPassword: NEW_PASSWORD } })).status,
        422,
      );
      assert.equal(
        (await call('POST', '/auth/admin/password/reset', { body: { resetToken: token, newPassword: NEW_PASSWORD, email: u.email } }))
          .status,
        422,
        'no extra fields',
      );
      assert.equal((await claims().findOne({ userId: u.oid })).usedAt, null);
    });

    test('the reset route is limited per IP address', async () => {
      const ip = newIp();
      let last;
      for (let i = 0; i < 12; i++)
        last = await call('POST', '/auth/admin/password/reset', {
          headers: { 'X-Forwarded-For': ip },
          body: { resetToken: crypto.randomBytes(32).toString('base64url'), newPassword: NEW_PASSWORD },
        });
      assert.equal(last.status, 429);
      assert.ok(Number(last.headers.get('retry-after')) > 0);
    });
  });

  // Must stay the LAST test of this suite: it judges all the responses before it.
  describe('the whole suite', () => {
    test('every answer matched the contract, and no log line holds a password or token', async () => {
      assert.ok(conformance.stats.checked > 40, `only ${conformance.stats.checked} responses were checked`);
      const lines = conformance.violations.map((v) => `${v.method} ${v.route} -> ${v.status} ${v.kind} ${JSON.stringify(v.detail)}`);
      assert.deepEqual(lines, [], `contract drift:\n${lines.join('\n')}`);
      const notImplemented = [...new Set(conformance.tolerated.map((v) => v.operationId))];
      assert.deepEqual(notImplemented, [], `answered 501 NOT_IMPLEMENTED: ${notImplemented.join(', ')}`);
      const logs = logLines.join('\n');
      assert.equal(logs.includes(NEW_PASSWORD), false);
      assert.equal(logs.includes(OLD_PASSWORD), false);
      assert.equal(/#token=/.test(logs), false);
    });
  });
});
