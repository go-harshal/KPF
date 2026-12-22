// Catalogue units, pricing classes and categories (D-0111) over real HTTP against the composed app and a real MongoDB replica set.
// Locally these SKIP when MONGODB_URI is unset. In CI (KPF_REQUIRE_DB=1) a missing database fails instead of skipping.
import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectId } from 'mongodb';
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

describe('inventory and stock on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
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
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-inventory' });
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
  const audit = (action, targetId) => ctx.db.collection('auditEvents').find({ action, targetId }).toArray();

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
  const key = () => `idem-${rand(10)}`;
  const idem = () => ({ 'Idempotency-Key': key() });
  const bi = (en) => ({ en, hi: 'हिंदी' });

  async function unit(code, precision) {
    const { insertedId } = await ctx.db.collection('unitsOfMeasure').insertOne({
      code,
      name: bi(code),
      precision,
      baseUnitCode: null,
      conversionFactor: null,
      isActive: true,
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    return insertedId;
  }
  async function product(sku, unitCode, variants = []) {
    const unitDoc = await ctx.db.collection('unitsOfMeasure').findOne({ code: unitCode });
    const { insertedId } = await ctx.db.collection('products').insertOne({
      sku,
      name: bi(sku),
      categoryId: new ObjectId(),
      unitId: unitDoc._id,
      unitCode,
      variants: variants.map((code) => ({ _id: new ObjectId(), code, name: bi(code), isActive: true })),
      visibility: 'VISIBLE',
      status: 'DRAFT',
      serviceability: { pinCodeIds: [], customerTypes: [] },
      imageAssetIds: [],
      taxCode: null,
      gstRateBps: null,
      publishedAt: null,
      version: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const doc = await ctx.db.collection('products').findOne({ _id: insertedId });
    return { id: String(insertedId), variants: doc.variants.map((v) => String(v._id)) };
  }
  const receipt = (token, body, headers = idem()) => call('POST', '/admin/inventory/receipts', { token, body, headers });
  const opening = (token, body, headers = idem()) => call('POST', '/admin/inventory/opening-balance', { token, body, headers });
  const balanceOf = async (productId) =>
    (await call('GET', `/admin/inventory/balances?productId=${productId}`, { token: as('SUPER_ADMIN') })).json.items;

  let eggs;
  let chicken;
  before(async () => {
    await unit('TRAY', 0);
    await unit('KG', 3);
    eggs = await product('EGG-TRAY', 'TRAY');
    chicken = await product('CHICKEN', 'KG', ['WHOLE', 'CURRY']);
  });

  describe('the farm location gate', () => {
    test('before it is set the location reads as not validated, and opening stock is refused', async () => {
      const loc = await call('GET', '/admin/inventory/location', { token: as('ASSISTANT_MANAGER') });
      assert.equal(loc.status, 200);
      assert.deepEqual(loc.json.data, { locationCode: 'CENTRAL', validated: false, version: 0 });
      const r = await opening(as('SUPER_ADMIN'), {
        productId: eggs.id,
        quantity: '10',
        unitCode: 'TRAY',
        source: 'OPENING_BALANCE',
        reason: 'Migration count',
      });
      assert.equal(r.status, 409, JSON.stringify(r.json));
      assert.equal(r.json.code ?? r.json.error?.code ?? r.json.type?.split('/').pop(), 'LOCATION_NOT_VALIDATED');
    });

    test('only the Super Admin sets the location; the other roles cannot', async () => {
      const body = { name: 'Kunal Poultry Farms (test)', address: '1 Test Road, Test Town', validated: false };
      for (const role of ['GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING'])
        assert.equal((await call('PUT', '/admin/inventory/location', { token: as(role), body })).status, 403, role);
      assert.equal((await call('PUT', '/admin/inventory/location', { body })).status, 401);
      const made = await call('PUT', '/admin/inventory/location', { token: as('SUPER_ADMIN'), body });
      assert.equal(made.status, 200, JSON.stringify(made.json));
      assert.equal(made.json.data.validated, false);
      assert.equal(made.json.data.version, 1);
      const noVersion = await call('PUT', '/admin/inventory/location', { token: as('SUPER_ADMIN'), body });
      assert.equal(noVersion.status, 422, 'an existing location needs expectedVersion');
      const stale = await call('PUT', '/admin/inventory/location', { token: as('SUPER_ADMIN'), body: { ...body, expectedVersion: 7 } });
      assert.equal(stale.status, 412);
      assert.equal(
        (await call('PUT', '/admin/inventory/location', { token: as('SUPER_ADMIN'), body: { ...body, name: '', expectedVersion: 1 } }))
          .status,
        422,
      );
    });

    test('validating the location unlocks opening stock; the validator and time are recorded and audited', async () => {
      const done = await call('PUT', '/admin/inventory/location', {
        token: as('SUPER_ADMIN'),
        body: { name: 'Kunal Poultry Farms (test)', address: '1 Test Road, Test Town', validated: true, expectedVersion: 1 },
      });
      assert.equal(done.status, 200, JSON.stringify(done.json));
      assert.equal(done.json.data.validated, true);
      assert.equal(done.json.data.validatedBy.id, staff.SUPER_ADMIN.id);
      assert.equal(done.json.data.version, 2);
      assert.ok((await audit('INVENTORY_LOCATION_SET', 'CENTRAL')).length >= 2);
    });
  });

  describe('opening balance and receipts', () => {
    test('opening stock is posted once per item, by the Super Admin only, and shows in the balance and the movements', async () => {
      const body = { productId: eggs.id, quantity: '120', unitCode: 'TRAY', source: 'OPENING_BALANCE', reason: 'Migration count' };
      for (const role of ['GENERAL_MANAGER', 'ASSISTANT_MANAGER', 'MARKETING'])
        assert.equal((await opening(as(role), body)).status, 403, role);
      const h = idem();
      const first = await opening(as('SUPER_ADMIN'), body, h);
      assert.equal(first.status, 200, JSON.stringify(first.json));
      assert.equal(first.json.data.movementType, 'OPENING_BALANCE');
      assert.equal(first.json.data.quantity, '120');
      const replay = await opening(as('SUPER_ADMIN'), body, h);
      assert.equal(replay.status, 200);
      assert.equal(replay.json.data.id, first.json.data.id, 'the same key returns the stored answer');
      const again = await opening(as('SUPER_ADMIN'), body);
      assert.equal(again.status, 409);
      assert.deepEqual(
        (await balanceOf(eggs.id)).map((b) => b.onHandQuantity),
        ['120'],
      );
      assert.equal(await ctx.db.collection('inventoryMovements').countDocuments({ productId: new ObjectId(eggs.id) }), 1);
    });

    test('opening stock must say OPENING_BALANCE; a receipt must not', async () => {
      const wrongSource = await opening(as('SUPER_ADMIN'), {
        productId: chicken.id,
        variantId: chicken.variants[0],
        quantity: '5',
        unitCode: 'KG',
        source: 'PRODUCTION_OUTPUT',
        reason: 'Migration',
      });
      assert.equal(wrongSource.status, 422);
      const wrongHere = await receipt(as('GENERAL_MANAGER'), {
        productId: eggs.id,
        quantity: '5',
        unitCode: 'TRAY',
        source: 'OPENING_BALANCE',
        reason: 'Sneaky',
      });
      assert.equal(wrongHere.status, 422);
    });

    test('a receipt adds stock for the Super Admin and the General Manager; the Assistant Manager and Marketing cannot', async () => {
      const body = {
        productId: eggs.id,
        quantity: '30',
        unitCode: 'TRAY',
        source: 'PRODUCTION_OUTPUT',
        reason: 'Morning collection',
        reference: 'BATCH-7',
      };
      for (const role of ['ASSISTANT_MANAGER', 'MARKETING']) assert.equal((await receipt(as(role), body)).status, 403, role);
      assert.equal((await receipt(undefined, body)).status, 401);
      const r = await receipt(as('GENERAL_MANAGER'), body);
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.json.data.movementType, 'RECEIPT');
      assert.equal(r.json.data.createdBy.id, staff.GENERAL_MANAGER.id);
      assert.deepEqual(
        (await balanceOf(eggs.id)).map((b) => b.onHandQuantity),
        ['150'],
      );
    });

    test('a retried receipt with the same key adds stock once; the same key with a different body is refused', async () => {
      const h = idem();
      const body = { productId: eggs.id, quantity: '1', unitCode: 'TRAY', source: 'PRODUCTION_OUTPUT', reason: 'Retry test' };
      assert.equal((await receipt(as('SUPER_ADMIN'), body, h)).status, 200);
      assert.equal((await receipt(as('SUPER_ADMIN'), body, h)).status, 200);
      assert.deepEqual(
        (await balanceOf(eggs.id)).map((b) => b.onHandQuantity),
        ['151'],
      );
      const different = await receipt(as('SUPER_ADMIN'), { ...body, quantity: '2' }, h);
      assert.ok([409, 422].includes(different.status), String(different.status));
      assert.deepEqual(
        (await balanceOf(eggs.id)).map((b) => b.onHandQuantity),
        ['151'],
      );
      assert.equal((await receipt(as('SUPER_ADMIN'), body, {})).status, 400, 'the Idempotency-Key is required');
    });

    test('refused: wrong unit, missing or unneeded variant, bad quantity, precision, unknown product, missing reason', async () => {
      const t = as('SUPER_ADMIN');
      const ok = { productId: eggs.id, quantity: '1', unitCode: 'TRAY', source: 'PRODUCTION_OUTPUT', reason: 'Check' };
      for (const bad of [
        { ...ok, unitCode: 'KG' },
        { ...ok, variantId: chicken.variants[0] },
        { productId: chicken.id, quantity: '1', unitCode: 'KG', source: 'PRODUCTION_OUTPUT', reason: 'Check' },
        { ...ok, quantity: '0' },
        { ...ok, quantity: '1.5' },
        { ...ok, productId: 'f'.repeat(24) },
        { ...ok, reason: 'x' },
        { ...ok, source: 'ADJUSTMENT_REVERSAL' },
        { ...ok, quantity: '9999999999999' },
      ])
        assert.equal((await receipt(t, bad)).status, 422, JSON.stringify(bad));
      assert.equal((await receipt(t, { ...ok, extra: true })).status, 422, 'unknown fields are refused');
    });

    test('stock is kept per variant, with exact decimals', async () => {
      const [whole, curry] = chicken.variants;
      assert.equal(
        (
          await receipt(as('SUPER_ADMIN'), {
            productId: chicken.id,
            variantId: whole,
            quantity: '12.500',
            unitCode: 'KG',
            source: 'PRODUCTION_OUTPUT',
            reason: 'Dressed birds',
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await receipt(as('SUPER_ADMIN'), {
            productId: chicken.id,
            variantId: whole,
            quantity: '0.250',
            unitCode: 'KG',
            source: 'PRODUCTION_OUTPUT',
            reason: 'Dressed birds',
          })
        ).status,
        200,
      );
      assert.equal(
        (
          await receipt(as('SUPER_ADMIN'), {
            productId: chicken.id,
            variantId: curry,
            quantity: '3',
            unitCode: 'KG',
            source: 'PRODUCTION_OUTPUT',
            reason: 'Curry cut',
          })
        ).status,
        200,
      );
      const rows = await balanceOf(chicken.id);
      const by = Object.fromEntries(rows.map((b) => [b.variantId, b.onHandQuantity]));
      assert.deepEqual(by, { [whole]: '12.75', [curry]: '3' });
    });
  });

  describe('adjustments need a second person', () => {
    let adj;
    test('an adjustment is created waiting for approval and changes no stock', async () => {
      const body = { productId: eggs.id, quantityDelta: '-4', unitCode: 'TRAY', reason: 'Broken in handling' };
      const r = await call('POST', '/admin/inventory/adjustments', { token: as('GENERAL_MANAGER'), body, headers: idem() });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      adj = r.json.data;
      assert.equal(adj.status, 'PENDING_APPROVAL');
      assert.equal(adj.quantityDelta, '-4');
      assert.equal(adj.version, 1);
      assert.deepEqual(
        (await balanceOf(eggs.id)).map((b) => b.onHandQuantity),
        ['151'],
      );
      assert.equal(
        (await call('POST', '/admin/inventory/adjustments?status=APPROVED', { token: as('GENERAL_MANAGER'), body, headers: idem() }))
          .status,
        422,
      );
      assert.equal(
        (await call('POST', '/admin/inventory/adjustments', { token: as('ASSISTANT_MANAGER'), body, headers: idem() })).status,
        403,
      );
      const pending = await call('GET', '/admin/inventory/adjustments?status=PENDING_APPROVAL', { token: as('ASSISTANT_MANAGER') });
      assert.ok(pending.json.items.some((a) => a.id === adj.id));
      assert.equal((await call('GET', '/admin/inventory/adjustments?status=NOPE', { token: as('SUPER_ADMIN') })).status, 422);
    });

    test('the creator cannot approve their own adjustment; Assistant Manager and Marketing cannot approve at all', async () => {
      const go = (role) =>
        call('POST', `/admin/inventory/adjustments/${adj.id}/approve`, { token: as(role), body: { expectedVersion: 1 }, headers: idem() });
      assert.equal((await go('GENERAL_MANAGER')).status, 403);
      assert.equal((await go('ASSISTANT_MANAGER')).status, 403);
      assert.equal((await go('MARKETING')).status, 403);
      assert.deepEqual(
        (await balanceOf(eggs.id)).map((b) => b.onHandQuantity),
        ['151'],
      );
    });

    test('another person approves: the adjustment posts atomically, once, with both people recorded', async () => {
      const url = `/admin/inventory/adjustments/${adj.id}/approve`;
      assert.equal((await call('POST', url, { token: as('SUPER_ADMIN'), body: { expectedVersion: 9 }, headers: idem() })).status, 412);
      const h = idem();
      const ok = await call('POST', url, { token: as('SUPER_ADMIN'), body: { expectedVersion: 1, note: 'Seen the tray' }, headers: h });
      assert.equal(ok.status, 200, JSON.stringify(ok.json));
      assert.equal(ok.json.data.status, 'POSTED');
      assert.equal(ok.json.data.approvedBy.id, staff.SUPER_ADMIN.id);
      assert.equal(ok.json.data.createdBy.id, staff.GENERAL_MANAGER.id);
      const replay = await call('POST', url, { token: as('SUPER_ADMIN'), body: { expectedVersion: 1, note: 'Seen the tray' }, headers: h });
      assert.equal(replay.status, 200);
      assert.deepEqual(
        (await balanceOf(eggs.id)).map((b) => b.onHandQuantity),
        ['147'],
      );
      const again = await call('POST', url, { token: as('SUPER_ADMIN'), body: { expectedVersion: 2 }, headers: idem() });
      assert.equal(again.status, 409);
      const moves = await call('GET', `/admin/inventory/movements?productId=${eggs.id}`, { token: as('ASSISTANT_MANAGER') });
      const out = moves.json.items.find((m) => m.movementType === 'ADJUSTMENT_OUT');
      assert.equal(out.quantity, '-4');
      assert.equal(out.createdBy.id, staff.GENERAL_MANAGER.id);
      assert.equal(out.approvedBy.id, staff.SUPER_ADMIN.id);
      assert.equal(
        (
          await call('POST', `/admin/inventory/adjustments/${'f'.repeat(24)}/approve`, {
            token: as('SUPER_ADMIN'),
            body: { expectedVersion: 1 },
            headers: idem(),
          })
        ).status,
        404,
      );
    });

    test('an adjustment that would take stock below zero is refused at approval and stays pending', async () => {
      const made = await call('POST', '/admin/inventory/adjustments', {
        token: as('SUPER_ADMIN'),
        body: { productId: eggs.id, quantityDelta: '-1000', unitCode: 'TRAY', reason: 'Impossible write-off' },
        headers: idem(),
      });
      assert.equal(made.status, 200);
      const r = await call('POST', `/admin/inventory/adjustments/${made.json.data.id}/approve`, {
        token: as('GENERAL_MANAGER'),
        body: { expectedVersion: 1 },
        headers: idem(),
      });
      assert.equal(r.status, 409, JSON.stringify(r.json));
      assert.deepEqual(
        (await balanceOf(eggs.id)).map((b) => b.onHandQuantity),
        ['147'],
      );
      const list = await call('GET', '/admin/inventory/adjustments?status=PENDING_APPROVAL', { token: as('SUPER_ADMIN') });
      assert.ok(list.json.items.some((a) => a.id === made.json.data.id));
    });

    test('an increase adjustment adds stock', async () => {
      const made = await call('POST', '/admin/inventory/adjustments', {
        token: as('SUPER_ADMIN'),
        body: { productId: eggs.id, quantityDelta: '3', unitCode: 'TRAY', reason: 'Found in cold room' },
        headers: idem(),
      });
      const r = await call('POST', `/admin/inventory/adjustments/${made.json.data.id}/approve`, {
        token: as('GENERAL_MANAGER'),
        body: { expectedVersion: 1 },
        headers: idem(),
      });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.deepEqual(
        (await balanceOf(eggs.id)).map((b) => b.onHandQuantity),
        ['150'],
      );
    });

    test('wastage is its own kind of movement and can only take stock out (D-0287)', async () => {
      const ask = (quantityDelta, category) =>
        call('POST', '/admin/inventory/adjustments', {
          token: as('SUPER_ADMIN'),
          body: { productId: eggs.id, quantityDelta, unitCode: 'TRAY', category, reason: 'Cracked trays' },
          headers: idem(),
        });
      assert.equal((await ask('2', 'WASTAGE')).status, 422);
      assert.equal((await ask('2', 'STOCK_ISSUE')).status, 422);
      assert.equal((await ask('-2', 'THEFT')).status, 422);
      const made = await ask('-2', 'WASTAGE');
      assert.equal(made.status, 200, JSON.stringify(made.json));
      assert.equal(made.json.data.category, 'WASTAGE');
      const r = await call('POST', `/admin/inventory/adjustments/${made.json.data.id}/approve`, {
        token: as('GENERAL_MANAGER'),
        body: { expectedVersion: 1 },
        headers: idem(),
      });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.deepEqual(
        (await balanceOf(eggs.id)).map((b) => b.onHandQuantity),
        ['148'],
      );
      const moves = await call('GET', `/admin/inventory/movements?productId=${eggs.id}`, { token: as('ASSISTANT_MANAGER') });
      assert.equal(moves.json.items.find((m) => m.movementType === 'WASTAGE').quantity, '-2');
    });
  });

  describe('reads', () => {
    test('balances filter by availability and page; movements filter by product and time; the Assistant Manager can read', async () => {
      const t = as('ASSISTANT_MANAGER');
      const all = await call('GET', '/admin/inventory/balances?limit=1', { token: t });
      assert.equal(all.status, 200);
      assert.equal(all.json.items.length, 1);
      assert.ok(all.json.nextCursor);
      const next = await call('GET', `/admin/inventory/balances?limit=5&cursor=${all.json.nextCursor}`, { token: t });
      assert.equal(next.json.items.length, 2);
      assert.equal(next.json.nextCursor, null);
      assert.equal((await call('GET', '/admin/inventory/balances?availability=UNAVAILABLE', { token: t })).json.items.length, 0);
      assert.equal((await call('GET', '/admin/inventory/balances?availability=AVAILABLE', { token: t })).json.items.length, 3);
      assert.equal((await call('GET', '/admin/inventory/balances?availability=MAYBE', { token: t })).status, 422);
      assert.equal((await call('GET', '/admin/inventory/balances?productId=nope', { token: t })).status, 422);
      assert.equal((await call('GET', '/admin/inventory/balances', { token: as('MARKETING') })).status, 403);
      const future = new Date(Date.now() + 86400000).toISOString();
      assert.equal((await call('GET', `/admin/inventory/movements?from=${encodeURIComponent(future)}`, { token: t })).json.items.length, 0);
      assert.equal((await call('GET', '/admin/inventory/movements?from=yesterday', { token: t })).status, 422);
      const p1 = await call('GET', `/admin/inventory/movements?productId=${eggs.id}&limit=2`, { token: t });
      assert.equal(p1.json.items.length, 2);
      const p2 = await call('GET', `/admin/inventory/movements?productId=${eggs.id}&limit=50&cursor=${p1.json.nextCursor}`, { token: t });
      const ids = [...p1.json.items, ...p2.json.items].map((m) => m.id);
      assert.equal(new Set(ids).size, ids.length, 'no movement appears on two pages');
    });
  });

  describe('the sale-deduction primitive checkout will use', () => {
    test('parallel sales never take stock below zero and each order line deducts once', async () => {
      const stock = await product('SALE-ITEM', 'TRAY');
      assert.equal(
        (
          await receipt(as('SUPER_ADMIN'), {
            productId: stock.id,
            quantity: '5',
            unitCode: 'TRAY',
            source: 'PRODUCTION_OUTPUT',
            reason: 'Test stock',
          })
        ).status,
        200,
      );
      const { createInventoryService } = await import('../src/services/inventory-service.js');
      const svc = createInventoryService({ client: ctx.client, db: ctx.db });
      const { runInTransaction } = await import('../src/db/transaction.js');
      const sell = (orderId, qty) =>
        runInTransaction(ctx.client, (session) =>
          svc.deductSale(session, {
            lines: [{ productId: new ObjectId(stock.id), variantId: null, quantityMicro: BigInt(qty) * 1_000_000n }],
            referenceType: 'ORDER',
            referenceId: orderId,
            requestId: 'req-test',
            postedAt: new Date(),
          }),
        ).then(
          () => 'ok',
          (e) => e.code ?? e.message,
        );
      const results = await Promise.all(Array.from({ length: 8 }, (_, i) => sell(`order-${i}`, 1)));
      assert.equal(results.filter((r) => r === 'ok').length, 5, JSON.stringify(results));
      assert.equal(results.filter((r) => r === 'INSUFFICIENT_STOCK').length, 3, JSON.stringify(results));
      assert.deepEqual(
        (await balanceOf(stock.id)).map((b) => b.onHandQuantity),
        ['0'],
      );
      assert.equal((await balanceOf(stock.id))[0].unavailable, true);
      assert.equal(
        await ctx.db.collection('inventoryMovements').countDocuments({ productId: new ObjectId(stock.id), movementType: 'SALE_ISSUE' }),
        5,
      );
    });

    test('the same order deducted twice takes the stock once', async () => {
      const stock = await product('SALE-TWICE', 'TRAY');
      await receipt(as('SUPER_ADMIN'), {
        productId: stock.id,
        quantity: '10',
        unitCode: 'TRAY',
        source: 'PRODUCTION_OUTPUT',
        reason: 'Test stock',
      });
      const { createInventoryService } = await import('../src/services/inventory-service.js');
      const svc = createInventoryService({ client: ctx.client, db: ctx.db });
      const { runInTransaction } = await import('../src/db/transaction.js');
      const sell = () =>
        runInTransaction(ctx.client, (session) =>
          svc.deductSale(session, {
            lines: [{ productId: new ObjectId(stock.id), variantId: null, quantityMicro: 3_000_000n }],
            referenceType: 'ORDER',
            referenceId: 'order-same',
            requestId: 'req-test',
            postedAt: new Date(),
          }),
        );
      const first = await sell();
      const second = await sell();
      assert.equal(first[0].alreadyDeducted, false);
      assert.equal(second[0].alreadyDeducted, true);
      assert.deepEqual(
        (await balanceOf(stock.id)).map((b) => b.onHandQuantity),
        ['7'],
      );
    });

    test('an order with one short line deducts nothing at all', async () => {
      const a = await product('MULTI-A', 'TRAY');
      const b = await product('MULTI-B', 'TRAY');
      await receipt(as('SUPER_ADMIN'), {
        productId: a.id,
        quantity: '5',
        unitCode: 'TRAY',
        source: 'PRODUCTION_OUTPUT',
        reason: 'Test stock',
      });
      await receipt(as('SUPER_ADMIN'), {
        productId: b.id,
        quantity: '1',
        unitCode: 'TRAY',
        source: 'PRODUCTION_OUTPUT',
        reason: 'Test stock',
      });
      const { createInventoryService } = await import('../src/services/inventory-service.js');
      const svc = createInventoryService({ client: ctx.client, db: ctx.db });
      const { runInTransaction } = await import('../src/db/transaction.js');
      await assert.rejects(
        runInTransaction(ctx.client, (session) =>
          svc.deductSale(session, {
            lines: [
              { productId: new ObjectId(a.id), variantId: null, quantityMicro: 2_000_000n },
              { productId: new ObjectId(b.id), variantId: null, quantityMicro: 2_000_000n },
            ],
            referenceType: 'ORDER',
            referenceId: 'order-short',
            requestId: 'req-test',
            postedAt: new Date(),
          }),
        ),
        (e) => e.code === 'INSUFFICIENT_STOCK',
      );
      assert.deepEqual(
        (await balanceOf(a.id)).map((x) => x.onHandQuantity),
        ['5'],
      );
      assert.deepEqual(
        (await balanceOf(b.id)).map((x) => x.onHandQuantity),
        ['1'],
      );
    });
  });

  describe('stock counts', () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const stocked = async (sku, quantity, unitCode = 'TRAY') => {
      const p = await product(sku, unitCode);
      const r = await receipt(as('SUPER_ADMIN'), {
        productId: p.id,
        quantity,
        unitCode,
        source: 'PRODUCTION_OUTPUT',
        reason: 'Test stock',
      });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      return p;
    };
    const countBody = (p, quantity, countedAt = new Date().toISOString(), unitCode = 'TRAY') => ({
      countedAt,
      lines: [{ productId: p.id, countedQuantity: quantity, unitCode }],
    });
    const make = (token, body) => call('POST', '/admin/inventory/stock-counts', { token, body, headers: idem() });
    const act = (token, id, op, body) => call('POST', `/admin/inventory/stock-counts/${id}/${op}`, { token, body, headers: idem() });
    const onHand = async (p) => (await balanceOf(p.id))[0].onHandQuantity;
    const variance = (p) =>
      ctx.db
        .collection('inventoryMovements')
        .find({ productId: new ObjectId(p.id), movementType: 'COUNT_VARIANCE' })
        .toArray();

    test('creating a count: only Super Admin and General Manager; bad input is refused; zero is a valid count; nothing changes in stock', async () => {
      const p = await stocked('CNT-A', '100');
      const ok = await make(as('GENERAL_MANAGER'), countBody(p, '0'));
      assert.equal(ok.status, 200, JSON.stringify(ok.json));
      assert.equal(ok.json.data.status, 'DRAFT');
      assert.equal(ok.json.data.lines[0].countedQuantity, '0');
      assert.equal(ok.json.data.version, 1);
      assert.ok(ok.headers.get('etag'));
      assert.equal(await onHand(p), '100', 'a count changes nothing by itself');
      assert.equal((await make(as('ASSISTANT_MANAGER'), countBody(p, '5'))).status, 403);
      assert.equal((await make(as('MARKETING'), countBody(p, '5'))).status, 403);
      assert.equal((await call('POST', '/admin/inventory/stock-counts', { body: countBody(p, '5'), headers: idem() })).status, 401);
      const bad = async (body) => (await make(as('SUPER_ADMIN'), body)).status;
      assert.equal(await bad(countBody(p, '5', new Date(Date.now() + 86400000).toISOString())), 422, 'not in the future');
      assert.equal(await bad(countBody(p, '5', 'yesterday')), 422);
      assert.equal(await bad(countBody(p, '5.5')), 422, 'TRAY has no decimals');
      assert.equal(await bad(countBody(p, '-1')), 422);
      assert.equal(await bad(countBody(p, '5', undefined, 'KG')), 422, 'the unit must be the product unit');
      assert.equal(await bad({ ...countBody(p, '5'), lines: [] }), 422);
      assert.equal(
        await bad({ ...countBody(p, '5'), lines: [countBody(p, '5').lines[0], countBody(p, '6').lines[0]] }),
        422,
        'one line per item',
      );
      assert.equal(
        await bad({ ...countBody(p, '5'), lines: [{ productId: new ObjectId().toString(), countedQuantity: '1', unitCode: 'TRAY' }] }),
        422,
      );
      const withVariants = await product('CNT-V', 'KG', ['WHOLE']);
      assert.equal(await bad(countBody(withVariants, '1', undefined, 'KG')), 422, 'a product with variants needs the variant');
      assert.equal((await audit('STOCK_COUNT_CREATED', ok.json.data.id)).length, 1);
    });

    test('count, submit, reconcile: the variance is measured against the books at the count time, not against today', async () => {
      const p = await stocked('CNT-B', '100');
      await sleep(30);
      const countedAt = new Date().toISOString();
      await sleep(30);
      // After the count time the books change (a receipt of 10): that is not a variance.
      assert.equal(
        (
          await receipt(as('SUPER_ADMIN'), {
            productId: p.id,
            quantity: '10',
            unitCode: 'TRAY',
            source: 'PRODUCTION_OUTPUT',
            reason: 'Later receipt',
          })
        ).status,
        200,
      );
      const made = await make(as('GENERAL_MANAGER'), countBody(p, '98', countedAt));
      assert.equal(made.status, 200, JSON.stringify(made.json));
      const id = made.json.data.id;
      // Not yet submitted: cannot be reconciled.
      assert.equal((await act(as('SUPER_ADMIN'), id, 'reconcile', { expectedVersion: 1 })).status, 409);
      // Version guard and note length.
      assert.equal((await act(as('GENERAL_MANAGER'), id, 'submit', { expectedVersion: 7 })).status, 412);
      assert.equal((await act(as('GENERAL_MANAGER'), id, 'submit', { expectedVersion: 1, note: 'x'.repeat(501) })).status, 422);
      assert.equal((await act(as('ASSISTANT_MANAGER'), id, 'submit', { expectedVersion: 1 })).status, 403);
      const sub = await act(as('GENERAL_MANAGER'), id, 'submit', { expectedVersion: 1, note: 'shelf count done' });
      assert.equal(sub.status, 200, JSON.stringify(sub.json));
      assert.equal(sub.json.data.status, 'SUBMITTED');
      assert.equal((await act(as('GENERAL_MANAGER'), id, 'submit', { expectedVersion: 2 })).status, 409, 'submitted once');
      // The creator cannot reconcile; Assistant Manager and Marketing cannot either.
      assert.equal((await act(as('GENERAL_MANAGER'), id, 'reconcile', { expectedVersion: 2 })).status, 403);
      assert.equal((await act(as('ASSISTANT_MANAGER'), id, 'reconcile', { expectedVersion: 2 })).status, 403);
      assert.equal((await act(as('MARKETING'), id, 'reconcile', { expectedVersion: 2 })).status, 403);
      assert.equal(await onHand(p), '110');
      assert.equal((await act(as('SUPER_ADMIN'), id, 'reconcile', { expectedVersion: 1 })).status, 412);
      const key = `idem-${rand(10)}`;
      const done = await call('POST', `/admin/inventory/stock-counts/${id}/reconcile`, {
        token: as('SUPER_ADMIN'),
        body: { expectedVersion: 2, note: 'two eggs trays broken' },
        headers: { 'Idempotency-Key': key },
      });
      assert.equal(done.status, 200, JSON.stringify(done.json));
      assert.equal(done.json.data.status, 'RECONCILED');
      assert.equal(done.json.data.lines[0].countedQuantity, '98');
      assert.equal(done.json.data.lines[0].expectedQuantity, '100', 'what the books said at the count time');
      assert.equal(done.json.data.lines[0].varianceQuantity, '-2');
      assert.equal(done.json.data.approvedBy.id, staff.SUPER_ADMIN.id);
      assert.ok(done.json.data.reconciledAt);
      assert.equal(await onHand(p), '108', '110 now, less the 2 trays that were missing');
      const moves = await variance(p);
      assert.equal(moves.length, 1);
      assert.equal(BigInt(moves[0].deltaMicro.toString()), -2_000_000n);
      assert.equal(moves[0].referenceType, 'STOCK_COUNT');
      assert.equal(moves[0].referenceId, id);
      // A replay with the same key answers the same and posts nothing more; a new key finds nothing left to do.
      const replay = await call('POST', `/admin/inventory/stock-counts/${id}/reconcile`, {
        token: as('SUPER_ADMIN'),
        body: { expectedVersion: 2, note: 'two eggs trays broken' },
        headers: { 'Idempotency-Key': key },
      });
      assert.equal(replay.status, 200);
      assert.equal((await variance(p)).length, 1);
      assert.equal((await act(as('SUPER_ADMIN'), id, 'reconcile', { expectedVersion: 3 })).status, 409);
      for (const a of ['STOCK_COUNT_CREATED', 'STOCK_COUNT_SUBMITTED', 'STOCK_COUNT_RECONCILED'])
        assert.equal((await audit(a, id)).length, 1, a);
      const read = await call('GET', '/admin/inventory/stock-counts?status=RECONCILED&limit=100', { token: as('ASSISTANT_MANAGER') });
      assert.ok(read.json.items.some((c) => c.id === id && c.status === 'RECONCILED'));
    });

    test('a count that matches the books posts nothing; a count above the books adds stock', async () => {
      const p = await stocked('CNT-C', '20');
      await sleep(20);
      const equal = await make(as('SUPER_ADMIN'), countBody(p, '20'));
      await act(as('SUPER_ADMIN'), equal.json.data.id, 'submit', { expectedVersion: 1 });
      const r1 = await act(as('GENERAL_MANAGER'), equal.json.data.id, 'reconcile', { expectedVersion: 2 });
      assert.equal(r1.status, 200, JSON.stringify(r1.json));
      assert.equal(r1.json.data.lines[0].varianceQuantity, '0');
      assert.equal((await variance(p)).length, 0);
      await sleep(20);
      const more = await make(as('SUPER_ADMIN'), countBody(p, '25'));
      await act(as('SUPER_ADMIN'), more.json.data.id, 'submit', { expectedVersion: 1 });
      const r2 = await act(as('GENERAL_MANAGER'), more.json.data.id, 'reconcile', { expectedVersion: 2 });
      assert.equal(r2.json.data.lines[0].varianceQuantity, '5');
      assert.equal(await onHand(p), '25');
    });

    test('a decrease that stock cannot cover is refused and nothing is posted; the count stays submitted', async () => {
      const p = await stocked('CNT-D', '100');
      await sleep(30);
      const countedAt = new Date().toISOString();
      await sleep(30);
      // 90 trays are sold after the count time, so 10 remain; the shelf had 0 at the count time, so the books were wrong by 100.
      const { createInventoryService } = await import('../src/services/inventory-service.js');
      const svc = createInventoryService({ client: ctx.client, db: ctx.db });
      const { runInTransaction } = await import('../src/db/transaction.js');
      await runInTransaction(ctx.client, (session) =>
        svc.deductSale(session, {
          lines: [{ productId: new ObjectId(p.id), variantId: null, quantityMicro: 90_000_000n }],
          referenceType: 'ORDER',
          referenceId: 'order-count-test',
          requestId: 'req-test',
          postedAt: new Date(),
        }),
      );
      const made = await make(as('GENERAL_MANAGER'), countBody(p, '0', countedAt));
      await act(as('GENERAL_MANAGER'), made.json.data.id, 'submit', { expectedVersion: 1 });
      const r = await act(as('SUPER_ADMIN'), made.json.data.id, 'reconcile', { expectedVersion: 2 });
      assert.equal(r.status, 409, JSON.stringify(r.json));
      assert.equal(r.json.code, 'INSUFFICIENT_STOCK');
      assert.equal(await onHand(p), '10');
      assert.equal((await variance(p)).length, 0);
      const after = await call('GET', '/admin/inventory/stock-counts?status=SUBMITTED&limit=100', { token: as('SUPER_ADMIN') });
      assert.ok(after.json.items.some((c) => c.id === made.json.data.id));
    });

    test('lists filter by status and page; a bad status is refused; Marketing cannot read', async () => {
      assert.equal((await call('GET', '/admin/inventory/stock-counts?status=NOPE', { token: as('SUPER_ADMIN') })).status, 422);
      assert.equal((await call('GET', '/admin/inventory/stock-counts', { token: as('MARKETING') })).status, 403);
      assert.equal((await call('GET', '/admin/inventory/stock-counts')).status, 401);
      const first = await call('GET', '/admin/inventory/stock-counts?limit=1', { token: as('ASSISTANT_MANAGER') });
      assert.equal(first.status, 200);
      assert.equal(first.json.items.length, 1);
      assert.ok(first.json.nextCursor);
      const second = await call('GET', `/admin/inventory/stock-counts?limit=1&cursor=${first.json.nextCursor}`, {
        token: as('ASSISTANT_MANAGER'),
      });
      assert.notEqual(second.json.items[0].id, first.json.items[0].id);
    });
  });

  test('movements are append-only: nothing in the API edits or deletes them, and the ledger of one item adds up', async () => {
    const rows = await ctx.db
      .collection('inventoryMovements')
      .find({ productId: new ObjectId(eggs.id) })
      .sort({ postedAt: 1, _id: 1 })
      .toArray();
    let running = 0n;
    for (const m of rows) {
      running += BigInt(m.deltaMicro.toString());
      assert.equal(BigInt(m.balanceAfterMicro.toString()), running, 'each movement records the balance after it');
    }
    const bal = await ctx.db.collection('inventoryBalances').findOne({ productId: new ObjectId(eggs.id) });
    assert.equal(BigInt(bal.onHandMicro.toString()), running);
    const res = await call('DELETE', `/admin/inventory/movements/${rows[0]._id}`, { token: as('SUPER_ADMIN') });
    assert.ok([404, 405].includes(res.status));
  });
});
