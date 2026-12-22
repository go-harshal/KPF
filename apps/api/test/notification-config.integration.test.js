// Notification templates, routing and providers (D-0184) over real HTTP against a real MongoDB replica set.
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
import { hashPassword } from '../src/security/passwords.js';
import { createInAppNotifier } from '../src/notifications/in-app-notifier.js';
import { indexTemplates, routingBody, starterPlan } from '../../web/lib/notify-rules.js';

const URI = process.env.MONGODB_URI;
if (process.env.KPF_REQUIRE_DB === '1' && !URI) {
  test('MongoDB integration tests must not be skipped in CI', () => assert.fail('KPF_REQUIRE_DB=1 but MONGODB_URI is not set'));
}

const MANAGER_PASSWORD = 'general manager pass 4455';

describe('notification configuration on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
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
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-notifycfg' });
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
  const T = () => as('SUPER_ADMIN');
  const slot = (key, channel, language) => `/admin/notification-templates/${key}/${channel}/${language}`;
  const save = (key, channel, language, body, token = T()) => call('PUT', slot(key, channel, language), { token, body });
  const publish = (key, channel, language, expectedVersion, token = T()) =>
    call('POST', `${slot(key, channel, language)}/publish`, { token, body: { expectedVersion } });

  test('only the Super Admin may read or change the configuration; nobody else, and nobody signed out', async () => {
    for (const role of ['GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING']) {
      assert.equal((await call('GET', '/admin/notification-routing', { token: as(role) })).status, 403, role);
      assert.equal((await save('ORDER_PLACED', 'IN_APP', 'en', { body: 'x', expectedVersion: 0 }, as(role))).status, 403, role);
    }
    assert.equal((await call('GET', '/admin/notification-templates')).status, 401);
    assert.equal((await call('GET', '/admin/notification-templates', { token: T() })).status, 200);
  });

  test('a template is saved as a draft, edited by version, published, and a stale change is refused', async () => {
    const first = await save('ORDER_PLACED', 'IN_APP', 'en', {
      subject: 'Order {{orderNumber}}',
      body: 'Hi {{customerName}}, we have your order.',
      expectedVersion: 0,
    });
    assert.equal(first.status, 200, JSON.stringify(first.json));
    assert.equal(first.json.data.status, 'DRAFT');
    assert.equal(first.json.data.version, 1);
    assert.deepEqual(first.json.data.placeholders, ['customerName', 'orderNumber']);
    // saving again as a new one is refused: it already exists
    assert.equal((await save('ORDER_PLACED', 'IN_APP', 'en', { body: 'again', expectedVersion: 0 })).status, 412);
    const edited = await save('ORDER_PLACED', 'IN_APP', 'en', { body: 'Hi {{customerName}}.', expectedVersion: 1 });
    assert.equal(edited.json.data.version, 2);
    assert.equal(edited.json.data.subject, undefined, 'a subject left out is removed');
    assert.equal((await publish('ORDER_PLACED', 'IN_APP', 'en', 1)).status, 412, 'stale version');
    const live = await publish('ORDER_PLACED', 'IN_APP', 'en', 2);
    assert.equal(live.status, 200, JSON.stringify(live.json));
    assert.equal(live.json.data.status, 'PUBLISHED');
    assert.equal(live.json.data.version, 3);
    const after = await save('ORDER_PLACED', 'IN_APP', 'en', { body: 'Changed {{customerName}}.', expectedVersion: 3 });
    assert.equal(after.json.data.status, 'DRAFT');
    const row = await ctx.db.collection('notificationTemplates').findOne({ key: 'ORDER_PLACED', channel: 'IN_APP', language: 'en' });
    assert.equal(row.publishedSnapshot.body, 'Hi {{customerName}}.', 'what is sent stays the published text while a new draft is written');
    const list = await call('GET', '/admin/notification-templates', { token: T() });
    assert.ok(list.json.items.some((t) => t.key === 'ORDER_PLACED' && t.language === 'en'));
  });

  test('texts that break the rules are refused with the reason', async () => {
    const msg = (r) => r.json.errors?.[0]?.message ?? r.json.meta?.errors?.[0]?.message;
    const bad = await save('ORDER_PLACED', 'PUSH', 'en', { body: 'Pay {{amount}}', expectedVersion: 0 });
    assert.equal(bad.status, 422);
    assert.equal(msg(bad), 'PLACEHOLDER_NOT_ALLOWED:amount');
    assert.equal(msg(await save('ORDER_PLACED', 'PUSH', 'en', { body: '   ', expectedVersion: 0 })), 'BODY_REQUIRED');
    assert.equal(msg(await save('ORDER_PLACED', 'EMAIL', 'en', { body: 'Hello', expectedVersion: 0 })), 'SUBJECT_REQUIRED_FOR_EMAIL');
    assert.equal((await save('NOPE', 'PUSH', 'en', { body: 'x', expectedVersion: 0 })).status, 404);
    assert.equal((await save('ORDER_PLACED', 'SMS', 'en', { body: 'x', expectedVersion: 0 })).status, 404);
    assert.equal((await save('ORDER_PLACED', 'PUSH', 'fr', { body: 'x', expectedVersion: 0 })).status, 404);
    assert.equal((await publish('ORDER_PLACED', 'PUSH', 'hi', 1)).status, 404, 'nothing saved to publish');
  });

  test('routing starts with every event off; it cannot be switched on until the text is published in both languages; saves are audited', async () => {
    const start = await call('GET', '/admin/notification-routing', { token: T() });
    assert.equal(start.status, 200);
    assert.equal(start.json.data.version, 1);
    assert.ok(start.json.data.routes.length >= 18 && start.json.data.routes.every((r) => r.enabled === false && r.channels.length === 0));
    const on = { routes: [{ event: 'ACCOUNT_APPROVED', channels: ['IN_APP'], enabled: true }], expectedVersion: 1 };
    const refused = await call('PUT', '/admin/notification-routing', { token: T(), body: on });
    assert.equal(refused.status, 409, JSON.stringify(refused.json));
    assert.equal(refused.json.code, 'TEMPLATE_NOT_PUBLISHED');
    for (const language of ['en', 'hi']) {
      const s = await save('ACCOUNT_APPROVED', 'IN_APP', language, { body: 'Hello {{customerName}}', expectedVersion: 0 });
      assert.equal((await publish('ACCOUNT_APPROVED', 'IN_APP', language, s.json.data.version)).status, 200);
    }
    const ok = await call('PUT', '/admin/notification-routing', { token: T(), body: on });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal(ok.json.data.version, 2);
    assert.deepEqual(
      ok.json.data.routes.find((r) => r.event === 'ACCOUNT_APPROVED'),
      { event: 'ACCOUNT_APPROVED', channels: ['IN_APP'], enabled: true },
    );
    assert.equal(
      (await call('PUT', '/admin/notification-routing', { token: T(), body: { ...on, expectedVersion: 1 } })).status,
      412,
      'stale',
    );
    for (const routes of [
      [{ event: 'NOPE', channels: [], enabled: false }],
      [{ event: 'ORDER_PLACED', channels: ['SMS'], enabled: false }],
      [{ event: 'ORDER_PLACED', channels: [], enabled: true }],
      [
        { event: 'ORDER_PLACED', channels: [], enabled: false },
        { event: 'ORDER_PLACED', channels: [], enabled: false },
      ],
    ])
      assert.equal(
        (await call('PUT', '/admin/notification-routing', { token: T(), body: { routes, expectedVersion: 2 } })).status,
        422,
        JSON.stringify(routes),
      );
    const audits = await ctx.db.collection('auditEvents').find({ module: 'notifications' }).toArray();
    for (const a of ['NOTIFICATION_TEMPLATE_SAVED', 'NOTIFICATION_TEMPLATE_PUBLISHED', 'NOTIFICATION_ROUTING_CHANGED'])
      assert.ok(
        audits.some((x) => x.action === a),
        a,
      );
  });

  test('providers hold only non-secret settings and cannot be switched on while the credentials cannot be confirmed', async () => {
    const list = await call('GET', '/admin/notification-providers', { token: T() });
    assert.deepEqual(
      list.json.items.map((p) => [p.channel, p.enabled]),
      [
        ['PUSH', false],
        ['EMAIL', false],
      ],
    );
    const off = await call('PUT', '/admin/notification-providers/EMAIL', {
      token: T(),
      body: { enabled: false, senderIdRef: 'farm-mail', expectedVersion: 0 },
    });
    assert.equal(off.status, 200, JSON.stringify(off.json));
    assert.equal(off.json.data.senderIdRef, 'farm-mail');
    assert.equal(off.json.data.version, 1);
    const on = await call('PUT', '/admin/notification-providers/EMAIL', {
      token: T(),
      body: { enabled: true, senderIdRef: 'farm-mail', expectedVersion: 1 },
    });
    assert.equal(on.status, 409);
    assert.equal(on.json.code, 'PROVIDER_CREDENTIALS_NOT_CONFIGURED');
    const noSender = await call('PUT', '/admin/notification-providers/PUSH', { token: T(), body: { enabled: true, expectedVersion: 0 } });
    assert.equal(noSender.status, 422);
    assert.equal(
      (await call('PUT', '/admin/notification-providers/EMAIL', { token: T(), body: { enabled: false, expectedVersion: 0 } })).status,
      412,
    );
    assert.equal(
      (await call('PUT', '/admin/notification-providers/SMS', { token: T(), body: { enabled: false, expectedVersion: 0 } })).status,
      404,
    );
    assert.equal(
      (
        await call('PUT', '/admin/notification-providers/EMAIL', {
          token: T(),
          body: { enabled: false, senderIdRef: 'x y', expectedVersion: 1 },
        })
      ).status,
      422,
      'spaces are not allowed in a sender reference',
    );
    assert.equal(
      (
        await call('PUT', '/admin/notification-providers/EMAIL', {
          token: as('GENERAL_MANAGER'),
          body: { enabled: false, expectedVersion: 1 },
        })
      ).status,
      403,
    );
  });

  // The portal's one-step switch-on (D-0296), replayed against the server: every suggested text is accepted and notices then arrive.
  test('the suggested wording for every event is accepted, published and switched on, and a notice is then written', async () => {
    await ctx.db.collection('notificationTemplates').deleteMany({});
    await ctx.db.collection('notificationConfig').deleteMany({});
    const routing = (await call('GET', '/admin/notification-routing', { token: T() })).json.data;
    const plan = starterPlan(indexTemplates([]), routing.routes);
    assert.equal(plan.switchedOn, routing.routes.length, 'the portal knows every event the server does');
    for (const w of plan.writes) {
      const kept = await save(w.event, 'IN_APP', w.language, {
        ...(w.subject ? { subject: w.subject } : {}),
        body: w.body,
        expectedVersion: 0,
      });
      assert.equal(kept.status, 200, `${w.event} ${w.language} ${JSON.stringify(kept.json)}`);
      assert.equal((await publish(w.event, 'IN_APP', w.language, kept.json.data.version)).status, 200, `${w.event} ${w.language}`);
    }
    const on = await call('PUT', '/admin/notification-routing', { token: T(), body: routingBody(plan.routes, routing.version) });
    assert.equal(on.status, 200, JSON.stringify(on.json));
    const insertedId = new ObjectId();
    const notifier = createInAppNotifier({ db: ctx.db });
    assert.deepEqual(await notifier.account('ACCOUNT_APPROVED', String(insertedId), { version: 1 }), { written: true });
    const notice = await ctx.db.collection('notifications').findOne({ customerUserId: insertedId });
    assert.ok(notice.title.en && notice.title.hi && notice.body.en && notice.body.hi);
    assert.ok(!JSON.stringify([notice.title, notice.body]).includes('{{'), 'no detail is left unfilled');
  });
});
