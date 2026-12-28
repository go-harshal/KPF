// Access control over every operation at once (CLAUDE.md security baseline: deny by default, no object-level bypass), against the
// composed app and a real MongoDB replica set.
//   1. Every operation in the authorisation map is called by a stranger, by customers and by each staff role, with made-up ids.
//   2. Every operation on a record that belongs to one customer is called by another customer with that record's real id.
// Locally this SKIPS when MONGODB_URI is unset. In CI (KPF_REQUIRE_DB=1) a missing database fails instead of skipping.
import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import crypto from 'node:crypto';
import { ObjectId } from 'mongodb';
import { authz, totp } from '@kpf/shared';
import { loadEnv } from '../src/config/env.js';
import { connect } from '../src/db/client.js';
import { ensureCollections } from '../src/db/indexes.js';
import { buildApp } from '../src/compose.js';
import { createLogger } from '../src/logging/logger.js';
import { hashPassword } from '../src/security/passwords.js';

const URI = process.env.MONGODB_URI;
if (process.env.KPF_REQUIRE_DB === '1' && !URI) {
  test('MongoDB integration tests must not be skipped in CI', () => assert.fail('KPF_REQUIRE_DB=1 but MONGODB_URI is not set'));
}

const PASSWORD = 'access sweep password 7788';
const ROLES = ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING'];
// These would end the session the sweep is signed in with; they are called only without one.
const ENDS_SESSION = new Set(['post_auth_logout', 'post_auth_logout_all']);
const OPERATIONS = Object.entries(authz.OPERATIONS);
const contract = JSON.parse(
  readFileSync(new URL('../../../03_api_contract/KPF_OpenAPI_3.1.1_Complete_Contract_v1.1.json', import.meta.url), 'utf8'),
);
const declared = (op) => contract.paths[op.p]?.[op.m.toLowerCase()];
const PARAMS = { '{key}': 'terms', '{channel}': 'email', '{language}': 'en' };
const concrete = (path, id) => path.replace(/\{[^}]+\}/g, (name) => PARAMS[name] ?? id);

