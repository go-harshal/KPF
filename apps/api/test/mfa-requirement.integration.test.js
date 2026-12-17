// The two-step verification switch for Assistant Manager and Marketing (PRD 7.2, D-0190) over real HTTP against a real MongoDB replica set:
// switching on and off, what happens to the person's sessions, the audit event and the notice, the refusals, and who is shown the new fields.
// Locally these SKIP when MONGODB_URI is unset. In CI (KPF_REQUIRE_DB=1) a missing database fails instead of skipping.
// EVERY NAME, ADDRESS AND NUMBER BELOW IS SYNTHETIC TEST DATA.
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

describe('two-step verification switch on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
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
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-mfa-requirement' });
    await ensureCollections(ctx.db);
    const env = loadEnv({ NODE_ENV: 'test', TRUST_PROXY_HOPS: '1' });
    const app = buildApp({ env, db: ctx.db, client: ctx.client, version: 'test', responseCheck: conformance.middleware, log });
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
  const factors = () => ctx.db.collection('mfaFactors');
  const idem = () => ({ 'Idempotency-Key': `idem-${rand(10)}` });

  // A management user made the way a finished activation leaves it (ACTIVE, with a password), signed in. Super Admin and General Manager
  // also set up the authenticator, because without it their session can do nothing (PRD 7.2).
  async function signedInManager(role) {
    const u = await makeStaff(role, { mfaRequired: ['SUPER_ADMIN', 'GENERAL_MANAGER'].includes(role) });
    const login = await signIn(u);
    assert.equal(login.resultType, 'AUTHENTICATED');
    if (['SUPER_ADMIN', 'GENERAL_MANAGER'].includes(role)) await setUpAuthenticator(login.session.accessToken);
    return { ...u, token: login.session.accessToken };
  }
  async function makeStaff(role, over = {}) {
    const email = `${role.toLowerCase()}-${rand(4)}@example.test`;
    const doc = {
      principalType: 'MANAGEMENT',
      fullName: `Test Person ${rand(2)}`,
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
      mfaRequired: false,
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...over,
    };
    const { insertedId } = await users().insertOne(doc);
    return { id: String(insertedId), email, fullName: doc.fullName };
  }
  async function signIn(u, password = MANAGER_PASSWORD) {
    const login = await call('POST', '/auth/admin/login', { body: { email: u.email, password, deviceName: 'office pc' } });
    assert.equal(login.status, 200, JSON.stringify(login.json));
    return login.json.data;
  }
  async function setUpAuthenticator(token) {
    const enrol = await call('POST', '/auth/admin/mfa/enrol', { token, body: { factor: 'TOTP' } });
    assert.equal(enrol.status, 200, JSON.stringify(enrol.json));
    const confirm = await call('POST', '/auth/admin/mfa/confirm', {
      token,
      body: { challengeId: enrol.json.data.challengeId, code: totp.totp(enrol.json.data.provisioning.secret, Date.now()) },
    });
    assert.equal(confirm.status, 200, JSON.stringify(confirm.json));
  }
  const requirement = (id, body, { token = staff.SUPER_ADMIN.token, headers = idem() } = {}) =>
    call('POST', `/admin/users/${id}/mfa/requirement`, { token, body, headers });
  const readUser = (id, token = staff.SUPER_ADMIN.token) => call('GET', `/admin/users/${id}`, { token });
  const alive = async (token) => (await call('GET', '/me/sessions', { token })).status;
  const audit = (targetId) => ctx.db.collection('auditEvents').find({ action: 'auth.admin.mfa.requirement.changed', targetId }).toArray();
  async function mailsTo(address) {
    await sendQueuedEmails({ db: ctx.db, transport, limit: 500 });
    return transport.sent.filter((m) => m.to === address);
  }

  describe('switching on', () => {
    test('Super Admin requires it of an Assistant Manager: sessions end, the person must set up an authenticator, one audit event, one notice, replay is safe', async () => {
      const am = await makeStaff('ASSISTANT_MANAGER');
      const before = await signIn(am);
      const oldToken = before.session.accessToken;
      assert.ok(!before.session.activationOnly, 'no rule yet: an ordinary session');
      assert.equal(await alive(oldToken), 200);
      assert.equal((await call('GET', '/admin/users', { token: oldToken })).status, 200);

      const start = await readUser(am.id);
      assert.equal(start.status, 200);
      assert.equal(start.json.data.mfaRequired, false);
      assert.equal(start.json.data.mfaEnrolled, false);
      assert.equal(start.json.data.version, 1);

      const key = `idem-${rand(10)}`;
      const reason = 'Office policy: everyone who sees customer data uses an authenticator';
      const r = await requirement(am.id, { required: true, reason }, { headers: { 'Idempotency-Key': key } });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.data.id, am.id);
      assert.equal(r.json.data.managementRole, 'ASSISTANT_MANAGER');
      assert.equal(r.json.data.mfaRequired, true);
      assert.equal(r.json.data.mfaEnrolled, false);
      assert.equal(r.json.data.version, 2, 'a change is a new version');
      assert.ok(!JSON.stringify(r.json).includes('passwordHash'));

      const doc = await users().findOne({ _id: new ObjectId(am.id) });
      assert.equal(doc.mfaRequired, true);
      assert.equal(doc.authVersion, 2);
      assert.equal(doc.version, 2);
      assert.equal(await alive(oldToken), 401, 'every session made under the old rule ended');

      const events = await audit(am.id);
      assert.equal(events.length, 1);
      assert.equal(events[0].actorUserId, staff.SUPER_ADMIN.id);
      assert.equal(events[0].actorRole, 'SUPER_ADMIN');
      assert.equal(events[0].reason, reason);
      assert.deepEqual(events[0].before, { mfaRequired: false });
      assert.deepEqual(events[0].after, { mfaRequired: true, sessionsEnded: 1 });

      const mails = await mailsTo(am.email);
      assert.equal(mails.length, 1, 'exactly one notice');
      assert.ok(mails[0].subject.includes('two-step verification is now required'));
      assert.ok(mails[0].text.startsWith(`Hello ${am.fullName},`));
      assert.ok(!mails[0].text.includes(reason), 'the reason stays in the audit event');
      const queued = await ctx.db.collection('emailOutbox').findOne({ to: am.email, template: 'mfa_requirement_on' });
      assert.equal(queued.status, 'SENT');
      assert.equal(queued.payload, null, 'the worker removed the name from the queue row once it sent the message');

      // The person signs in with the password and can only set up the authenticator; after that they work normally.
      const next = await signIn(am);
      assert.equal(next.resultType, 'AUTHENTICATED');
      assert.equal(next.session.activationOnly, true);
      assert.equal(next.session.mfaRequired, true);
      const blocked = await call('GET', '/admin/users', { token: next.session.accessToken });
      assert.equal(blocked.status, 403, 'nothing else is open until the authenticator is set up');
      await setUpAuthenticator(next.session.accessToken);
      assert.equal((await call('GET', '/admin/users', { token: next.session.accessToken })).status, 200);
      const after = await readUser(am.id);
      assert.equal(after.json.data.mfaRequired, true);
      assert.equal(after.json.data.mfaEnrolled, true);

      // The same request with the same key replays: one audit event and one notice. Another request with that key is refused.
      const replay = await requirement(am.id, { required: true, reason }, { headers: { 'Idempotency-Key': key } });
      assert.equal(replay.status, 200);
      assert.deepEqual(replay.json.data, r.json.data);
      assert.equal((await audit(am.id)).length, 1);
      assert.equal((await mailsTo(am.email)).length, 1);
      const other = await requirement(am.id, { required: true, reason: 'a different reason' }, { headers: { 'Idempotency-Key': key } });
      assert.equal(other.status, 422);
      assert.equal(other.json.code, 'IDEMPOTENCY_KEY_REUSED');
      assert.equal(logLines.join('\n').includes(reason), false, 'the reason is in no log line');
    });

    test('it works the same for Marketing, and the person already required is left alone when asked again', async () => {
      const mk = await makeStaff('MARKETING');
      const live = await signIn(mk);
      const r = await requirement(mk.id, { required: true, reason: 'Marketing sees customer phone numbers' });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.data.managementRole, 'MARKETING');
      assert.equal(r.json.data.mfaRequired, true);
      assert.equal(await alive(live.session.accessToken), 401);

      // Asked again for the state the person is already in: 200, nothing changes, nothing is sent, nobody is signed out.
      const next = await signIn(mk);
      const again = await requirement(mk.id, { required: true, reason: 'asking a second time' });
      assert.equal(again.status, 200, JSON.stringify(again.json));
      assert.equal(again.json.data.version, 2, 'no new version');
      assert.equal((await audit(mk.id)).length, 1, 'no second audit event');
      assert.equal((await mailsTo(mk.email)).length, 1, 'no second notice');
      assert.equal(await alive(next.session.accessToken), 200, 'the new session was not ended');
      assert.equal((await users().findOne({ _id: new ObjectId(mk.id) })).authVersion, 2);
    });

    test('a person who has not activated yet is simply set up at their first sign-in: no notice, and the activation answer says so', async () => {
      const invited = {
        fullName: `Test Invitee ${rand(2)}`,
        email: `invitee-${rand(4)}@example.test`,
        mobile: `9${String(crypto.randomInt(0, 1e9)).padStart(9, '0')}`,
        role: 'ASSISTANT_MANAGER',
      };
      const create = await call('POST', '/admin/users', { token: staff.SUPER_ADMIN.token, body: invited, headers: idem() });
      assert.equal(create.status, 201, JSON.stringify(create.json));
      const id = create.json.data.id;
      const r = await requirement(id, { required: true, reason: 'Required from the first day' });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.data.status, 'PENDING_ACTIVATION');
      assert.equal(r.json.data.mfaRequired, true);
      assert.ok(r.json.data.activationExpiresAt, 'the link the person already has is still shown');
      const mails = await mailsTo(invited.email);
      assert.equal(mails.length, 1, 'only the invitation, no second message');
      assert.ok(mails[0].subject.includes('set up your management account'));
      const token = /#token=([A-Za-z0-9_-]+)/.exec(mails[0].text)[1];
      const claim = await call('POST', '/auth/admin/activation/claim', {
        body: { email: invited.email, activationToken: token, newPassword: NEW_PASSWORD },
      });
      assert.equal(claim.status, 200, JSON.stringify(claim.json));
      assert.deepEqual(claim.json.data, { activated: true, mfaSetupRequired: true });
      const login = await signIn(invited, NEW_PASSWORD);
      assert.equal(login.session.activationOnly, true);
    });
  });

  describe('switching off', () => {
    test('a person who never set an authenticator up: the rule goes, sessions end, one audit event, one notice, and they sign in normally', async () => {
      const mk = await makeStaff('MARKETING', { mfaRequired: true });
      const stuck = await signIn(mk);
      assert.equal(stuck.session.activationOnly, true, 'required and not set up: an enrolment-only session');
      const r = await requirement(mk.id, { required: false, reason: 'Decided against it for Marketing' });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.data.mfaRequired, false);
      assert.equal(r.json.data.mfaEnrolled, false);
      assert.equal(r.json.data.version, 2);
      assert.equal(await alive(stuck.session.accessToken), 401, 'the enrolment-only session ended');
      const events = await audit(mk.id);
      assert.equal(events.length, 1);
      assert.deepEqual(events[0].before, { mfaRequired: true });
      assert.deepEqual(events[0].after, { mfaRequired: false, sessionsEnded: 1 });
      const mails = await mailsTo(mk.email);
      assert.equal(mails.length, 1);
      assert.ok(mails[0].subject.includes('no longer required'));
      const login = await signIn(mk);
      assert.ok(!login.session.activationOnly, 'an ordinary session again');
      assert.ok(!login.session.mfaRequired, 'and the answer no longer says an authenticator is needed');
    });

    test('while an authenticator is set up it cannot be switched off: reset it first, then the rule can go', async () => {
      const am = await makeStaff('ASSISTANT_MANAGER');
      assert.equal((await requirement(am.id, { required: true, reason: 'Policy for the whole office' })).status, 200);
      const login = await signIn(am);
      await setUpAuthenticator(login.session.accessToken);
      const versionBefore = (await readUser(am.id)).json.data.version;

      const refused = await requirement(am.id, { required: false, reason: 'Trying to switch it off' });
      assert.equal(refused.status, 409);
      assert.equal(refused.json.code, 'MFA_ENROLLED');
      const doc = await users().findOne({ _id: new ObjectId(am.id) });
      assert.equal(doc.mfaRequired, true, 'untouched');
      assert.equal(doc.version, versionBefore);
      assert.equal((await audit(am.id)).length, 1, 'the refusal wrote no event');
      assert.equal(await factors().countDocuments({ userId: doc._id, status: 'ACTIVE' }), 1, 'the authenticator is still there');
      assert.equal(await alive(login.session.accessToken), 200, 'and the person was not signed out');

      const reset = await call('POST', `/admin/users/${am.id}/mfa/reset`, {
        token: staff.SUPER_ADMIN.token,
        body: { reason: 'Phone was replaced' },
        headers: idem(),
      });
      assert.equal(reset.status, 200, JSON.stringify(reset.json));
      const off = await requirement(am.id, { required: false, reason: 'No authenticator any more' });
      assert.equal(off.status, 200, JSON.stringify(off.json));
      assert.equal(off.json.data.mfaRequired, false);
      assert.equal(off.json.data.mfaEnrolled, false);
      assert.equal((await audit(am.id)).length, 2, 'on, then off');
    });

    test('asking for "not required" of someone who is not required changes nothing', async () => {
      const mk = await makeStaff('MARKETING');
      const r = await requirement(mk.id, { required: false, reason: 'Just making sure' });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.data.mfaRequired, false);
      assert.equal(r.json.data.version, 1);
      assert.equal((await audit(mk.id)).length, 0);
      assert.equal((await mailsTo(mk.email)).length, 0);
      assert.equal((await users().findOne({ _id: new ObjectId(mk.id) })).authVersion, 1);
    });
  });

  describe('refusals', () => {
    test('Super Admin and General Manager always use it, in either direction, and are left untouched', async () => {
      for (const who of [staff.SUPER_ADMIN, staff.GENERAL_MANAGER])
        for (const required of [true, false]) {
          const r = await requirement(who.id, { required, reason: 'trying it' });
          assert.equal(r.status, 409, `${who.id} ${required}`);
          assert.equal(r.json.code, 'MFA_ALWAYS_REQUIRED');
        }
      assert.equal(await factors().countDocuments({ userId: new ObjectId(staff.GENERAL_MANAGER.id), status: 'ACTIVE' }), 1);
      assert.equal((await audit(staff.GENERAL_MANAGER.id)).length, 0);
      assert.equal(await alive(staff.SUPER_ADMIN.token), 200, 'Super Admin was not signed out');
    });

    test('a deactivated or suspended account is not changed; an unknown or malformed id is a 404', async () => {
      for (const accountStatus of ['DEACTIVATED', 'SUSPENDED']) {
        const gone = await makeStaff('ASSISTANT_MANAGER', { accountStatus });
        const r = await requirement(gone.id, { required: true, reason: 'not in use' });
        assert.equal(r.status, 409, accountStatus);
        assert.equal(r.json.code, 'ACCOUNT_NOT_IN_USE');
        assert.equal((await users().findOne({ _id: new ObjectId(gone.id) })).mfaRequired, false);
      }
      assert.equal((await requirement(String(new ObjectId()), { required: true, reason: 'no such person' })).status, 404);
      assert.equal((await requirement('not-an-id', { required: true, reason: 'bad id' })).status, 404);
    });

    test('a bad body, a missing key and a missing session are refused before anything changes', async () => {
      const mk = await makeStaff('MARKETING');
      const reasonOk = 'a good enough reason';
      for (const body of [
        {},
        { required: true },
        { reason: reasonOk },
        { required: 'yes', reason: reasonOk },
        { required: true, reason: 'x' },
        { required: true, reason: reasonOk, role: 'SUPER_ADMIN' },
      ]) {
        const r = await requirement(mk.id, body);
        assert.equal(r.status, 422, JSON.stringify(body));
        assert.equal(r.json.code, 'VALIDATION_ERROR');
      }
      const noKey = await requirement(mk.id, { required: true, reason: reasonOk }, { headers: {} });
      assert.equal(noKey.status, 400);
      assert.equal(noKey.json.code, 'IDEMPOTENCY_KEY_REQUIRED');
      assert.equal((await requirement(mk.id, { required: true, reason: reasonOk }, { token: '' })).status, 401);
      assert.equal((await users().findOne({ _id: new ObjectId(mk.id) })).mfaRequired, false, 'nothing changed');
      assert.equal((await audit(mk.id)).length, 0);
    });

    test('only Super Admin may do it: a General Manager, who can edit lower users, cannot change their second-step rule', async () => {
      const mk = await makeStaff('MARKETING');
      for (const role of ['GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING']) {
        const r = await requirement(mk.id, { required: true, reason: 'not mine to change' }, { token: staff[role].token });
        assert.equal(r.status, 403, role);
      }
      assert.equal((await users().findOne({ _id: new ObjectId(mk.id) })).mfaRequired, false);
    });

    test('a recent re-authentication is needed', async () => {
      const mk = await makeStaff('MARKETING');
      await ctx.db
        .collection('authSessions')
        .updateMany({ userId: new ObjectId(staff.SUPER_ADMIN.id) }, { $set: { recentAuthAt: new Date(Date.now() - 3 * HOUR) } });
      try {
        const r = await requirement(mk.id, { required: true, reason: 'stale sign-in' });
        assert.equal(r.status, 403);
        assert.equal(r.json.code, 'STEP_UP_REQUIRED', JSON.stringify(r.json));
        assert.equal((await users().findOne({ _id: new ObjectId(mk.id) })).mfaRequired, false);
      } finally {
        await ctx.db
          .collection('authSessions')
          .updateMany({ userId: new ObjectId(staff.SUPER_ADMIN.id) }, { $set: { recentAuthAt: new Date() } });
      }
    });
  });

  describe('who is shown the new fields', () => {
    test('Super Admin sees them on the list, on one person, and after an edit; nobody else does', async () => {
      const am = await makeStaff('ASSISTANT_MANAGER');
      await requirement(am.id, { required: true, reason: 'for the list check' });

      const forSuper = await call('GET', '/admin/users?role=GENERAL_MANAGER&limit=100', { token: staff.SUPER_ADMIN.token });
      assert.equal(forSuper.status, 200, JSON.stringify(forSuper.json));
      const gm = forSuper.json.items.find((u) => u.id === staff.GENERAL_MANAGER.id);
      assert.equal(gm.mfaRequired, true, 'always for General Manager');
      assert.equal(gm.mfaEnrolled, true);
      const supers = await call('GET', '/admin/users?role=SUPER_ADMIN&limit=100', { token: staff.SUPER_ADMIN.token });
      assert.equal(supers.json.items[0].mfaRequired, true);
      assert.equal(supers.json.items[0].mfaEnrolled, true);
      const one = await readUser(am.id);
      assert.equal(one.json.data.mfaRequired, true);
      assert.equal(one.json.data.mfaEnrolled, false);

      for (const role of ['GENERAL_MANAGER', 'ASSISTANT_MANAGER']) {
        const list = await call('GET', '/admin/users?role=GENERAL_MANAGER&limit=100', { token: staff[role].token });
        assert.equal(list.status, 200, role);
        for (const item of list.json.items) {
          assert.ok(!('mfaRequired' in item) && !('mfaEnrolled' in item), `${role} is not shown the fields`);
        }
        const single = await readUser(am.id, staff[role].token);
        assert.equal(single.status, 200, role);
        assert.ok(!('mfaRequired' in single.json.data) && !('mfaEnrolled' in single.json.data), `${role} is not shown the fields`);
      }
      const me = await call('GET', '/me', { token: staff.SUPER_ADMIN.token });
      assert.equal(me.status, 200);
      assert.ok(!('mfaRequired' in me.json.data) && !('mfaEnrolled' in me.json.data), '/me does not carry them');

      // After an edit by Super Admin the answer still carries them, and the edit leaves the rule alone.
      const etag = one.headers.get('etag');
      const edited = await call('PATCH', `/admin/users/${am.id}`, {
        token: staff.SUPER_ADMIN.token,
        body: { fullName: 'Renamed Test Person' },
        headers: { 'If-Match': etag },
      });
      assert.equal(edited.status, 200, JSON.stringify(edited.json));
      assert.equal(edited.json.data.mfaRequired, true);
      assert.equal(edited.json.data.mfaEnrolled, false);
      // The same edit by a General Manager answers without them.
      const byGm = await call('PATCH', `/admin/users/${am.id}`, {
        token: staff.GENERAL_MANAGER.token,
        body: { fullName: 'Renamed Again Person' },
        headers: { 'If-Match': edited.headers.get('etag') },
      });
      assert.equal(byGm.status, 200, JSON.stringify(byGm.json));
      assert.ok(!('mfaRequired' in byGm.json.data) && !('mfaEnrolled' in byGm.json.data));
      assert.equal((await users().findOne({ _id: new ObjectId(am.id) })).mfaRequired, true, 'an edit never changes the rule');
    });
  });
});
