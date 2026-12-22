// Audit log reads (D-0120) over real HTTP against the composed app and a real MongoDB replica set.
// Locally these SKIP when MONGODB_URI is unset. In CI (KPF_REQUIRE_DB=1) a missing database fails instead of skipping.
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
import { appendAuditEvent } from '../src/db/audit.js';
import { maskIp, toAuditEventResource } from '../src/services/audit-read-service.js';

const URI = process.env.MONGODB_URI;
if (process.env.KPF_REQUIRE_DB === '1' && !URI) {
  test('MongoDB integration tests must not be skipped in CI', () => assert.fail('KPF_REQUIRE_DB=1 but MONGODB_URI is not set'));
}

const MANAGER_PASSWORD = 'general manager pass 4455';

describe('audit log reads on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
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
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-audit' });
    await ensureCollections(ctx.db);
    env = loadEnv({ NODE_ENV: 'test', TRUST_PROXY_HOPS: '1' });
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
  const T = () => staff.SUPER_ADMIN.token;
  const rand = (n) => crypto.randomBytes(n).toString('hex');
  const users = () => ctx.db.collection('users');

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

  const as = (role) => staff[role].token;
  const seed = (over = {}) =>
    appendAuditEvent(ctx.db, {
      actorUserId: 'actor-seed-1',
      actorRole: 'GENERAL_MANAGER',
      actorName: 'Seed Manager',
      action: 'SEED_ACTION',
      module: 'seedmodule',
      targetType: 'thing',
      targetId: 'thing-1',
      before: { price: 100, nested: { b: 2, a: 1 } },
      after: { price: 120, nested: { a: 1, b: 2 } },
      ip: '203.0.113.77',
      deviceId: 'device-secret-id',
      requestId: `req-${rand(4)}`,
      reason: 'because',
      ...over,
    });

  test('masking: an IPv4 address loses its last part, IPv6 keeps its start, junk is dropped', () => {
    assert.equal(maskIp('203.0.113.77'), '203.0.113.x');
    assert.equal(maskIp('2001:db8:85a3:0:0:8a2e:370:7334'), '2001:db8:85a3::x');
    assert.equal(maskIp('not an ip'), undefined);
    assert.equal(maskIp(null), undefined);
  });

  test('a stored event is shown as hashes, a masked address and a device hash, never the stored values', () => {
    const r = toAuditEventResource({
      eventId: 'e1',
      actorUserId: null,
      actorRole: 'SYSTEM',
      action: 'A',
      module: 'm',
      targetId: 't',
      before: { b: 2, a: 1 },
      after: { a: 1, b: 2 },
      ip: '10.1.2.3',
      deviceId: 'dev',
      requestId: 'r',
      createdAt: new Date(0),
    });
    assert.equal(r.actor.id, 'system');
    assert.equal(r.actor.role, undefined);
    assert.equal(r.oldValueHash, r.newValueHash, 'key order does not change the hash');
    assert.match(r.oldValueHash, /^[0-9a-f]{64}$/);
    assert.equal(r.ipAddressMasked, '10.1.2.x');
    assert.ok(!JSON.stringify(r).includes('"dev"') && !JSON.stringify(r).includes('10.1.2.3'));
  });

  test('who may read: Super Admin, General Manager and Assistant Manager; Marketing and anonymous may not', async () => {
    for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER'])
      assert.equal((await call('GET', '/admin/audit-events', { token: as(role) })).status, 200, role);
    assert.equal((await call('GET', '/admin/audit-events', { token: as('MARKETING') })).status, 403);
    assert.equal((await call('GET', '/admin/audit-events')).status, 401);
    assert.equal((await call('GET', '/admin/audit-events/x', { token: as('MARKETING') })).status, 403);
  });

  test('a read shows hashes only, filters by module, action, actor and time, and pages newest first', async () => {
    for (let i = 0; i < 5; i += 1) await seed({ action: i % 2 ? 'SEED_ODD' : 'SEED_EVEN' });
    const all = await call('GET', '/admin/audit-events?module=seedmodule&limit=2', { token: as('ASSISTANT_MANAGER') });
    assert.equal(all.status, 200, JSON.stringify(all.json));
    assert.equal(all.json.items.length, 2);
    assert.ok(all.json.nextCursor);
    const first = all.json.items[0];
    assert.equal(first.ipAddressMasked, '203.0.113.x');
    assert.match(first.oldValueHash, /^[0-9a-f]{64}$/);
    assert.notEqual(first.oldValueHash, first.newValueHash);
    const text = JSON.stringify(all.json);
    for (const leak of ['203.0.113.77', 'device-secret-id', '"price"']) assert.ok(!text.includes(leak), leak);
    const seen = new Set(all.json.items.map((e) => e.id));
    let cursor = all.json.nextCursor;
    while (cursor) {
      const next = await call('GET', `/admin/audit-events?module=seedmodule&limit=2&cursor=${cursor}`, { token: T() });
      for (const e of next.json.items) {
        assert.ok(!seen.has(e.id), 'no event twice');
        seen.add(e.id);
      }
      cursor = next.json.nextCursor;
    }
    assert.equal(seen.size, 5);
    const odd = await call('GET', '/admin/audit-events?module=seedmodule&action=SEED_ODD', { token: T() });
    assert.equal(odd.json.items.length, 2);
    const mine = await call('GET', '/admin/audit-events?actorId=nobody-at-all', { token: T() });
    assert.equal(mine.json.items.length, 0);
    const future = new Date(Date.now() + 3600_000).toISOString();
    assert.equal(
      (await call('GET', `/admin/audit-events?module=seedmodule&from=${encodeURIComponent(future)}`, { token: T() })).json.items.length,
      0,
    );
    const one = await call('GET', `/admin/audit-events/${first.id}`, { token: as('GENERAL_MANAGER') });
    assert.equal(one.status, 200);
    assert.equal(one.json.data.id, first.id);
    assert.equal((await call('GET', '/admin/audit-events/does-not-exist', { token: T() })).status, 404);
  });

  test('reading the log is itself logged, with who and what was asked; a refused or empty-handed read is not', async () => {
    await seed({ action: 'SEED_VIEWED' });
    const views = () => ctx.db.collection('auditEvents').find({ action: 'AUDIT_LOG_VIEWED' }).sort({ createdAt: -1, _id: -1 }).toArray();
    const before = (await views()).length;
    assert.equal((await call('GET', '/admin/audit-events', { token: as('MARKETING') })).status, 403);
    assert.equal((await call('GET', '/admin/audit-events/does-not-exist', { token: T() })).status, 404);
    assert.equal((await views()).length, before);
    const list = await call('GET', '/admin/audit-events?module=seedmodule', { token: as('ASSISTANT_MANAGER') });
    assert.equal(list.status, 200);
    const [searched] = await views();
    assert.equal(searched.actorRole, 'ASSISTANT_MANAGER');
    assert.equal(searched.targetId, 'search');
    const one = list.json.items[0];
    assert.equal((await call('GET', `/admin/audit-events/${one.id}`, { token: T() })).status, 200);
    const after = await views();
    assert.equal(after.length, before + 2);
    assert.ok(after.some((v) => v.targetId === one.id && v.actorRole === 'SUPER_ADMIN'));
  });

  test('each entry carries the staff username and the browser or app, without the caller passing them', async () => {
    const ua = 'KPF-Test-Browser/1.0 (office)';
    const list = await call('GET', '/admin/audit-events?module=seedmodule', { token: T(), headers: { 'User-Agent': ua } });
    assert.equal(list.status, 200);
    const logged = await ctx.db
      .collection('auditEvents')
      .find({ action: 'AUDIT_LOG_VIEWED', actorRole: 'SUPER_ADMIN' })
      .sort({ createdAt: -1, _id: -1 })
      .limit(1)
      .next();
    assert.equal(logged.actorUsername, staff.SUPER_ADMIN.email);
    assert.equal(logged.userAgent, ua);
    const shown = await call('GET', `/admin/audit-events/${logged.eventId}`, { token: T() });
    assert.equal(shown.json.data.actorUsername, staff.SUPER_ADMIN.email);
    assert.equal(shown.json.data.application, ua);
  });

  test('a customer username is not copied into the log, and a worker entry has no browser', async () => {
    for (const over of [
      // A real account with an email: the role alone decides that it is not copied.
      { actorUserId: staff.SUPER_ADMIN.id, actorRole: 'CUSTOMER' },
      { actorUserId: null, actorRole: 'SYSTEM', actorName: null },
    ]) {
      const stored = await ctx.db.collection('auditEvents').findOne({ eventId: await seed(over) });
      assert.equal(stored.actorUsername, null);
      assert.equal(stored.userAgent, null);
    }
  });

  test('bad filters are refused, and no write operation exists for the log', async () => {
    assert.equal((await call('GET', '/admin/audit-events?from=yesterday', { token: T() })).status, 422);
    assert.equal((await call('GET', '/admin/audit-events?cursor=zzz', { token: T() })).status, 400);
    assert.equal((await call('GET', '/admin/audit-events?from=2030-01-02&to=2030-01-01', { token: T() })).status, 422);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'])
      assert.ok([404, 405].includes((await call(method, '/admin/audit-events', { token: T(), body: {} })).status), method);
  });
});