describe('access control over every operation', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
  let ctx;
  let dbName;
  let server;
  let base;
  let ipCounter = 10;
  const actors = {};
  const logLines = [];
  const log = createLogger({ write: (line) => logLines.push(line), service: 'kpf-test' });

  async function call(method, path, token) {
    const hasBody = method !== 'GET' && method !== 'DELETE';
    const res = await fetch(base + path, {
      method,
      headers: {
        'X-Forwarded-For': `10.9.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`,
        'Idempotency-Key': `sweep-${crypto.randomBytes(10).toString('hex')}`,
        'If-Match': '"1"',
        ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: hasBody ? '{}' : undefined,
    });
    await res.arrayBuffer();
    return res.status;
  }
  const post = async (path, body, token) => {
    const res = await fetch(base + path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-For': `10.8.0.${(ipCounter++ % 250) + 1}`,
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
    return { status: res.status, json: await res.json() };
  };

  async function makeUser(fields) {
    const email = `sweep-${crypto.randomBytes(5).toString('hex')}@example.test`;
    const now = new Date();
    const _id = new ObjectId();
    await ctx.db.collection('users').insertOne({
      _id,
      fullName: 'Sweep',
      email,
      emailKey: email,
      emailVerifiedAt: now,
      passwordHash: await hashPassword(PASSWORD),
      accountStatus: 'ACTIVE',
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: null,
      authVersion: 1,
      createdAt: now,
      updatedAt: now,
      ...fields,
    });
    return { _id, email };
  }
  async function customer(accountStatus) {
    const { _id, email } = await makeUser({ principalType: 'CUSTOMER', accountStatus });
    const login = await post('/auth/login', { identifier: email, password: PASSWORD, deviceName: 'phone' });
    assert.equal(login.status, 200, `${accountStatus}: ${JSON.stringify(login.json)}`);
    return { userId: _id, token: login.json.data.accessToken };
  }
  async function staffMember(role) {
    const { email } = await makeUser({ principalType: 'MANAGEMENT', managementRole: role, mfaRequired: true });
    const login = await post('/auth/admin/login', { email, password: PASSWORD, deviceName: 'office pc' });
    assert.equal(login.status, 200, JSON.stringify(login.json));
    const token = login.json.data.session.accessToken;
    const enrol = await post('/auth/admin/mfa/enrol', { factor: 'TOTP' }, token);
    const code = totp.totp(enrol.json.data.provisioning.secret, Date.now());
    const confirm = await post('/auth/admin/mfa/confirm', { challengeId: enrol.json.data.challengeId, code }, token);
    assert.equal(confirm.status, 200, JSON.stringify(confirm.json));
    return { token };
  }

  before(async () => {
    assert.notEqual(process.env.NODE_ENV, 'production', 'never run integration tests against production');
    dbName = `kpf_test_${crypto.randomBytes(6).toString('hex')}`;
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-sweep' });
    await ensureCollections(ctx.db);
    const env = loadEnv({ NODE_ENV: 'test', TRUST_PROXY_HOPS: '1' });
    server = buildApp({ env, db: ctx.db, client: ctx.client, version: 'test', log }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}/api/v1`;
    for (const role of ROLES) actors[role] = await staffMember(role);
    actors.active = await customer('ACTIVE');
    actors.other = await customer('ACTIVE');
    actors.pending = await customer('PENDING_APPROVAL');
    actors.suspended = await customer('SUSPENDED');
  });
  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    if (!ctx) return;
    if (dbName.startsWith('kpf_test_')) await ctx.db.dropDatabase();
    await ctx.close();
  });

  /** Calls every operation as one actor; `refused(op)` names the statuses that are right where this actor must be turned away. */
  async function sweep(token, refused, { skip = new Set() } = {}) {
    const wrong = [];
    let turnedAway = 0;
    for (const [id, op] of OPERATIONS) {
      if (skip.has(id) || !declared(op)) continue;
      const status = await call(op.m, concrete(op.p, String(new ObjectId())), token);
      const must = refused(op, id);
      if (must) turnedAway += 1;
      // the payment provider's webhook says "not configured" until the keys are in place
      const expectedFailure = id === 'post_webhooks_razorpay' && status === 503;
      if (must ? !must.includes(status) : status >= 500 && !expectedFailure)
        wrong.push(`${op.m} ${op.p} -> ${status}${must ? ` (want ${must})` : ''}`);
    }
    assert.deepEqual(wrong, []);
    return turnedAway;
  }

  test('P1-804 the sweep covers every operation of the contract', () => {
    const inContract = Object.values(contract.paths).reduce(
      (n, item) => n + Object.keys(item).filter((m) => ['get', 'post', 'put', 'patch', 'delete'].includes(m)).length,
      0,
    );
    assert.equal(OPERATIONS.filter(([, op]) => declared(op)).length, inContract);
  });

  test('P1-805 a stranger is refused everything that is not public, and nothing fails', async () => {
    // a retired operation is switched off for everyone
    const stranger = (op) => (op.kind === 'public' ? null : op.kind === 'deprecated' ? [401, 403] : [401]);
    const turnedAway = await sweep(null, stranger);
    assert.ok(turnedAway > 250, String(turnedAway));
  });

  const customerRefused = (statusGates) => (op) => {
    if (op.kind === 'public') return null;
    if (!(op.principals ?? ['management']).includes('customer')) return [401, 403, 404];

    return statusGates && !statusGates.includes(op.gate) ? [403, 404] : null;
  };

  test('P1-806 an active customer is refused every staff and hand-off operation', async () => {
    assert.ok((await sweep(actors.active.token, customerRefused(null), { skip: ENDS_SESSION })) > 200);
  });

  test('P1-807 pending and suspended customers reach only what their state allows', async () => {
    await sweep(actors.pending.token, customerRefused(['profile', 'session', 'rights']), { skip: ENDS_SESSION });
    await sweep(actors.suspended.token, customerRefused(['session', 'rights']), { skip: ENDS_SESSION });
  });

  test('P1-808 each staff role is refused what the contract does not give it', async () => {
    for (const role of ROLES) {
      const refused = (op, id) => {
        if (op.kind === 'public') return null;
        if (!(op.principals ?? ['management']).includes('management')) return [401, 403, 404];
        const roles = declared(op)['x-required-roles'];
        return roles && !roles.includes(role) ? [403, 404] : null;
      };
      const turnedAway = await sweep(actors[role].token, refused, { skip: ENDS_SESSION });
      assert.ok(turnedAway > (role === 'SUPER_ADMIN' ? 40 : 70), `${role}: ${turnedAway}`);
    }
  });

  test("P1-809 another customer cannot reach a customer's records by their ids", async () => {
    const owner = actors.active.userId;
    const put = async (collection, doc) => {
      const _id = new ObjectId();
      await ctx.db.collection(collection).insertOne({ _id, ...doc }, { bypassDocumentValidation: true });
      return String(_id);
    };
    // only as much of each record as the ownership check reads
    const mine = { customerUserId: owner };
    const made = {
      addresses: await put('customerAddresses', { ...mine, isActive: true }),
      orders: await put('orders', { ...mine }),
      payments: await put('payments', { ...mine }),
      cash: await put('cashCollectionRequests', { customerId: owner }),
      creditNotes: await put('creditNotes', { ...mine }),
      invoices: await put('invoices', { ...mine }),
      ledgers: await put('ledgerAccounts', { ...mine }),
      tickets: await put('tickets', { ...mine, createdByType: 'CUSTOMER' }),
      grievances: await put('grievances', { ...mine }),
      privacy: await put('privacyRequests', { ...mine }),
      notifications: await put('notifications', { ...mine }),
      devices: await put('devices', { ...mine }),
      sessions: await put('authSessions', { userId: owner }),
      assets: await put('fileAssets', { ownerId: owner, purpose: 'TICKET_ATTACHMENT', status: 'PENDING_UPLOAD' }),
    };
    const recordFor = (path) => {
      const kinds = [
        [/^\/customers\/me\/addresses\//, 'addresses'],
        [/^\/orders\//, 'orders'],
        [/^\/payments\//, 'payments'],
        [/^\/cash-collections\//, 'cash'],
        [/^\/credit-notes\//, 'creditNotes'],
        [/^\/invoices\//, 'invoices'],
        [/^\/customers\/me\/ledgers\//, 'ledgers'],
        [/^\/tickets\//, 'tickets'],
        [/^\/customers\/me\/grievances\//, 'grievances'],
        [/^\/customers\/me\/privacy-requests\//, 'privacy'],
        [/^\/notifications\//, 'notifications'],
        [/^\/customers\/me\/devices\//, 'devices'],
        [/^\/me\/sessions\//, 'sessions'],
        [/^\/assets\//, 'assets'],
      ];
      return made[kinds.find(([re]) => re.test(path))?.[1]];
    };
    const targets = OPERATIONS.filter(([, op]) => declared(op) && op.p.includes('{') && (op.owned || op.p.startsWith('/assets/')));
    assert.ok(targets.length >= 26, String(targets.length));
    const wrong = [];
    for (const [id, op] of targets) {
      const record = recordFor(op.p);
      assert.ok(record, `no record for ${id}: add one above`);
      const path = concrete(op.p, record);
      const anonymous = await call(op.m, path, null);
      if (anonymous !== 401) wrong.push(`stranger ${op.m} ${op.p} -> ${anonymous}`);
      const theirs = await call(op.m, path, actors.other.token);
      // a removal that answers 204 for anything is allowed, as long as the record is still there (checked below)
      const allowed = op.m === 'DELETE' ? [204, 403, 404] : [403, 404];
      if (!allowed.includes(theirs)) wrong.push(`another customer ${op.m} ${op.p} -> ${theirs}`);
    }
    assert.deepEqual(wrong, []);
    for (const [collection, key] of [
      ['customerAddresses', 'addresses'],
      ['devices', 'devices'],
      ['authSessions', 'sessions'],
    ]) {
      const row = await ctx.db.collection(collection).findOne({ _id: new ObjectId(made[key]) });
      assert.ok(row, `${collection} row is still there`);
      assert.equal(row.revokedAt ?? null, null, `${collection} row is untouched`);
      if (collection === 'customerAddresses') assert.equal(row.isActive, true);
    }
    // the check is real: the owner is not told "not found" for the same ids
    // (an upload's content is "not found" to its owner too until the file has arrived, so uploads are checked by completing one)
    const reads = targets.filter(([, t]) => t.m === 'GET' && !t.p.startsWith('/assets/')).map(([, t]) => t);
    for (const op of [...reads, authz.OPERATIONS.post_assets_id_complete]) {
      const status = await call(op.m, concrete(op.p, recordFor(op.p)), actors.active.token);
      assert.notEqual(status, 404, `owner ${op.m} ${op.p}`);
    }
  });
});
