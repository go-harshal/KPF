// Restrictions on one staff member (D-0268) over real HTTP against a real MongoDB replica set: restrict, view only, lift, and who may
// change what. Skips locally when MONGODB_URI is unset; in CI a missing database fails instead. All data below is synthetic.
import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { once } from 'node:events';
import { totp } from '@kpf/shared';
import { loadEnv } from '../src/config/env.js';
import { connect } from '../src/db/client.js';
import { ensureCollections } from '../src/db/indexes.js';
import { buildApp } from '../src/compose.js';
import { createConformanceMiddleware } from '../src/http/response-conformance.js';
import { createLogger } from '../src/logging/logger.js';
import { hashPassword } from '../src/security/passwords.js';

const URI = process.env.MONGODB_URI;
if (process.env.KPF_REQUIRE_DB === '1' && !URI) {
  test('MongoDB integration tests must not be skipped in CI', () => assert.fail('KPF_REQUIRE_DB=1 but MONGODB_URI is not set'));
}
const MANAGER_PASSWORD = 'general manager pass 4455';

describe('restrictions on a staff member on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
  let ctx;
  let dbName;
  let server;
  let base;
  let ipCounter = 10;
  const conformance = createConformanceMiddleware();
  const staff = {};
  const logLines = [];
  const log = createLogger({ write: (line) => logLines.push(line), service: 'kpf-test' });

  before(async () => {
    assert.notEqual(process.env.NODE_ENV, 'production', 'never run integration tests against production');
    dbName = `kpf_test_${crypto.randomBytes(6).toString('hex')}`;
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-restrictions' });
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

  const save = (by, userId, restrictions, expectedVersion, reason = 'Changed duties this month') =>
    call('PUT', `/admin/users/${userId}/permissions`, { token: staff[by].token, body: { restrictions, reason, expectedVersion } });
  const read = (by, userId) => call('GET', `/admin/users/${userId}/permissions`, { token: staff[by].token });
  const as = (role, p, method = 'GET', body) => call(method, p, { token: staff[role].token, body });

  test('a restriction takes access away at once, shows on /me, and lifting it gives the role back (D-0268)', async () => {
    const id = staff.ASSISTANT_MANAGER.id;
    assert.equal((await as('ASSISTANT_MANAGER', '/admin/customers')).status, 200);
    const first = await read('SUPER_ADMIN', id);
    assert.equal(first.status, 200, JSON.stringify(first.json));
    assert.equal(first.json.data.version, 0);
    assert.ok(first.json.data.areas.some((a) => a.area === 'endUsers' && a.changes === false && a.locked === false));

    const done = await save('SUPER_ADMIN', id, [{ area: 'endUsers', access: 'NONE' }], 0);
    assert.equal(done.status, 200, JSON.stringify(done.json));
    assert.deepEqual(done.json.data.restrictions, [{ area: 'endUsers', access: 'NONE', setByRole: 'SUPER_ADMIN' }]);
    assert.equal((await as('ASSISTANT_MANAGER', '/admin/customers')).status, 403, 'the same session, next request');
    assert.equal((await as('ASSISTANT_MANAGER', '/admin/tickets')).status, 200, 'other areas are untouched');
    assert.deepEqual((await as('ASSISTANT_MANAGER', '/me')).json.data.restrictions, [{ area: 'endUsers', access: 'NONE' }]);

    assert.equal((await save('SUPER_ADMIN', id, [], 0)).status, 412, 'stale version');
    assert.equal((await save('SUPER_ADMIN', id, [], 1)).status, 200);
    assert.equal((await as('ASSISTANT_MANAGER', '/admin/customers')).status, 200);
    assert.equal((await as('ASSISTANT_MANAGER', '/me')).json.data.restrictions, undefined);

    const events = await ctx.db.collection('auditEvents').find({ action: 'user.permissions_changed', targetId: id }).toArray();
    assert.equal(events.length, 2);
    assert.equal(events[0].reason, 'Changed duties this month');
  });

  test('view only keeps viewing and stops changes (D-0268)', async () => {
    const id = staff.GENERAL_MANAGER.id;
    assert.equal((await save('SUPER_ADMIN', id, [{ area: 'catalogue', access: 'VIEW_ONLY' }], 0)).status, 200);
    assert.equal((await as('GENERAL_MANAGER', '/admin/catalogue/products')).status, 200);
    const made = await as('GENERAL_MANAGER', '/admin/catalogue/categories', 'POST', { name: { en: 'Eggs', hi: 'अंडे' } });
    assert.equal(made.status, 403, JSON.stringify(made.json));
    assert.equal(made.json.code, 'EXPLICIT_DENY');
  });

  test('a restricted area also leaves the dashboard (D-0268)', async () => {
    const id = staff.MARKETING.id;
    const ids = async () => (await as('MARKETING', '/admin/dashboard')).json.data.widgets.map((w) => w.id);
    assert.ok((await ids()).includes('orders_placed'));
    assert.equal((await save('SUPER_ADMIN', id, [{ area: 'orders', access: 'NONE' }], 0)).status, 200);
    assert.equal((await ids()).includes('orders_placed'), false);
    assert.deepEqual((await as('MARKETING', '/admin/dashboard/trend')).json.data.points, []);
    assert.deepEqual((await as('MARKETING', '/admin/dashboard/action-queue')).json.data.items, []);
    assert.equal((await save('SUPER_ADMIN', id, [], 1)).status, 200);
  });

  test('who may change what: a General Manager stays below, never lifts the Super Admin, never gives what it lacks (D-0268)', async () => {
    const am = staff.ASSISTANT_MANAGER.id;
    const gm = 'GENERAL_MANAGER';
    let v = (await read('SUPER_ADMIN', am)).json.data.version;
    assert.equal((await save('SUPER_ADMIN', am, [{ area: 'tickets', access: 'NONE' }], v)).status, 200);
    v += 1;
    // the General Manager is restricted to view only in the catalogue (previous test)
    const seen = (await read(gm, am)).json.data;
    assert.equal(seen.areas.find((a) => a.area === 'tickets').locked, true);
    assert.equal(seen.areas.find((a) => a.area === 'catalogue').locked, true);
    assert.equal((await save(gm, am, [], v)).json.code, 'SET_BY_SUPER_ADMIN');
    const mine = await save(
      gm,
      am,
      [
        { area: 'tickets', access: 'NONE' },
        { area: 'catalogue', access: 'NONE' },
      ],
      v,
    );
    assert.equal(mine.json.code, 'AREA_RESTRICTED_FOR_YOU');
    const ok = await save(
      gm,
      am,
      [
        { area: 'tickets', access: 'NONE' },
        { area: 'reports', access: 'NONE' },
      ],
      v,
    );
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.deepEqual(ok.json.data.restrictions.map((r) => [r.area, r.setByRole]).sort(), [
      ['reports', 'GENERAL_MANAGER'],
      ['tickets', 'SUPER_ADMIN'],
    ]);

    assert.equal((await save(gm, staff.SUPER_ADMIN.id, [], 0)).status, 403, 'above');
    assert.equal((await save(gm, staff.GENERAL_MANAGER.id, [], 1)).status, 403, 'same level, and own account');
    assert.equal((await save('SUPER_ADMIN', staff.SUPER_ADMIN.id, [], 0)).status, 409, 'own account');
    for (const role of ['ASSISTANT_MANAGER', 'MARKETING']) assert.equal((await save(role, staff.MARKETING.id, [], 0)).status, 403, role);

    const mk = staff.MARKETING.id;
    assert.equal((await save('SUPER_ADMIN', mk, [{ area: 'catalogue', access: 'NONE' }], 2)).status, 422, 'the role has no catalogue');
    assert.equal((await save('SUPER_ADMIN', am, [{ area: 'endUsers', access: 'VIEW_ONLY' }], v + 1)).status, 422, 'already view only');
    assert.equal((await read('SUPER_ADMIN', '0123456789abcdef01234567')).status, 404);
  });

  test('every response above matched the contract', () => {
    const lines = conformance.violations.map((x) => `${x.method} ${x.route} -> ${x.status} ${x.kind} ${JSON.stringify(x.detail)}`);
    assert.deepEqual(lines, [], `contract drift:\n${lines.join('\n')}`);
  });
});
