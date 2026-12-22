// Staff invitations (D-0188) over real HTTP against a real MongoDB replica set: create, the e-mailed one-time link, activation, a new
// link, deactivation of a pending account, and who may do what. Locally these SKIP when MONGODB_URI is unset. In CI (KPF_REQUIRE_DB=1)
// a missing database fails instead of skipping. EVERY NAME, ADDRESS AND NUMBER BELOW IS SYNTHETIC TEST DATA.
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
import { createCaptureTransport } from '../src/email/outbox.js';
import { sendQueuedEmails } from '../src/worker/jobs.js';

const URI = process.env.MONGODB_URI;
if (process.env.KPF_REQUIRE_DB === '1' && !URI) {
  test('MongoDB integration tests must not be skipped in CI', () => assert.fail('KPF_REQUIRE_DB=1 but MONGODB_URI is not set'));
}
const MANAGER_PASSWORD = 'general manager pass 4455';
const NEW_PASSWORD = 'a long new staff passphrase 2026';
const HOUR = 3600 * 1000;

describe('staff invitations on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
  let ctx;
  let dbName;
  let server;
  let base;
  let ipCounter = 10;
  const conformance = createConformanceMiddleware();
  const transport = createCaptureTransport();
  const staff = {};
  const logLines = [];
  const log = createLogger({ write: (line) => logLines.push(line), service: 'kpf-test' });

  before(async () => {
    assert.notEqual(process.env.NODE_ENV, 'production', 'never run integration tests against production');
    dbName = `kpf_test_${crypto.randomBytes(6).toString('hex')}`;
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-staff-invites' });
    await ensureCollections(ctx.db);
    const env = loadEnv({ NODE_ENV: 'test', TRUST_PROXY_HOPS: '1' });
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
    for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING']) staff[role] = await signedInManager(role);
  });
  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    if (!ctx) return;
    if (dbName.startsWith('kpf_test_')) await ctx.db.dropDatabase();
    await ctx.close();
  });

  const rand = (n) => crypto.randomBytes(n).toString('hex');
  const newIp = () => `10.7.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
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
  // A management user made the way a finished activation leaves it (ACTIVE, with a password), signed in. Super Admin and General Manager
  // also enrol the authenticator, because without it their session can do nothing (PRD 7.2).
  async function signedInManager(role) {
    const email = `${role.toLowerCase()}-${rand(4)}@example.test`;
    const mfa = ['SUPER_ADMIN', 'GENERAL_MANAGER'].includes(role);
    const { insertedId } = await ctx.db.collection('users').insertOne({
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
      mfaRequired: mfa,
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const login = await call('POST', '/auth/admin/login', { body: { email, password: MANAGER_PASSWORD, deviceName: 'office pc' } });
    assert.equal(login.status, 200, JSON.stringify(login.json));
    const token = login.json.data.session.accessToken;
    if (mfa) {
      const enrol = await call('POST', '/auth/admin/mfa/enrol', { token, body: { factor: 'TOTP' } });
      const confirm = await call('POST', '/auth/admin/mfa/confirm', {
        token,
        body: { challengeId: enrol.json.data.challengeId, code: totp.totp(enrol.json.data.provisioning.secret, Date.now()) },
      });
      assert.equal(confirm.status, 200, JSON.stringify(confirm.json));
    }
    return { id: String(insertedId), token, email };
  }

  const users = () => ctx.db.collection('users');
  const claims = () => ctx.db.collection('activationClaims');
  const idem = () => ({ 'Idempotency-Key': `idem-${rand(10)}` });
  const person = (over = {}) => ({
    fullName: `Test Person ${rand(2)}`,
    email: `invitee-${rand(4)}@example.test`,
    mobile: `9${String(crypto.randomInt(0, 1e9)).padStart(9, '0')}`,
    role: 'ASSISTANT_MANAGER',
    ...over,
  });
  const invite = (body, { role = 'SUPER_ADMIN', token = staff[role].token, headers = idem() } = {}) =>
    call('POST', '/admin/users', { token, body, headers });
  const resend = (id, { role = 'SUPER_ADMIN', token = staff[role].token, headers = idem() } = {}) =>
    call('POST', `/admin/users/${id}/activation/resend`, { token, headers });
  const changeEmail = (id, email, { role = 'SUPER_ADMIN', token = staff[role].token, headers = idem() } = {}) =>
    call('POST', `/admin/users/${id}/email`, { token, headers, body: { email } });
  const claim = (email, activationToken, newPassword = NEW_PASSWORD) =>
    call('POST', '/auth/admin/activation/claim', { body: { email, activationToken, newPassword } });
  async function mailsTo(address) {
    await sendQueuedEmails({ db: ctx.db, transport, limit: 500 });
    return transport.sent.filter((m) => m.to === address);
  }
  const tokenOf = (mail) => /#token=([A-Za-z0-9_-]+)/.exec(mail.text)[1];
  const lastToken = async (address) => tokenOf((await mailsTo(address)).at(-1));
  const audit = (action, targetId) =>
    ctx.db
      .collection('auditEvents')
      .find({ action, ...(targetId ? { targetId } : {}) })
      .toArray();

  describe('creating', () => {
    test('Super Admin invites a person: pending account, no password, one e-mailed link, no secret in any answer or record', async () => {
      const body = person({ role: 'GENERAL_MANAGER' });
      const key = `idem-${rand(10)}`;
      const r = await invite(body, { headers: { 'Idempotency-Key': key } });
      assert.equal(r.status, 201, JSON.stringify(r.json));
      const u = r.json.data;
      assert.equal(u.status, 'PENDING_ACTIVATION');
      assert.equal(u.managementRole, 'GENERAL_MANAGER');
      assert.equal(u.version, 1);
      assert.equal(u.mobileMasked, `+91XXXXXX${body.mobile.slice(-4)}`, 'the mobile number comes back masked');
      assert.equal(JSON.stringify(u).includes(body.mobile), false);
      const left = new Date(u.activationExpiresAt).getTime() - Date.now();
      assert.ok(left > 23 * HOUR && left <= 24 * HOUR + 5000, `the link lasts about 24 hours, got ${left} ms`);

      const doc = await users().findOne({ emailKey: body.email });
      assert.equal(doc.passwordHash, null, 'no password until the person chooses one');
      assert.equal(doc.accountStatus, 'PENDING_ACTIVATION');
      assert.equal(doc.principalType, 'MANAGEMENT');
      assert.equal(doc.mobile, `+91${body.mobile}`);

      const mails = await mailsTo(body.email);
      assert.equal(mails.length, 1, 'exactly one e-mail');
      assert.ok(mails[0].subject.includes('set up your management account'));
      assert.match(mails[0].text, /\/activate#token=[A-Za-z0-9_-]{40,}/);
      assert.ok(!mails[0].text.includes('?token='), 'the token is after #, never in the query string');
      assert.ok(mails[0].text.includes(`Hello ${body.fullName}`));
      const token = tokenOf(mails[0]);

      // The database holds only a hash; the token is in no answer, no audit event and no log line.
      const row = await claims().findOne({ userId: doc._id });
      assert.equal(row.purpose, 'STAFF_INVITE');
      assert.equal(row.tokenHash.length, 64);
      assert.equal(row.usedAt, null);
      assert.equal(row.issuedBy.toString(), staff.SUPER_ADMIN.id);
      assert.equal(JSON.stringify(row).includes(token), false);
      assert.equal(JSON.stringify(r.json).includes(token), false);
      const events = await audit('user.create', String(doc._id));
      assert.equal(events.length, 1);
      assert.equal(events[0].actorUserId, staff.SUPER_ADMIN.id);
      assert.equal(events[0].after.status, 'PENDING_ACTIVATION');
      assert.equal(JSON.stringify(events[0]).includes(token), false);
      assert.equal(logLines.join('\n').includes(token), false, 'no log line holds the token');
      // The worker removed the link from the queue row once it sent the message.
      const outbox = await ctx.db.collection('emailOutbox').findOne({ to: body.email });
      assert.equal(outbox.status, 'SENT');
      assert.equal(outbox.payload, null);

      // The person cannot sign in before activating, with any password.
      const early = await call('POST', '/auth/admin/login', { body: { email: body.email, password: NEW_PASSWORD, deviceName: 'pc' } });
      assert.equal(early.status, 401);

      // The same request with the same key replays: one account, one e-mail. A different request with that key is refused.
      const replay = await invite(body, { headers: { 'Idempotency-Key': key } });
      assert.equal(replay.status, 201);
      assert.deepEqual(replay.json.data, u);
      assert.equal(await users().countDocuments({ emailKey: body.email }), 1);
      assert.equal((await mailsTo(body.email)).length, 1);
      const other = await invite({ ...body, fullName: 'Someone Else' }, { headers: { 'Idempotency-Key': key } });
      assert.equal(other.status, 422);
      assert.equal(other.json.code, 'IDEMPOTENCY_KEY_REUSED');
    });

    test('the answer is checked against the contract, and a missing Idempotency-Key is refused', async () => {
      const noKey = await invite(person(), { headers: {} });
      assert.equal(noKey.status, 400);
      assert.equal(noKey.json.code, 'IDEMPOTENCY_KEY_REQUIRED');
      const shortKey = await invite(person(), { headers: { 'Idempotency-Key': 'short' } });
      assert.equal(shortKey.status, 400);
    });

    test('who may create whom: Super Admin the three lower roles, General Manager only the two below it, nobody a second Super Admin', async () => {
      for (const role of ['ASSISTANT_MANAGER', 'MARKETING', 'GENERAL_MANAGER'])
        assert.equal((await invite(person({ role }))).status, 201, role);
      const second = await invite(person({ role: 'SUPER_ADMIN' }));
      assert.equal(second.status, 403);
      assert.equal(second.json.code, 'ROLE_NOT_PERMITTED');
      assert.equal(await users().countDocuments({ managementRole: 'SUPER_ADMIN' }), 1);

      for (const role of ['ASSISTANT_MANAGER', 'MARKETING'])
        assert.equal((await invite(person({ role }), { role: 'GENERAL_MANAGER' })).status, 201, `General Manager gives ${role}`);
      for (const role of ['GENERAL_MANAGER', 'SUPER_ADMIN'])
        assert.equal((await invite(person({ role }), { role: 'GENERAL_MANAGER' })).status, 403, `General Manager may not give ${role}`);
      // A role that does not exist is refused to a General Manager by the gate (it cannot show the role is below its own) and to Super Admin by the schema.
      assert.equal((await invite(person({ role: 'NOT_A_ROLE' }), { role: 'GENERAL_MANAGER' })).status, 403);
      assert.equal((await invite(person({ role: 'NOT_A_ROLE' }))).status, 422);

      for (const role of ['ASSISTANT_MANAGER', 'MARKETING']) {
        assert.equal((await invite(person({ role: 'MARKETING' }), { role })).status, 403, `${role} cannot create anyone`);
      }
      assert.equal((await invite(person(), { token: '' })).status, 401);
    });

    test('a bad body is named field by field and creates nothing', async () => {
      const before = { users: await users().countDocuments({}), claims: await claims().countDocuments({}) };
      const refused = async (over) => {
        const r = await invite(person(over));
        assert.equal(r.status, 422, JSON.stringify(over));
        assert.equal(r.json.code, 'VALIDATION_ERROR');
        return r.json.meta.errors;
      };
      // The contract schema stops these before the service looks at them.
      for (const over of [{ email: 'nobody' }, { mobile: '12345' }, { fullName: 'A' }, { status: 'ACTIVE' }, { unknownField: 1 }])
        await refused(over);
      // These pass the schema; the service refuses them with a fixed reason.
      assert.deepEqual(await refused({ permissions: { orders: 'write' } }), [{ path: 'permissions', message: 'ROLE_MATRIX_IS_FIXED' }]);
      assert.deepEqual(await refused({ assignedPinCodeIds: ['x'] }), [
        { path: 'assignedPinCodeIds', message: 'USE_PIN_ASSIGNMENT_OPERATIONS' },
      ]);
      assert.equal((await users().countDocuments({})) - before.users, 0, 'no account was made');
      assert.equal((await claims().countDocuments({})) - before.claims, 0, 'no link was made');
    });

    test('an e-mail address or mobile number already in use is refused and leaves nothing behind', async () => {
      const first = person();
      assert.equal((await invite(first)).status, 201);
      const claimsBefore = await claims().countDocuments({});
      const sameEmail = await invite(person({ email: first.email.toUpperCase() }));
      assert.equal(sameEmail.status, 409);
      assert.equal(sameEmail.json.code, 'USER_DETAILS_IN_USE');
      const sameMobile = await invite(person({ mobile: first.mobile }));
      assert.equal(sameMobile.status, 409);
      assert.equal(sameMobile.json.code, 'USER_DETAILS_IN_USE');
      const sameMobilePlus91 = await invite(person({ mobile: `+91${first.mobile}` }));
      assert.equal(sameMobilePlus91.status, 409);
      assert.equal(await claims().countDocuments({}), claimsBefore, 'a refused invitation makes no link');
      assert.equal((await mailsTo(first.email.toUpperCase())).length, 0, 'and sends nothing');
    });

    test('the reporting line follows PRD 5.3 and needs an active manager', async () => {
      const gm = staff.GENERAL_MANAGER.id;
      const am = staff.ASSISTANT_MANAGER.id;
      const withBoss = await invite(person({ role: 'ASSISTANT_MANAGER', reportsToUserId: gm }));
      assert.equal(withBoss.status, 201, JSON.stringify(withBoss.json));
      assert.equal(withBoss.json.data.reportsToUserId, gm);
      assert.equal((await invite(person({ role: 'MARKETING', reportsToUserId: am }))).status, 201);
      assert.equal((await invite(person({ role: 'MARKETING', reportsToUserId: gm }))).status, 201);
      const wrongRole = await invite(person({ role: 'GENERAL_MANAGER', reportsToUserId: gm }));
      assert.equal(wrongRole.status, 422);
      assert.deepEqual(wrongRole.json.meta.errors, [{ path: 'reportsToUserId', message: 'REPORTS_TO_ROLE_NOT_ALLOWED' }]);
      assert.equal((await invite(person({ role: 'MARKETING', reportsToUserId: String(new ObjectId()) }))).status, 422, 'no such person');
      assert.equal((await invite(person({ role: 'MARKETING', reportsToUserId: 'nonsense' }))).status, 422);
      // A person who has not activated yet is not a manager.
      const pending = (await invite(person({ role: 'GENERAL_MANAGER' }))).json.data;
      assert.equal((await invite(person({ role: 'ASSISTANT_MANAGER', reportsToUserId: pending.id }))).status, 422);
    });

    test('a recent re-authentication is needed to invite someone', async () => {
      await ctx.db
        .collection('authSessions')
        .updateMany({ userId: new ObjectId(staff.SUPER_ADMIN.id) }, { $set: { recentAuthAt: new Date(Date.now() - 3 * HOUR) } });
      try {
        const body = person();
        const r = await invite(body);
        assert.equal(r.status, 403);
        assert.equal(r.json.code, 'STEP_UP_REQUIRED', JSON.stringify(r.json));
        assert.equal(await users().countDocuments({ emailKey: body.email }), 0);
      } finally {
        await ctx.db
          .collection('authSessions')
          .updateMany({ userId: new ObjectId(staff.SUPER_ADMIN.id) }, { $set: { recentAuthAt: new Date() } });
      }
    });
  });

  describe('activating', () => {
    test('the link sets the password once: a wrong token, a wrong address or a weak password does not use it up; no session is made', async () => {
      const body = person({ role: 'GENERAL_MANAGER' });
      const u = (await invite(body)).json.data;
      const token = await lastToken(body.email);
      const sessionsBefore = await ctx.db.collection('authSessions').countDocuments({});

      const wrongToken = await claim(body.email, 'z'.repeat(43));
      assert.equal(wrongToken.status, 400);
      assert.equal(wrongToken.json.code, 'ACTIVATION_LINK_INVALID');
      const wrongAddress = await claim('someone-else@example.test', token);
      assert.equal(wrongAddress.status, 400);
      assert.equal(wrongAddress.json.code, 'ACTIVATION_LINK_INVALID', 'the same answer, so it does not say which part was wrong');
      assert.ok([400, 422].includes((await claim('nobody', token)).status), 'not an address at all');
      assert.equal((await claim(body.email, token, 'short')).status, 422, 'the contract minimum');
      const byName = await claim(
        body.email,
        token,
        `${body.fullName.split(' ')[0].toLowerCase()}${body.fullName.split(' ')[1].toLowerCase()}-2026-x`,
      );
      assert.equal(byName.status, 422);
      assert.equal(byName.json.code, 'PASSWORD_REJECTED');
      const common = await claim(body.email, token, 'kunalpoultryfarms');
      assert.equal(common.status, 422);
      assert.equal(common.json.code, 'PASSWORD_REJECTED');
      assert.equal((await claim(body.email, token, 'a leaked staff passphrase 55')).json.code, 'PASSWORD_REJECTED', 'breach list');
      assert.equal((await claims().findOne({ userId: new ObjectId(u.id) })).usedAt, null, 'a refused password leaves the link usable');
      assert.equal((await users().findOne({ _id: new ObjectId(u.id) })).accountStatus, 'PENDING_ACTIVATION');

      const ok = await claim(body.email, token);
      assert.equal(ok.status, 200, JSON.stringify(ok.json));
      assert.deepEqual(ok.json.data, { activated: true, mfaSetupRequired: true });
      assert.equal(ok.headers.get('x-csrf-token'), null, 'no session is created');
      assert.equal(await ctx.db.collection('authSessions').countDocuments({}), sessionsBefore);
      assert.equal(JSON.stringify(ok.json).includes(NEW_PASSWORD), false);

      const doc = await users().findOne({ _id: new ObjectId(u.id) });
      assert.equal(doc.accountStatus, 'ACTIVE');
      assert.ok(doc.passwordHash.startsWith('$argon2id$'));
      assert.ok(doc.emailVerifiedAt instanceof Date && doc.activatedAt instanceof Date);
      assert.equal(doc.version, 2, 'the change counts as a version, so an old edit form is refused');
      assert.equal(doc.authVersion, 2);
      assert.equal(JSON.stringify(doc).includes(NEW_PASSWORD), false);
      const events = await audit('auth.admin.activation.claimed', u.id);
      assert.equal(events.length, 1);
      assert.equal(events[0].actorUserId, u.id, 'the person is the actor of their own activation');
      assert.equal(events[0].before.status, 'PENDING_ACTIVATION');
      assert.equal(events[0].after.status, 'ACTIVE');
      assert.equal(JSON.stringify(events[0]).includes(token), false);

      // The link works once.
      const again = await claim(body.email, token, 'another long passphrase 2027');
      assert.equal(again.status, 400);
      assert.equal(again.json.code, 'ACTIVATION_LINK_INVALID');
    });

    test('after activating, a General Manager is taken straight to authenticator set-up; an Assistant Manager signs in normally', async () => {
      const gm = person({ role: 'GENERAL_MANAGER' });
      await invite(gm);
      assert.equal((await claim(gm.email, await lastToken(gm.email))).status, 200);
      const wrong = await call('POST', '/auth/admin/login', { body: { email: gm.email, password: 'not the password', deviceName: 'pc' } });
      assert.equal(wrong.status, 401);
      const login = await call('POST', '/auth/admin/login', { body: { email: gm.email, password: NEW_PASSWORD, deviceName: 'pc' } });
      assert.equal(login.status, 200, JSON.stringify(login.json));
      assert.equal(login.json.data.resultType, 'AUTHENTICATED');
      assert.equal(login.json.data.session.activationOnly, true, 'only authenticator set-up is open until it is done');
      assert.equal(login.json.data.session.mfaRequired, true);
      const blocked = await call('GET', '/admin/users', { token: login.json.data.session.accessToken });
      assert.equal(blocked.status, 403, 'a General Manager with no authenticator cannot do anything else');

      const am = person({ role: 'ASSISTANT_MANAGER' });
      await invite(am);
      const done = await claim(am.email, await lastToken(am.email));
      assert.deepEqual(done.json.data, { activated: true, mfaSetupRequired: false });
      const amLogin = await call('POST', '/auth/admin/login', { body: { email: am.email, password: NEW_PASSWORD, deviceName: 'pc' } });
      assert.equal(amLogin.status, 200);
      assert.ok(!amLogin.json.data.session.activationOnly);
      assert.equal((await call('GET', '/admin/users', { token: amLogin.json.data.session.accessToken })).status, 200);
    });

    test('an expired link, and a link for an account that is no longer waiting, answer the same refusal', async () => {
      const body = person();
      const u = (await invite(body)).json.data;
      const token = await lastToken(body.email);
      await claims().updateMany({ userId: new ObjectId(u.id) }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
      const late = await claim(body.email, token);
      assert.equal(late.status, 400);
      assert.equal(late.json.code, 'ACTIVATION_LINK_INVALID');
      assert.equal((await users().findOne({ _id: new ObjectId(u.id) })).accountStatus, 'PENDING_ACTIVATION');

      const other = person();
      const o = (await invite(other)).json.data;
      const otherToken = await lastToken(other.email);
      await users().updateOne({ _id: new ObjectId(o.id) }, { $set: { accountStatus: 'SUSPENDED' } });
      assert.equal((await claim(other.email, otherToken)).status, 400, 'only a waiting account can be activated');
      assert.equal((await users().findOne({ _id: new ObjectId(o.id) })).passwordHash, null);
    });

    test('a staff link is not accepted by the Super Admin claim, and does not use the link up', async () => {
      const body = person();
      const u = (await invite(body)).json.data;
      const token = await lastToken(body.email);
      const wrongPlace = await call('POST', '/auth/admin/bootstrap/claim', {
        body: { email: body.email, setupToken: token, newPassword: 'a much longer admin passphrase 2026', deviceName: 'pc' },
      });
      assert.equal(wrongPlace.status, 401);
      assert.equal((await claims().findOne({ userId: new ObjectId(u.id) })).usedAt, null);
      assert.equal(await users().countDocuments({ managementRole: 'SUPER_ADMIN' }), 1);
      assert.equal((await claim(body.email, token)).status, 200, 'the link still works where it belongs');
    });

    test('two requests with the same link at the same moment: exactly one activates', async () => {
      const body = person();
      const u = (await invite(body)).json.data;
      const token = await lastToken(body.email);
      const both = await Promise.all([claim(body.email, token), claim(body.email, token, 'a second long passphrase 2027')]);
      assert.deepEqual(both.map((r) => r.status).sort(), [200, 400]);
      assert.equal((await users().findOne({ _id: new ObjectId(u.id) })).version, 2);
      assert.equal((await audit('auth.admin.activation.claimed', u.id)).length, 1);
    });
  });

  describe('a new link, deactivation and the list', () => {
    test('a new link replaces the old one; the old one stops working; it is e-mailed, not returned', async () => {
      const body = person();
      const u = (await invite(body)).json.data;
      const oldToken = await lastToken(body.email);
      const key = `idem-${rand(10)}`;
      const r = await resend(u.id, { headers: { 'Idempotency-Key': key } });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.data.status, 'PENDING_ACTIVATION');
      assert.ok(new Date(r.json.data.activationExpiresAt).getTime() > Date.now() + 23 * HOUR);
      const mails = await mailsTo(body.email);
      assert.equal(mails.length, 2);
      const newToken = tokenOf(mails[1]);
      assert.notEqual(newToken, oldToken);
      assert.equal(JSON.stringify(r.json).includes(newToken), false);
      assert.equal(await claims().countDocuments({ userId: new ObjectId(u.id), usedAt: null }), 1, 'one live link');
      assert.equal((await claim(body.email, oldToken)).status, 400, 'the old link no longer works');
      // A retry with the same key neither makes a third link nor sends a third e-mail.
      assert.equal((await resend(u.id, { headers: { 'Idempotency-Key': key } })).status, 200);
      assert.equal((await mailsTo(body.email)).length, 2);
      assert.equal((await claim(body.email, newToken)).status, 200);
      assert.equal((await audit('user.activation.resend', u.id)).length, 1);
    });

    test('a wrong e-mail is corrected: the old link and address stop working, the new link goes to the new address only, the audit holds masked addresses', async () => {
      const body = person();
      const u = (await invite(body)).json.data;
      const oldToken = await lastToken(body.email);
      const fixed = `fixed-${rand(4)}@example.test`;
      const key = `idem-${rand(10)}`;
      const r = await changeEmail(u.id, fixed, { headers: { 'Idempotency-Key': key } });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.data.email, fixed);
      assert.equal(r.json.data.status, 'PENDING_ACTIVATION');
      assert.equal(r.json.data.version, 2);
      const newToken = await lastToken(fixed);
      assert.equal(JSON.stringify(r.json).includes(newToken), false, 'the link is never returned');
      assert.equal((await mailsTo(body.email)).length, 1, 'nothing more is sent to the old address');
      assert.equal(await claims().countDocuments({ userId: new ObjectId(u.id), usedAt: null }), 1, 'one live link');
      assert.equal((await claim(body.email, oldToken)).status, 400, 'the old link no longer works');
      assert.equal((await changeEmail(u.id, fixed, { headers: { 'Idempotency-Key': key } })).status, 200, 'a retry is a replay');
      assert.equal((await mailsTo(fixed)).length, 1, 'a replay sends nothing new');
      const ev = await audit('user.email.change', u.id);
      assert.equal(ev.length, 1);
      assert.equal(JSON.stringify(ev[0]).includes(body.email), false, 'the audit event holds no full address');
      assert.equal(JSON.stringify(ev[0]).includes(fixed), false);
      assert.equal((await claim(fixed, newToken)).status, 200, 'the person activates with the new address');
    });

    test('the e-mail change refuses a bad, unchanged or taken address, an active person, a role above, and a missing key', async () => {
      const body = person();
      const u = (await invite(body)).json.data;
      const bad = await changeEmail(u.id, 'not-an-address');
      assert.equal(bad.status, 422);
      assert.equal(bad.json.code, 'VALIDATION_ERROR');
      const same = await changeEmail(u.id, body.email.toUpperCase());
      assert.equal(same.status, 422);
      assert.equal(same.json.meta.errors[0].message, 'EMAIL_UNCHANGED');
      const other = person();
      await invite(other);
      const taken = await changeEmail(u.id, other.email);
      assert.equal(taken.status, 409);
      assert.equal(taken.json.code, 'USER_DETAILS_IN_USE');
      assert.equal((await users().findOne({ _id: new ObjectId(u.id) })).emailKey, body.email, 'a refused change changes nothing');
      assert.equal((await changeEmail(u.id, `x-${rand(3)}@example.test`, { headers: {} })).status, 400);

      const done = person();
      const d = (await invite(done)).json.data;
      await claim(done.email, await lastToken(done.email));
      const active = await changeEmail(d.id, `y-${rand(3)}@example.test`);
      assert.equal(active.status, 409);
      assert.equal(active.json.code, 'NOT_PENDING_ACTIVATION');

      const gmTarget = (await invite(person({ role: 'GENERAL_MANAGER' }))).json.data;
      assert.equal((await changeEmail(gmTarget.id, `z-${rand(3)}@example.test`, { role: 'GENERAL_MANAGER' })).status, 403);
      assert.equal((await changeEmail(u.id, `w-${rand(3)}@example.test`, { role: 'ASSISTANT_MANAGER' })).status, 403);
      assert.equal((await changeEmail(String(new ObjectId()), `v-${rand(3)}@example.test`)).status, 404);
    });

    test('a new link is only for someone waiting to activate, and only by someone who may manage that person', async () => {
      const done = person();
      const d = (await invite(done)).json.data;
      await claim(done.email, await lastToken(done.email));
      const active = await resend(d.id);
      assert.equal(active.status, 409);
      assert.equal(active.json.code, 'NOT_PENDING_ACTIVATION');
      assert.equal((await resend(String(new ObjectId()))).status, 404);
      assert.equal((await resend('nonsense')).status, 404);
      assert.equal((await resend(d.id, { headers: {} })).status, 400, 'Idempotency-Key is required');

      const gmTarget = (await invite(person({ role: 'GENERAL_MANAGER' }))).json.data;
      assert.equal(
        (await resend(gmTarget.id, { role: 'GENERAL_MANAGER' })).status,
        403,
        'a General Manager may not act on a General Manager',
      );
      const amTarget = (await invite(person({ role: 'ASSISTANT_MANAGER' }))).json.data;
      assert.equal((await resend(amTarget.id, { role: 'GENERAL_MANAGER' })).status, 200);
      assert.equal((await resend(amTarget.id, { role: 'ASSISTANT_MANAGER' })).status, 403);
      assert.equal((await resend(amTarget.id, { role: 'MARKETING' })).status, 403);
      assert.equal((await resend(amTarget.id, { token: '' })).status, 401);
    });

    test('deactivating a waiting account ends its link; reactivating one that never activated waits again with a new link', async () => {
      const body = person();
      const u = (await invite(body)).json.data;
      const oldToken = await lastToken(body.email);
      const got = await call('GET', `/admin/users/${u.id}`, { token: staff.SUPER_ADMIN.token });
      assert.equal(got.status, 200);
      const off = await call('POST', `/admin/users/${u.id}/deactivate`, {
        token: staff.SUPER_ADMIN.token,
        headers: { 'If-Match': got.headers.get('etag') },
        body: { expectedVersion: got.json.data.version, reason: 'invited by mistake' },
      });
      assert.equal(off.status, 200, JSON.stringify(off.json));
      assert.equal(off.json.data.status, 'DEACTIVATED');
      assert.equal(off.json.data.activationExpiresAt, undefined);
      const ended = await claims().findOne({ userId: new ObjectId(u.id) });
      assert.ok(ended.usedAt instanceof Date);
      assert.equal(ended.revokedReason, 'USER_DEACTIVATED');
      assert.equal((await claim(body.email, oldToken)).status, 400, 'the link of a deactivated account is dead');
      assert.equal((await resend(u.id)).status, 409, 'a deactivated account gets no new link until it is reactivated');

      const again = await call('POST', `/admin/users/${u.id}/reactivate`, {
        token: staff.SUPER_ADMIN.token,
        headers: { 'If-Match': off.headers.get('etag') },
        body: { expectedVersion: off.json.data.version, reason: 'invited after all' },
      });
      assert.equal(again.status, 200, JSON.stringify(again.json));
      assert.equal(
        again.json.data.status,
        'PENDING_ACTIVATION',
        'never activated, so it waits instead of becoming ACTIVE with no password',
      );
      assert.ok(again.json.data.activationExpiresAt);
      const mails = await mailsTo(body.email);
      assert.equal(mails.length, 2);
      assert.equal((await claim(body.email, oldToken)).status, 400);
      assert.equal((await claim(body.email, tokenOf(mails[1]))).status, 200);
      assert.equal((await users().findOne({ _id: new ObjectId(u.id) })).accountStatus, 'ACTIVE');
    });

    test('an activated person who is deactivated and reactivated becomes ACTIVE again with no new link', async () => {
      const body = person();
      const u = (await invite(body)).json.data;
      await claim(body.email, await lastToken(body.email));
      const got = await call('GET', `/admin/users/${u.id}`, { token: staff.SUPER_ADMIN.token });
      const off = await call('POST', `/admin/users/${u.id}/deactivate`, {
        token: staff.SUPER_ADMIN.token,
        headers: { 'If-Match': got.headers.get('etag') },
        body: { expectedVersion: got.json.data.version, reason: 'left the company' },
      });
      assert.equal(off.status, 200, JSON.stringify(off.json));
      const on = await call('POST', `/admin/users/${u.id}/reactivate`, {
        token: staff.SUPER_ADMIN.token,
        headers: { 'If-Match': off.headers.get('etag') },
        body: { expectedVersion: off.json.data.version, reason: 'came back' },
      });
      assert.equal(on.status, 200, JSON.stringify(on.json));
      assert.equal(on.json.data.status, 'ACTIVE');
      assert.equal((await mailsTo(body.email)).length, 1, 'no second e-mail');
    });

    test('the list shows who is waiting and until when; an expired link shows no time', async () => {
      const body = person();
      const u = (await invite(body)).json.data;
      const list = await call('GET', '/admin/users?status=PENDING_ACTIVATION&limit=100', { token: staff.GENERAL_MANAGER.token });
      assert.equal(list.status, 200, JSON.stringify(list.json));
      const row = list.json.items.find((x) => x.id === u.id);
      assert.ok(row, 'the waiting person is listed');
      assert.equal(row.status, 'PENDING_ACTIVATION');
      assert.ok(row.activationExpiresAt);
      assert.ok(list.json.items.every((x) => x.status === 'PENDING_ACTIVATION'));
      await claims().updateMany({ userId: new ObjectId(u.id) }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
      const after = await call('GET', `/admin/users/${u.id}`, { token: staff.SUPER_ADMIN.token });
      assert.equal(after.json.data.status, 'PENDING_ACTIVATION');
      assert.equal(after.json.data.activationExpiresAt, undefined, 'an expired link shows no time');
      assert.equal((await call('GET', '/admin/users?status=PENDING_ACTIVATION', { token: staff.MARKETING.token })).status, 403);
    });

    // Must stay the LAST test of this suite: it judges all the responses before it.
    test('deleting a staff account needs a deactivated account, erases who they were and keeps the history (D-0265)', async () => {
      const body = person({ role: 'MARKETING' });
      const u = (await invite(body)).json.data;
      await claim(body.email, await lastToken(body.email));
      const _id = new ObjectId(u.id);
      const login = await call('POST', '/auth/admin/login', { body: { email: body.email, password: NEW_PASSWORD, deviceName: 'phone' } });
      assert.equal(login.status, 200, JSON.stringify(login.json));
      const remove = (who, id, extra = { reason: 'left the company', confirmed: true }) =>
        call('POST', `/admin/users/${id}/delete`, { token: staff[who].token, body: extra });

      const early = await remove('SUPER_ADMIN', u.id);
      assert.equal(early.status, 409, JSON.stringify(early.json));
      assert.equal(early.json.code, 'STATUS_NOT_ALLOWED');
      const got = await call('GET', `/admin/users/${u.id}`, { token: staff.SUPER_ADMIN.token });
      const off = await call('POST', `/admin/users/${u.id}/deactivate`, {
        token: staff.SUPER_ADMIN.token,
        headers: { 'If-Match': got.headers.get('etag') },
        body: { expectedVersion: got.json.data.version, reason: 'left the company' },
      });
      assert.equal(off.status, 200, JSON.stringify(off.json));
      assert.equal((await remove('GENERAL_MANAGER', u.id)).status, 403, 'only Super Admin deletes');
      assert.equal((await remove('SUPER_ADMIN', u.id, { reason: 'left the company', confirmed: false })).status, 422);
      assert.equal((await remove('SUPER_ADMIN', staff.SUPER_ADMIN.id)).status, 409, 'never the Super Admin account');

      const gone = await remove('SUPER_ADMIN', u.id);
      assert.equal(gone.status, 200, JSON.stringify(gone.json));
      assert.equal(gone.json.data.id, u.id);
      const row = await users().findOne({ _id });
      assert.equal(row.accountStatus, 'DELETED');
      assert.equal(row.fullName, 'Deleted staff account');
      for (const key of ['email', 'emailKey', 'mobile', 'mobileKey']) assert.equal(row[key], undefined, key);
      assert.equal(row.passwordHash, null);
      for (const name of ['authSessions', 'activationClaims', 'mfaFactors'])
        assert.equal(await ctx.db.collection(name).countDocuments({ userId: _id }), 0, name);
      assert.equal(await ctx.db.collection('emailOutbox').countDocuments({ to: body.email }), 0);

      assert.equal((await call('GET', `/admin/users/${u.id}`, { token: staff.SUPER_ADMIN.token })).status, 404);
      const list = await call('GET', '/admin/users?limit=100', { token: staff.SUPER_ADMIN.token });
      assert.ok(!list.json.items.some((x) => x.id === u.id));
      assert.equal((await remove('SUPER_ADMIN', u.id)).status, 404);
      const audit = await ctx.db.collection('auditEvents').findOne({ action: 'user.delete', targetId: u.id });
      assert.equal(audit.reason, 'left the company');
      assert.ok(!JSON.stringify(audit).includes(body.email), 'the event does not keep what was erased');
      const again = await call('POST', '/auth/admin/login', { body: { email: body.email, password: NEW_PASSWORD, deviceName: 'phone' } });
      assert.equal(again.status, 401);
      assert.equal((await invite(body)).status, 201, 'the address and number are free again');
    });

    test('every answer of this suite matched the contract, and no log line holds a password or token', async () => {
      assert.ok(conformance.stats.checked > 60, `only ${conformance.stats.checked} responses were checked`);
      const lines = conformance.violations.map((v) => `${v.method} ${v.route} -> ${v.status} ${v.kind} ${JSON.stringify(v.detail)}`);
      assert.deepEqual(lines, [], `contract drift:\n${lines.join('\n')}`);
      const notImplemented = [...new Set(conformance.tolerated.map((v) => v.operationId))];
      assert.deepEqual(notImplemented, [], `answered 501 NOT_IMPLEMENTED: ${notImplemented.join(', ')}`);
      const logs = logLines.join('\n');
      assert.equal(logs.includes(NEW_PASSWORD), false);
      assert.equal(logs.includes(MANAGER_PASSWORD), false);
      assert.equal(/#token=/.test(logs), false);
    });
  });
});
