// Excel exports (D-0139) over real HTTP against a real MongoDB replica set.
// Locally these SKIP when MONGODB_URI is unset. In CI (KPF_REQUIRE_DB=1) a missing database fails instead of skipping.
import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { strFromU8, unzipSync } from 'fflate';
import { appendAuditEvent } from '../src/db/audit.js';
import { createFileStorage } from '../src/uploads/storage.js';
import { createExportService } from '../src/services/export-service.js';
import { createDashboardService } from '../src/services/dashboard-service.js';
import { createLedgerService } from '../src/services/ledger-service.js';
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

describe('Excel exports on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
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
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-export' });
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
  let pinA;
  let pinAcode;
  const geoPin = async (code) => {
    const id = new ObjectId();
    const now = new Date();
    await ctx.db.collection('geoNodes').insertOne({
      _id: id,
      type: 'PIN_CODE',
      code,
      parentId: new ObjectId(),
      nameEn: `PIN ${code}`,
      nameHi: 'पिन',
      active: true,
      sortOrder: 0,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    return id;
  };
  async function customer({ types, classId = null, pin = pinA, address = true }) {
    const email = `cust-${rand(4)}@example.test`;
    const now = new Date();
    const userId = new ObjectId();
    await users().insertOne({
      _id: userId,
      principalType: 'CUSTOMER',
      fullName: 'Cust',
      email,
      emailKey: email,
      emailVerifiedAt: now,
      passwordHash: await hashPassword(MANAGER_PASSWORD),
      accountStatus: 'ACTIVE',
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: null,
      authVersion: 1,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.collection('customerProfiles').insertOne({
      userId,
      fullName: 'Cust',
      businessName: 'Biz',
      requestedCustomerTypes: types,
      customerTypes: types,
      source: 'SELF_REGISTRATION',
      pricingClassId: classId ? new ObjectId(classId) : null,
      approval: { status: 'APPROVED', history: [] },
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    let addressId = null;
    if (address) {
      addressId = new ObjectId();
      await ctx.db.collection('customerAddresses').insertOne({
        _id: addressId,
        customerUserId: userId,
        label: 'Shop',
        contactName: 'Cust',
        addressLine1: '1 Test Road',
        stateId: new ObjectId(),
        districtId: new ObjectId(),
        talukaId: new ObjectId(),
        villageCityId: new ObjectId(),
        pinCodeId: pin,
        pinCode: pin.equals(pinA) ? pinAcode : '777002',
        isDefault: true,
        isActive: true,
        version: 1,
        createdAt: now,
        updatedAt: now,
      });
    }
    const login = await call('POST', '/auth/login', { body: { identifier: email, password: MANAGER_PASSWORD, deviceName: 'phone' } });
    assert.equal(login.status, 200, JSON.stringify(login.json));
    return { token: login.json.data.accessToken, addressId: addressId ? String(addressId) : null, id: String(userId) };
  }
  before(async () => {
    pinA = await geoPin('888001');
    pinAcode = '888001';
  });
  const storage = createFileStorage({ rootDir: path.join(os.tmpdir(), 'kpf-assets-dev') });
  const worker = () =>
    createExportService({
      client: ctx.client,
      db: ctx.db,
      storage,
      dashboard: createDashboardService({ db: ctx.db }),
      ledger: createLedgerService({ client: null, db: ctx.db }),
    });
  const idem = () => ({ 'Idempotency-Key': `idem-${rand(10)}` });
  const jobs = () => ctx.db.collection('exportJobs');
  const ask = (role, body, headers = idem()) => call('POST', '/admin/exports', { token: role ? as(role) : undefined, body, headers });
  const monthly = (over = {}) => ({ exportType: 'SALES_MONTHLY', filters: { year: 2026, month: 5 }, ...over });
  const fetchFile = async (id, token) => {
    const res = await fetch(`${base}/admin/exports/${id}/download`, {
      headers: { 'X-Forwarded-For': newIp(), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
    return { status: res.status, headers: res.headers, bytes: Buffer.from(await res.arrayBuffer()) };
  };
  const seed = (over = {}) =>
    ctx.db.collection('orders').insertOne(
      {
        orderNumber: `KPF-ORD-${String(Math.floor(Math.random() * 1e12)).padStart(12, '0')}`,
        customerUserId: new ObjectId(),
        onboardedBy: null,
        pinCodeId: pinA,
        pinCode: pinAcode,
        selectedCustomerType: 'TRADER',
        status: 'COMPLETED',
        subtotalPaise: 100000,
        discountPaise: 10000,
        totalPaise: 90000,
        quoteId: new ObjectId(),
        version: 1,
        createdAt: new Date('2026-05-10T06:00:00Z'),
        updatedAt: new Date(),
        ...over,
      },
      { bypassDocumentValidation: true },
    );

  test('only Super Admin can ask; the type, format, watermark, filters and key are checked; a repeat with the same key is the same job', async () => {
    for (const role of ['GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING']) assert.equal((await ask(role, monthly())).status, 403, role);
    assert.equal((await ask(null, monthly())).status, 401);
    const who = await customer({ types: ['TRADER'], address: false });
    assert.equal((await call('POST', '/admin/exports', { token: who.token, body: monthly(), headers: idem() })).status, 403);
    assert.equal((await call('POST', '/admin/exports', { token: T(), body: monthly() })).status, 400, 'a key is required');
    for (const exportType of ['AUDIT', 'USERS', 'PRODUCTS', 'INVENTORY']) {
      const r = await ask('SUPER_ADMIN', monthly({ exportType }));
      assert.equal(r.status, 422, exportType);
      assert.match(JSON.stringify(r.json), /EXPORT_TYPE_NOT_AVAILABLE/);
    }
    for (const bad of [
      monthly({ filters: { year: 2026 } }),
      monthly({ filters: { year: 2026, month: 13 } }),
      monthly({ filters: { year: 2026, month: 5, limit: 3 } }),
      monthly({ filters: { year: 2026, month: 5, customerType: 'KING' } }),
      monthly({ filters: 'all' }),
      monthly({ watermark: false }),
      monthly({ format: 'CSV' }),
      { exportType: 'SALES_YEARLY', filters: { financialYear: '2026-28' } },
    ])
      assert.equal((await ask('SUPER_ADMIN', bad)).status, 422, JSON.stringify(bad));
    const key = idem();
    const first = await ask('SUPER_ADMIN', monthly(), key);
    assert.equal(first.status, 202, JSON.stringify(first.json));
    assert.equal(first.json.data.status, 'QUEUED');
    assert.equal(first.json.data.watermarked, true);
    assert.equal(first.json.data.downloadUrl, undefined);
    const again = await ask('SUPER_ADMIN', monthly(), key);
    assert.equal(again.json.data.id, first.json.data.id);
    assert.equal(await jobs().countDocuments({ _id: new ObjectId(first.json.data.id) }), 1);
    assert.equal((await call('GET', `/admin/exports/${first.json.data.id}`, { token: T() })).json.data.status, 'QUEUED');
    assert.equal((await fetchFile(first.json.data.id, T())).status, 404, 'not ready yet');
  });

  test('the worker builds the file; it downloads once ready with safe headers; the workbook carries the banner and the figures; asking and downloading are audited', async () => {
    await ctx.db.collection('orders').deleteMany({});
    await jobs().deleteMany({});
    await seed();
    await seed({ selectedCustomerType: 'RESTAURANT', subtotalPaise: 50000, discountPaise: 0, totalPaise: 50000 });
    await seed({ status: 'CANCELLED' });
    const made = (await ask('SUPER_ADMIN', monthly())).json.data;
    assert.deepEqual(await worker().processQueued(), { built: 1, failed: 0 });
    const job = (await call('GET', `/admin/exports/${made.id}`, { token: T() })).json.data;
    assert.equal(job.status, 'READY');
    assert.match(job.downloadUrl, new RegExp(`/api/v1/admin/exports/${made.id}/download$`));
    assert.ok(new Date(job.expiresAt) > new Date());
    assert.ok(new Date(job.expiresAt) - Date.now() <= 15 * 60000 + 5000, 'kept for about 15 minutes');
    assert.equal((await fetchFile(made.id, as('GENERAL_MANAGER'))).status, 403);
    assert.equal((await fetchFile(made.id)).status, 401);
    const file = await fetchFile(made.id, T());
    assert.equal(file.status, 200);
    assert.equal(file.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    assert.match(file.headers.get('content-disposition'), /^attachment; filename="kpf-sales-monthly-[0-9a-f]{6}\.xlsx"$/);
    assert.equal(file.headers.get('cache-control'), 'no-store');
    assert.equal(file.headers.get('x-content-type-options'), 'nosniff');
    const parts = Object.fromEntries(Object.entries(unzipSync(new Uint8Array(file.bytes))).map(([k, v]) => [k, strFromU8(v)]));
    const summary = parts['xl/worksheets/sheet1.xml'];
    assert.match(summary, /CONFIDENTIAL - Kunal Poultry Farms - exported by Test SUPER_ADMIN on /);
    assert.match(summary, /2026-05/);
    assert.match(summary, /<v>1500<\/v>/, 'gross sales in rupees');
    assert.match(summary, /<v>1400<\/v>/, 'net sales in rupees');
    assert.match(parts['xl/worksheets/sheet2.xml'], /RESTAURANT/);
    assert.match(parts['xl/worksheets/sheet3.xml'], new RegExp(pinAcode));
    assert.match(summary, /<oddHeader>&amp;CCONFIDENTIAL/);
    const actions = (await ctx.db.collection('auditEvents').find({ targetId: made.id }).toArray()).map((e) => e.action).sort();
    assert.deepEqual(actions, ['EXPORT_DOWNLOADED', 'EXPORT_REQUESTED']);
    assert.deepEqual(await worker().processQueued(), { built: 0, failed: 0 }, 'nothing left to build');
  });

  test('the audit log export is for the Super Admin, needs a period, keeps identifying values masked, and is itself audited', async () => {
    await jobs().deleteMany({});
    const marker = `probe.${rand(4)}`;
    await appendAuditEvent(ctx.db, {
      actorRole: 'SUPER_ADMIN',
      actorUserId: 'probe-user',
      actorName: '=HYPERLINK("x")',
      action: marker,
      module: 'probe',
      targetType: 'customer',
      targetId: 'c1',
      before: { mobile: '9876543210', email: 'asha@example.test' },
      after: { nested: { gstin: '23ABCDE1234F1Z5' }, total: 5 },
      ip: '203.0.113.9',
      requestId: 'r1',
      reason: 'Checking the export',
    });
    const period = { from: new Date(Date.now() - 3600000).toISOString(), to: new Date(Date.now() + 3600000).toISOString() };
    const body = (filters) => ({ exportType: 'AUDIT', filters });
    const send = (role, b, headers = idem()) => call('POST', '/admin/audit-events/export', { token: as(role), body: b, headers });
    for (const role of ['GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING'])
      assert.equal((await send(role, body(period))).status, 403, role);
    for (const bad of [
      body({}),
      body({ from: period.from }),
      body({ from: period.to, to: period.from }),
      body({ from: '2024-01-01', to: '2026-01-01' }),
      body({ ...period, limit: '3' }),
      { exportType: 'SALES_MONTHLY', filters: period },
    ])
      assert.equal((await send('SUPER_ADMIN', bad)).status, 422, JSON.stringify(bad));
    const made = await send('SUPER_ADMIN', body({ ...period, action: marker }));
    assert.equal(made.status, 200, JSON.stringify(made.json));
    assert.deepEqual(await worker().processQueued(), { built: 1, failed: 0 });
    const file = await fetchFile(made.json.data.id, T());
    assert.equal(file.status, 200);
    assert.match(file.headers.get('content-disposition'), /filename="kpf-audit-[0-9a-f]{6}\.xlsx"/);
    const sheet = strFromU8(unzipSync(new Uint8Array(file.bytes))['xl/worksheets/sheet1.xml']);
    assert.ok(sheet.includes(marker));
    assert.ok(sheet.includes('••••3210') && sheet.includes('a•••@example.test') && sheet.includes('••••F1Z5'));
    for (const secret of ['9876543210', 'asha@example.test', '23ABCDE1234F1Z5', '203.0.113.9'])
      assert.equal(sheet.includes(secret), false, secret);
    assert.equal(sheet.includes('<f>'), false, 'text is never a formula');
    const logged = await ctx.db.collection('auditEvents').countDocuments({ action: 'EXPORT_REQUESTED', targetId: made.json.data.id });
    assert.equal(logged, 1);
  });

  test('a statement export holds one account, oldest first with the running balance; only the Super Admin can ask (D-0285)', async () => {
    await jobs().deleteMany({});
    const who = await customer({ types: ['TRADER'] });
    const listed = await call('GET', `/admin/ledgers?customerId=${who.id}`, { token: T() });
    const account = listed.json.items[0];
    const body = { accountId: account.id, amountPaise: 250000, side: 'DEBIT', effectiveDate: '2026-04-01', reason: '=1+1 old cash book' };
    const opened = await call('POST', `/admin/ledgers/${account.id}/opening-balance`, { token: T(), headers: idem(), body });
    assert.equal(opened.status, 200, JSON.stringify(opened.json));
    const request = (filters) => ({ exportType: 'LEDGER', filters });
    assert.equal((await ask('GENERAL_MANAGER', request({ accountId: account.id }))).status, 403);
    assert.equal((await ask('SUPER_ADMIN', request({ accountId: String(new ObjectId()) }))).status, 404);
    assert.equal((await ask('SUPER_ADMIN', request({ accountId: account.id, year: 2026 }))).status, 422);
    const made = await ask('SUPER_ADMIN', request({ accountId: account.id }));
    assert.equal(made.status, 202, JSON.stringify(made.json));
    assert.deepEqual(await worker().processQueued(), { built: 1, failed: 0 });
    const file = await fetchFile(made.json.data.id, T());
    assert.equal(file.status, 200);
    assert.match(file.headers.get('content-disposition'), /filename="kpf-ledger-[0-9a-f]{6}\.xlsx"$/);
    const sheet = strFromU8(unzipSync(new Uint8Array(file.bytes))['xl/worksheets/sheet1.xml']);
    assert.match(sheet, /CONFIDENTIAL - Kunal Poultry Farms - statement - exported by Test SUPER_ADMIN/);
    assert.match(sheet, /2026-04-01/);
    assert.match(sheet, /Opening balance/);
    assert.match(sheet, /<v>2500<\/v>/);
    assert.match(sheet, /inlineStr"><is><t xml:space="preserve">=1\+1 old cash book/, 'text, never a formula');
    assert.doesNotMatch(sheet, /<f>/);
  });

  test('a file is removed once its time is up: status EXPIRED, download is 410, and the stored file is gone', async () => {
    const made = (await ask('SUPER_ADMIN', monthly({ filters: { year: 2026, month: 6 } }))).json.data;
    await worker().processQueued();
    const row = await jobs().findOne({ _id: new ObjectId(made.id) });
    assert.equal(row.status, 'READY');
    await jobs().updateOne({ _id: row._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    assert.deepEqual(await worker().sweepExpired(), { expired: 1 });
    assert.equal((await call('GET', `/admin/exports/${made.id}`, { token: T() })).json.data.status, 'EXPIRED');
    assert.equal((await fetchFile(made.id, T())).status, 410);
    await assert.rejects(() => storage.read('assets', row.storageKey, { maxBytes: 10000000 }), { code: 'NOT_FOUND' });
    const lazy = (await ask('SUPER_ADMIN', monthly({ filters: { year: 2026, month: 7 } }))).json.data;
    await worker().processQueued();
    await jobs().updateOne({ _id: new ObjectId(lazy.id) }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await fetchFile(lazy.id, T())).status, 410, 'expired on first look even before the sweep');
  });

  test('a job that cannot be built is FAILED with a short code; a job stuck in PROCESSING is failed; at most 5 unfinished jobs per person', async () => {
    await jobs().deleteMany({});
    const bad = await jobs().insertOne({
      requestedBy: new ObjectId(staff.SUPER_ADMIN.id),
      exportType: 'SALES_MONTHLY',
      filters: { year: 'abc', month: '5' },
      status: 'QUEUED',
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const stuck = await jobs().insertOne({
      requestedBy: new ObjectId(staff.SUPER_ADMIN.id),
      exportType: 'SALES_MONTHLY',
      filters: { year: '2026', month: '5' },
      status: 'PROCESSING',
      startedAt: new Date(Date.now() - 3600000),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const r = await worker().processQueued();
    assert.deepEqual(r, { built: 0, failed: 2 });
    const failed = await jobs().findOne({ _id: bad.insertedId });
    assert.equal(failed.status, 'FAILED');
    assert.ok(failed.errorCode.length > 0 && failed.errorCode.length <= 60);
    assert.equal((await jobs().findOne({ _id: stuck.insertedId })).errorCode, 'TIMED_OUT');
    assert.equal((await call('GET', `/admin/exports/${bad.insertedId}`, { token: T() })).json.data.status, 'FAILED');
    await jobs().deleteMany({});
    for (let m = 1; m <= 5; m++) assert.equal((await ask('SUPER_ADMIN', monthly({ filters: { year: 2026, month: m } }))).status, 202);
    const sixth = await ask('SUPER_ADMIN', monthly({ filters: { year: 2026, month: 6 } }));
    assert.equal(sixth.status, 409);
    assert.equal(sixth.json.code, 'EXPORT_LIMIT_REACHED');
  });

  test('a job belongs to the person who asked: an unknown, malformed or other person job is 404', async () => {
    const other = await jobs().insertOne({
      requestedBy: new ObjectId(),
      exportType: 'SALES_MONTHLY',
      filters: { year: '2026', month: '5' },
      status: 'READY',
      storageKey: 'a'.repeat(32),
      bytes: 10,
      expiresAt: new Date(Date.now() + 600000),
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    for (const id of [String(other.insertedId), String(new ObjectId()), 'nope']) {
      assert.equal((await call('GET', `/admin/exports/${id}`, { token: T() })).status, 404, id);
      assert.equal((await fetchFile(id, T())).status, 404, id);
    }
    assert.equal((await call('GET', `/admin/exports/${other.insertedId}`, { token: as('GENERAL_MANAGER') })).status, 403);
  });
});
