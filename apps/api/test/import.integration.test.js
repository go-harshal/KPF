// Opening stock import (D-0186) over real HTTP against a real MongoDB replica set: create, validate, commit, the token, the
// second check, retries, and who may do what. Locally these SKIP when MONGODB_URI is unset. In CI (KPF_REQUIRE_DB=1) a missing database fails.
// EVERY PRODUCT, QUANTITY AND FILE BELOW IS SYNTHETIC TEST DATA.
import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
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
import { createFileStorage } from '../src/uploads/storage.js';
import { purgeUnpostedCustomerImports } from '../src/worker/jobs.js';

const URI = process.env.MONGODB_URI;
if (process.env.KPF_REQUIRE_DB === '1' && !URI) {
  test('MongoDB integration tests must not be skipped in CI', () => assert.fail('KPF_REQUIRE_DB=1 but MONGODB_URI is not set'));
}
const MANAGER_PASSWORD = 'general manager pass 4455';

describe('opening stock import on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
  let ctx;
  let dbName;
  let server;
  let base;
  let storage;
  let dir;
  let ipCounter = 10;
  const conformance = createConformanceMiddleware();
  const staff = {};
  const logLines = [];
  const log = createLogger({ write: (line) => logLines.push(line), service: 'kpf-test' });

  before(async () => {
    assert.notEqual(process.env.NODE_ENV, 'production', 'never run integration tests against production');
    dbName = `kpf_test_${crypto.randomBytes(6).toString('hex')}`;
    dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'kpf-import-test-'));
    storage = createFileStorage({ rootDir: dir });
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-import' });
    await ensureCollections(ctx.db);
    const env = loadEnv({ NODE_ENV: 'test', TRUST_PROXY_HOPS: '1' });
    const app = buildApp({ env, db: ctx.db, client: ctx.client, storage, version: 'test', responseCheck: conformance.middleware, log });
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}/api/v1`;
    for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER']) staff[role] = await signedInManager(role);
    await ctx.db.collection('unitsOfMeasure').insertMany([
      {
        code: 'TRAY',
        name: bi('TRAY'),
        precision: 0,
        baseUnitCode: null,
        conversionFactor: null,
        isActive: true,
        version: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
      {
        code: 'KG',
        name: bi('KG'),
        precision: 3,
        baseUnitCode: null,
        conversionFactor: null,
        isActive: true,
        version: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);
    await product('EGG-TRAY', 'TRAY');
    await product('CHICKEN', 'KG', ['WHOLE', 'CURRY']);
    await product('FEED-BAG', 'TRAY');
  });
  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    if (dir) await fsp.rm(dir, { recursive: true, force: true });
    if (!ctx) return;
    if (dbName.startsWith('kpf_test_')) await ctx.db.dropDatabase();
    await ctx.close();
  });

  const bi = (en) => ({ en, hi: 'हिंदी' });
  const rand = (n) => crypto.randomBytes(n).toString('hex');
  const newIp = () => `10.5.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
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
    return { status: res.status, json };
  }
  async function signedInManager(role) {
    const email = `${role.toLowerCase()}-${rand(4)}@example.test`;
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
    return { id: String(insertedId), token };
  }
  async function product(sku, unitCode, variants = []) {
    const unitDoc = await ctx.db.collection('unitsOfMeasure').findOne({ code: unitCode });
    await ctx.db.collection('products').insertOne({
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
  }
  // An accepted upload, made the way the upload pipeline leaves it (AVAILABLE, in storage), owned by the given user.
  async function file(text, ownerId = staff.SUPER_ADMIN.id) {
    const storageKey = await storage.put(Buffer.from(text, 'utf8'));
    const { insertedId } = await ctx.db.collection('fileAssets').insertOne({
      ownerId: new ObjectId(ownerId),
      ownerType: 'MANAGEMENT',
      purpose: 'IMPORT_FILE',
      displayName: 'stock.csv',
      declaredType: 'text/csv',
      declaredSize: text.length,
      maxBytes: 10485760,
      status: 'AVAILABLE',
      tokenHash: 'a'.repeat(64),
      expiresAt: new Date(Date.now() + 3600000),
      storageKey,
      detectedType: 'text/csv',
      bytes: text.length,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    return String(insertedId);
  }
  const SA = () => staff.SUPER_ADMIN.token;
  const idem = () => ({ 'Idempotency-Key': `idem-${rand(10)}` });
  const create = (fileAssetId, token = SA(), extra = {}) =>
    call('POST', '/admin/imports', { token, body: { importType: 'OPENING_STOCK', fileAssetId, ...extra }, headers: idem() });
  const MAP = { mapping: { sku: 'sku', variantCode: 'variant_code', quantity: 'quantity' } };
  const validate = (id, body = MAP, token = SA()) => call('POST', `/admin/imports/${id}/validate`, { token, body, headers: idem() });
  const commit = (id, body, token = SA(), headers = idem()) => call('POST', `/admin/imports/${id}/commit`, { token, body, headers });
  const rollback = (id, token = SA(), body = { confirmed: true, reason: 'Wrong file' }) =>
    call('POST', `/admin/imports/${id}/rollback`, { token, body, headers: idem() });
  const undone = (res) => [res.json.data.status, res.json.data.rolledBackRows, res.json.data.keptRows, res.json.data.canRollBack];
  const balances = async (sku) => {
    const p = await ctx.db.collection('products').findOne({ sku });
    return (await call('GET', `/admin/inventory/balances?productId=${p._id}`, { token: SA() })).json.items;
  };
  const audit = (action) => ctx.db.collection('auditEvents').find({ action }).toArray();

  test('only the Super Admin may use imports; nobody signed out', async () => {
    assert.equal((await call('GET', '/admin/imports')).status, 401);
    assert.equal((await call('GET', '/admin/imports', { token: staff.GENERAL_MANAGER.token })).status, 403);
    assert.equal((await create(await file('sku,quantity\nEGG-TRAY,1\n'), staff.GENERAL_MANAGER.token)).status, 403);
    assert.equal((await call('GET', '/admin/imports', { token: SA() })).status, 200);
  });

  test('a wrong type or a file that is not yours is refused', async () => {
    const f = await file('sku,quantity\nEGG-TRAY,1\n');
    const types = await call('POST', '/admin/imports', { token: SA(), body: { importType: 'STAFF', fileAssetId: f }, headers: idem() });
    assert.equal(types.status, 422);
    assert.equal((await create(f, SA(), { dryRun: false })).status, 422);
    assert.equal((await create('not-an-id')).status, 422);
    assert.equal((await create(String(new ObjectId()))).status, 404);
    const theirs = await file('sku,quantity\nEGG-TRAY,1\n', staff.GENERAL_MANAGER.id);
    assert.equal((await create(theirs)).status, 404, "another person's file looks like a missing one");
  });

  test('one file feeds one job', async () => {
    const f = await file('sku,quantity\nEGG-TRAY,1\n');
    const a = await create(f);
    assert.equal(a.status, 202, JSON.stringify(a.json));
    assert.equal(a.json.data.status, 'UPLOADED');
    const b = await create(f);
    assert.equal(b.status, 409);
    assert.equal(b.json.code, 'FILE_ALREADY_USED');
  });

  test('validation reports every problem row, writes nothing, and a bad mapping is refused', async () => {
    const f = await file(
      [
        'sku,variant_code,quantity,note',
        'EGG-TRAY,,40,',
        'CHICKEN,WHOLE,12.5,',
        'CHICKEN,WHOLE,3,',
        'CHICKEN,,3,',
        'NOPE,,1,',
        'FEED-BAG,,1.5,',
        'FEED-BAG,,2,',
        '',
      ].join('\r\n'),
    );
    const job = (await create(f)).json.data;
    assert.equal((await validate(job.id, { mapping: { sku: 'nothing', quantity: 'quantity' } })).status, 422);
    assert.equal((await validate(job.id, { ...MAP, dryRun: false })).status, 422);
    const v = await validate(job.id);
    assert.equal(v.status, 200, JSON.stringify(v.json));
    assert.equal(v.json.data.status, 'VALIDATED');
    assert.equal(v.json.data.rowCount, 7);
    assert.equal(v.json.data.validRows, 3);
    assert.equal(v.json.data.rejectedRows, 4);
    assert.ok(v.json.data.validationToken.length >= 16);
    const byLine = Object.fromEntries(v.json.data.errors.map((e) => [e.line, e.code]));
    assert.deepEqual(byLine, { 4: 'DUPLICATE_IN_FILE', 5: 'VARIANT_REQUIRED', 6: 'PRODUCT_NOT_FOUND', 7: 'QUANTITY_PRECISION' });
    assert.deepEqual(await balances('EGG-TRAY'), [], 'validation posted nothing');
    const read = await call('GET', `/admin/imports/${job.id}`, { token: SA() });
    assert.equal(read.json.data.validationToken, undefined, 'the token is only in the answer to the validation');
    // validating again makes a new token and the old one stops working
    const again = await validate(job.id);
    assert.notEqual(again.json.data.validationToken, v.json.data.validationToken);
    const old = await commit(job.id, { validationToken: v.json.data.validationToken, confirmed: true });
    assert.equal(old.status, 409);
    assert.equal(old.json.code, 'VALIDATION_TOKEN_INVALID');
  });

  test('a file that is not text, has no rows or is too long fails with a reason and cannot be committed', async () => {
    const empty = (await create(await file('sku,quantity\n'))).json.data;
    const r = await validate(empty.id, { mapping: { sku: 'sku', quantity: 'quantity' } });
    assert.equal(r.json.data.status, 'FAILED');
    assert.equal(r.json.data.errors[0].code, 'NO_ROWS');
    const bytes = await storage.put(Buffer.from([0xff, 0xfe, 0x00, 0x41]));
    const bad = await file('x');
    await ctx.db.collection('fileAssets').updateOne({ _id: new ObjectId(bad) }, { $set: { storageKey: bytes } });
    const j = (await create(bad)).json.data;
    assert.equal((await validate(j.id)).json.data.errors[0].code, 'FILE_NOT_UTF8');
    assert.equal((await commit(j.id, { validationToken: 'x'.repeat(20), confirmed: true })).status, 409);
  });

  test('the commit needs the farm location to be validated, a confirmation, a recent second check and the token', async () => {
    const f = await file('sku,variant_code,quantity\nEGG-TRAY,,40\nCHICKEN,WHOLE,12.5\n');
    const job = (await create(f)).json.data;
    const v = (await validate(job.id)).json.data;
    const body = { validationToken: v.validationToken, confirmed: true };
    assert.equal((await commit(job.id, { ...body, confirmed: false })).status, 422);
    assert.equal((await commit(job.id, body, staff.GENERAL_MANAGER.token)).status, 403);
    assert.equal((await commit(job.id, { ...body, validationToken: 'z'.repeat(20) })).status, 409);
    const early = await commit(job.id, body);
    assert.equal(early.status, 409, JSON.stringify(early.json));
    assert.equal(early.json.code, 'LOCATION_NOT_VALIDATED');
    assert.deepEqual(await balances('EGG-TRAY'), []);
    // after the location is validated the job is still VALIDATED and the same token works
    const loc = await call('PUT', '/admin/inventory/location', {
      token: SA(),
      body: { name: 'Test farm', address: '1 Test Road, Test Town', validated: true },
    });
    assert.equal(loc.status, 200, JSON.stringify(loc.json));
    const done = await commit(job.id, body);
    assert.equal(done.status, 200, JSON.stringify(done.json));
    assert.equal(done.json.data.status, 'COMMITTED');
    assert.equal(done.json.data.committedRows, 2);
    assert.equal(done.json.data.validationToken, undefined);
    assert.equal((await balances('EGG-TRAY'))[0].onHandQuantity, '40');
    // a second commit (a retry) answers the same and posts nothing more
    const retry = await commit(job.id, body);
    assert.equal(retry.status, 200);
    assert.equal(retry.json.data.committedRows, 2);
    assert.equal((await balances('EGG-TRAY'))[0].onHandQuantity, '40');
    assert.equal((await audit('IMPORT_COMMITTED')).length, 1);
    assert.equal((await audit('IMPORT_VALIDATED')).length >= 1, true);
    assert.equal((await audit('IMPORT_CREATED')).length >= 1, true);
    // stock is never removed by undoing an import: it is corrected with a stock adjustment (D-0325)
    const refused = await rollback(job.id);
    assert.deepEqual([refused.status, refused.json.code], [409, 'ROLLBACK_NOT_AVAILABLE']);
  });

  test('stock that already has an opening balance is rejected on the next import, the rest still posts', async () => {
    const f = await file('sku,variant_code,quantity\nEGG-TRAY,,99\nFEED-BAG,,7\n');
    const job = (await create(f)).json.data;
    const v = (await validate(job.id)).json.data;
    assert.equal(v.validRows, 1);
    assert.equal(v.errors[0].code, 'OPENING_BALANCE_ALREADY_POSTED');
    const done = await commit(job.id, { validationToken: v.validationToken, confirmed: true });
    assert.equal(done.status, 200, JSON.stringify(done.json));
    assert.equal(done.json.data.committedRows, 1);
    assert.equal(done.json.data.rejectedRows, 1);
    assert.equal((await balances('EGG-TRAY'))[0].onHandQuantity, '40', 'the earlier opening balance was not touched');
    assert.equal((await balances('FEED-BAG'))[0].onHandQuantity, '7');
  });

  test('a price file is checked rule by rule, then published once: flat prices and quantity slabs (D-0254)', async () => {
    const at = new Date();
    const { insertedId: pin } = await ctx.db.collection('geoNodes').insertOne({
      type: 'PIN_CODE',
      code: '990001',
      parentId: new ObjectId(),
      nameEn: 'Test PIN',
      nameHi: 'हिंदी',
      active: true,
      sortOrder: 0,
      version: 1,
      createdAt: at,
      updatedAt: at,
    });
    await ctx.db
      .collection('products')
      .updateMany(
        { sku: { $in: ['EGG-TRAY', 'CHICKEN'] } },
        { $set: { serviceability: { pinCodeIds: [pin], customerTypes: ['TRADER', 'CUSTOMER'] }, gstRateBps: 500 } },
      );
    const head = 'sku,variant_code,customer_type,pin_code,price,min_quantity,max_quantity,effective_from';
    const f = await file(
      [
        head,
        'EGG-TRAY,,Customer,990001,182.50,,,', // 2: a flat price
        'CHICKEN,WHOLE,trader,990001,210,5,,', // 3: the open slab, written first
        'CHICKEN,WHOLE,trader,990001,220,1,5,', // 4: the first slab
        'EGG-TRAY,,TRADER,990001,170,,,', // 5 and 6: the same key twice
        'EGG-TRAY,,TRADER,990001,171,,,',
        'EGG-TRAY,,RESTAURANT,990001,170,,,', // 7: not served
        'FEED-BAG,,CUSTOMER,990001,10,,,', // 8: product serves no PIN code
        'CHICKEN,,CUSTOMER,999999,10,,,', // 9: unknown PIN code
        'CHICKEN,,CUSTOMER,990001,"1,200",,,', // 10: a comma is not guessed at
        'CHICKEN,,CUSTOMER,990001,10,,,2001-01-01', // 11: a past day
      ].join('\n'),
    );
    const map = {
      mapping: {
        sku: 'sku',
        variantCode: 'variant_code',
        customerType: 'customer_type',
        pinCode: 'pin_code',
        price: 'price',
        minQuantity: 'min_quantity',
        maxQuantity: 'max_quantity',
        effectiveFrom: 'effective_from',
      },
    };
    const made = await call('POST', '/admin/imports', { token: SA(), body: { importType: 'PRICES', fileAssetId: f }, headers: idem() });
    assert.equal(made.status, 202, JSON.stringify(made.json));
    const job = made.json.data;
    assert.equal((await validate(job.id, { mapping: { sku: 'sku', price: 'price' } })).status, 422, 'required columns');
    const v = (await validate(job.id, map)).json.data;
    assert.equal(v.status, 'VALIDATED', JSON.stringify(v));
    assert.deepEqual([v.rowCount, v.validRows, v.rejectedRows], [10, 3, 7]);
    assert.deepEqual(Object.fromEntries(v.errors.map((e) => [e.line, e.code])), {
      5: 'DUPLICATE_IN_FILE',
      6: 'DUPLICATE_IN_FILE',
      7: 'PRODUCT_DOES_NOT_SERVE_THIS_CUSTOMER_TYPE',
      8: 'PRODUCT_DOES_NOT_SERVE_THIS_PIN_CODE',
      9: 'PIN_CODE_NOT_FOUND_OR_INACTIVE',
      10: 'PRICE_NOT_VALID',
      11: 'EFFECTIVE_FROM_IN_PAST',
    });
    const rules = () => ctx.db.collection('priceRules').find({}).sort({ customerType: 1 }).toArray();
    assert.equal((await rules()).length, 0, 'validation wrote no price');
    const body = { validationToken: v.validationToken, confirmed: true };
    const done = await commit(job.id, body);
    assert.equal(done.status, 200, JSON.stringify(done.json));
    assert.deepEqual([done.json.data.committedRows, done.json.data.rejectedRows], [3, 7]);
    const stored = await rules();
    assert.deepEqual(
      stored.map((r) => [r.customerType, r.state, r.unitPricePaise, r.quantitySlabs.map((x) => x.unitPricePaise)]),
      [
        ['CUSTOMER', 'PUBLISHED', 18250, []],
        ['TRADER', 'PUBLISHED', null, [22000, 21000]],
      ],
    );
    assert.equal((await audit('pricing.rule.publish')).length, 2);
    assert.equal((await commit(job.id, body)).json.data.committedRows, 3, 'a retry answers the same');
    assert.equal((await rules()).length, 2);
    // a second file for a time that already has a price is refused at the check
    const again = await file(`${head}\nEGG-TRAY,,CUSTOMER,990001,190,,,\n`);
    const next = (
      await call('POST', '/admin/imports', { token: SA(), body: { importType: 'PRICES', fileAssetId: again }, headers: idem() })
    ).json.data;
    assert.equal((await validate(next.id, map)).json.data.errors[0].code, 'PRICE_WINDOW_OVERLAP');

    // undoing the batch (D-0325): a price in force is ended now, one that has not started is cancelled
    const [flat] = await rules();
    await ctx.db.collection('priceRules').updateOne({ _id: flat._id }, { $set: { effectiveFrom: new Date(Date.now() - 1000) } });
    const res = await rollback(job.id);
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.deepEqual(undone(res), ['ROLLED_BACK', 3, 0, false]);
    const after = await rules();
    assert.deepEqual(
      after.map((r) => [r.customerType, r.state, r.effectiveTo !== null]),
      [
        ['CUSTOMER', 'PUBLISHED', true],
        ['TRADER', 'CANCELLED', false],
      ],
    );
    assert.equal((await audit('pricing.rule.end')).length, 1);
    assert.equal((await audit('pricing.rule.cancel')).length, 1);
    assert.equal(await ctx.db.collection('priceHistory').countDocuments({ action: 'CANCEL', reason: 'Wrong file' }), 1);
    assert.equal((await rollback(job.id)).json.data.rolledBackRows, 3, 'again changes nothing');
    assert.equal((await validate(next.id, map)).json.data.validRows, 1, 'the time is free for a corrected price');
  });

  test('a product file is checked row by row, then each passing row becomes one draft product, once (D-0263)', async () => {
    const raw = (name, doc) => ctx.db.collection(name).insertOne(doc, { bypassDocumentValidation: true });
    await raw('categories', { code: 'EGGS', name: bi('Eggs'), status: 'PUBLISHED' });
    await raw('categories', { code: 'OLD', name: bi('Old'), status: 'INACTIVE' });
    await raw('geoNodes', { type: 'PIN_CODE', code: '990077', name: bi('Pin'), active: true, parentId: new ObjectId() });
    const head =
      'sku,name_en,name_hi,category_code,unit_code,visibility,customer_types,pin_codes,tax_code,gst_percent,description_en,description_hi';
    const rows = [
      'new-eggs,Brown eggs,भूरे अंडे,eggs,tray,,trader; shop owner,990077,0407,0,Fresh,ताज़े', // 2
      'NEW-HEN,Hen,मुर्गी,EGGS,KG,HIDDEN,,,,,,', // 3
      'NEW-HEN,Hen again,मुर्गी,EGGS,KG,,,,,,,', // 4
      'EGG-TRAY,Taken,लिया,EGGS,TRAY,,,,,,,', // 5
      'X-1,No category,कोई,OLD,TRAY,,,,,,,', // 6
      'X-2,No unit,कोई,EGGS,BOX,,,,,,,', // 7
      'X-3,No pin,कोई,EGGS,TRAY,,,990078,,,,', // 8
      'X-4,Bad type,कोई,EGGS,TRAY,,WHOLESALER,,,,,', // 9
      'X-5,Bad rate,कोई,EGGS,TRAY,,,,,101,,', // 10
      'X-6,One language,कोई,EGGS,TRAY,,,,,,Only English,', // 11
      'X-7,,,EGGS,TRAY,,,,,,,', // 12
    ];
    const f = await file(`${head}\n${rows.join('\n')}\n`);
    const made = await call('POST', '/admin/imports', { token: SA(), body: { importType: 'PRODUCTS', fileAssetId: f }, headers: idem() });
    assert.equal(made.status, 202, JSON.stringify(made.json));
    const id = made.json.data.id;
    const mapping = Object.fromEntries([
      ['sku', 'sku'],
      ['nameEn', 'name_en'],
      ['nameHi', 'name_hi'],
      ['categoryCode', 'category_code'],
      ['unitCode', 'unit_code'],
      ['visibility', 'visibility'],
      ['customerTypes', 'customer_types'],
      ['pinCodes', 'pin_codes'],
      ['taxCode', 'tax_code'],
      ['gstPercent', 'gst_percent'],
      ['descriptionEn', 'description_en'],
      ['descriptionHi', 'description_hi'],
    ]);
    const count = () => ctx.db.collection('products').countDocuments({});
    const before = await count();
    const v = (await validate(id, { mapping })).json.data;
    assert.equal(v.status, 'VALIDATED', JSON.stringify(v));
    assert.deepEqual([v.rowCount, v.validRows, v.rejectedRows], [11, 2, 9]);
    assert.deepEqual(Object.fromEntries(v.errors.map((e) => [e.line, e.code])), {
      4: 'DUPLICATE_IN_FILE',
      5: 'SKU_IN_USE',
      6: 'CATEGORY_NOT_FOUND',
      7: 'UNIT_NOT_FOUND',
      8: 'PIN_CODE_NOT_FOUND_OR_INACTIVE',
      9: 'CUSTOMER_TYPES_NOT_VALID',
      10: 'RATE_RANGE',
      11: 'NAME_BOTH_LANGUAGES',
      12: 'FIELD_REQUIRED',
    });
    assert.equal(await count(), before, 'validation created nothing');
    const body = { validationToken: v.validationToken, confirmed: true };
    const done = await commit(id, body);
    assert.equal(done.status, 200, JSON.stringify(done.json));
    assert.deepEqual([done.json.data.committedRows, done.json.data.rejectedRows], [2, 9]);
    assert.equal(await count(), before + 2);
    const eggs = await ctx.db.collection('products').findOne({ sku: 'NEW-EGGS' });
    assert.deepEqual(
      [eggs.status, eggs.unitCode, eggs.gstRateBps, eggs.taxCode, eggs.serviceability.customerTypes, eggs.serviceability.pinCodeIds.length],
      ['DRAFT', 'TRAY', 0, '0407', ['TRADER', 'SHOP_OWNER'], 1],
    );
    const hen = await ctx.db.collection('products').findOne({ sku: 'NEW-HEN' });
    assert.deepEqual([hen.visibility, hen.gstRateBps, hen.taxCode, hen.serviceability.customerTypes], ['HIDDEN', null, null, []]);
    assert.equal((await commit(id, body)).json.data.committedRows, 2, 'a retry answers the same');
    // a commit that stopped half way is run again: what was already created is not reported as a failure
    await ctx.db
      .collection('importJobs')
      .updateOne(
        { _id: new ObjectId(id) },
        { $set: { status: 'VALIDATED', tokenHash: crypto.createHash('sha256').update(v.validationToken).digest('hex') } },
      );
    const replay = await commit(id, body);
    assert.equal(replay.status, 200, JSON.stringify(replay.json));
    assert.deepEqual([replay.json.data.committedRows, replay.json.data.rejectedRows], [2, 9]);
    assert.equal(await count(), before + 2);

    // undoing the batch (D-0325): a product changed since the import is kept, and can be removed once it is as it was
    const products = ctx.db.collection('products');
    await products.updateOne({ sku: 'NEW-HEN' }, { $set: { version: 2 } });
    assert.equal((await rollback(id, staff.GENERAL_MANAGER.token)).status, 403);
    assert.equal((await rollback(id, SA(), { confirmed: true, reason: ' ' })).status, 422);
    assert.equal((await rollback(id, SA(), { confirmed: false, reason: 'Wrong file' })).status, 422);
    assert.equal(await count(), before + 2);
    const first = await rollback(id);
    assert.equal(first.status, 200, JSON.stringify(first.json));
    assert.deepEqual(undone(first), ['ROLLED_BACK', 1, 1, true]);
    assert.deepEqual(
      first.json.data.errors.filter((e) => e.field === 'rollback').map((e) => [e.line, e.code]),
      [[3, 'KEPT_CHANGED_SINCE_IMPORT']],
    );
    assert.equal(await products.countDocuments({ sku: 'NEW-EGGS' }), 0);
    await products.updateOne({ sku: 'NEW-HEN' }, { $set: { version: 1 } });
    // something that uses the product keeps it too
    const imported = await products.findOne({ sku: 'NEW-HEN' });
    await ctx.db.collection('inventoryMovements').insertOne({ productId: imported._id }, { bypassDocumentValidation: true });
    assert.equal((await rollback(id)).json.data.errors.at(-1).code, 'KEPT_IN_USE');
    await ctx.db.collection('inventoryMovements').deleteOne({ productId: imported._id });
    assert.deepEqual(undone(await rollback(id)), ['ROLLED_BACK', 2, 0, false]);
    assert.equal(await count(), before);
    assert.equal((await audit('catalogue.product.remove_imported')).length, 2);
    assert.equal((await audit('IMPORT_ROLLED_BACK')).filter((a) => a.targetId === id).length, 3);
  });

  test('the job list shows the newest first and pages', async () => {
    const page1 = await call('GET', '/admin/imports?limit=2', { token: SA() });
    assert.equal(page1.status, 200, JSON.stringify(page1.json));
    assert.equal(page1.json.items.length, 2);
    assert.ok(page1.json.nextCursor);
    const page2 = await call('GET', `/admin/imports?limit=2&cursor=${page1.json.nextCursor}`, { token: SA() });
    assert.equal(page2.status, 200);
    assert.notEqual(page2.json.items[0].id, page1.json.items[0].id);
    assert.equal((await call('GET', '/admin/imports/zzz', { token: SA() })).status, 404);
  });

  test('customer opening balances: a dry run writes nothing, posting enters each address once (D-0286)', async () => {
    const at = new Date();
    const { insertedId: userId } = await ctx.db.collection('users').insertOne({
      principalType: 'CUSTOMER',
      email: 'Old.Buyer@example.test',
      emailKey: 'old.buyer@example.test',
      accountStatus: 'ACTIVE',
      failedLoginCount: 0,
      authVersion: 1,
      createdAt: at,
      updatedAt: at,
    });
    const address = async (label, pinCode) =>
      ctx.db.collection('customerAddresses').insertOne({
        customerUserId: userId,
        label,
        contactName: 'Old Buyer',
        addressLine1: '1 Test Road',
        stateId: new ObjectId(),
        districtId: new ObjectId(),
        talukaId: new ObjectId(),
        villageCityId: new ObjectId(),
        pinCodeId: new ObjectId(),
        pinCode,
        isDefault: false,
        isActive: true,
        version: 1,
        createdAt: at,
        updatedAt: at,
      });
    await address('Shop', '455001');
    await address('Godown', '455001');
    await address('Home', '452001');
    const who = 'old.buyer@example.test';
    const f = await file(
      [
        'email,pin,label,amount,type,date,note',
        `OLD.BUYER@example.test,452001,,1500.50,due,2026-01-31,From the old book`,
        `${who},455001,Shop,200,ADVANCE,2026-01-31,`,
        `${who},455001,,10,DUE,2026-01-31,`,
        `${who},452001,,10,DUE,2026-01-31,`,
        `nobody@example.test,452001,,10,DUE,2026-01-31,`,
        `${who},400001,,10,DUE,2026-01-31,`,
        `${who},452001,,"1,500",DUE,2026-01-31,`,
        `${who},452001,,10,OWES,2026-01-31,`,
        `${who},452001,,10,DUE,2026-02-30,`,
        `${who},452001,,10,DUE,2999-01-01,`,
      ].join('\r\n'),
    );
    const mapping = {
      email: 'email',
      pinCode: 'pin',
      addressLabel: 'label',
      amount: 'amount',
      balanceType: 'type',
      asOfDate: 'date',
      note: 'note',
    };
    const make = (fileAssetId) =>
      call('POST', '/admin/imports', { token: SA(), body: { importType: 'LEDGER_OPENING', fileAssetId }, headers: idem() });
    const created = await make(f);
    assert.equal(created.status, 202, JSON.stringify(created.json));
    const id = created.json.data.id;
    const v = (await validate(id, { mapping })).json.data;
    assert.equal(v.status, 'VALIDATED', JSON.stringify(v));
    assert.deepEqual([v.rowCount, v.validRows, v.rejectedRows], [10, 2, 8]);
    assert.deepEqual(Object.fromEntries(v.errors.map((e) => [e.line, e.code])), {
      4: 'ADDRESS_LABEL_NEEDED',
      5: 'DUPLICATE_IN_FILE',
      6: 'CUSTOMER_NOT_FOUND',
      7: 'ADDRESS_NOT_FOUND',
      8: 'AMOUNT_NOT_VALID',
      9: 'BALANCE_TYPE_NOT_VALID',
      10: 'DATE_NOT_VALID',
      11: 'DATE_IN_THE_FUTURE',
    });
    assert.equal(await ctx.db.collection('ledgerAccounts').countDocuments({}), 0, 'a dry run creates no statement');
    const done = await commit(id, { validationToken: v.validationToken, confirmed: true });
    assert.equal(done.status, 200, JSON.stringify(done.json));
    assert.deepEqual([done.json.data.committedRows, done.json.data.rejectedRows], [2, 8]);
    const entries = await ctx.db.collection('ledgerEntries').find({ customerUserId: userId }).sort({ amountPaise: 1 }).toArray();
    assert.deepEqual(
      entries.map((e) => [e.entryType, e.side, Number(e.amountPaise), e.txnAt.toISOString()]),
      [
        ['OPENING_BALANCE', 'CREDIT', 20000, '2026-01-30T18:30:00.000Z'],
        ['OPENING_BALANCE', 'DEBIT', 150050, '2026-01-30T18:30:00.000Z'],
      ],
    );
    assert.equal(entries[1].description, 'From the old book');
    // the same rows in another file are refused: an address has one opening balance
    const again = (await make(await file(`email,pin,amount,type,date\n${who},452001,9,DUE,2026-01-31\n`))).json.data;
    const second = (await validate(again.id, { mapping: { ...mapping, addressLabel: undefined, note: undefined } })).json.data;
    assert.equal(second.errors[0].code, 'OPENING_BALANCE_EXISTS');
    assert.equal((await audit('LEDGER_OPENING_BALANCE_ADDED')).length, 2);
  });

  test('supplier opening balances: a dry run adds no supplier, and each balance is entered once (D-0298)', async () => {
    const csv = [
      'supplier,amount,balance_type,as_of_date,note',
      'Sample Feed Mill,12000.50,owed,2026-01-31,From the old book',
      'Sample Hatchery,300,ADVANCE,2026-01-31,',
      'sample feed mill,5,OWED,2026-01-31,',
      'X,5,OWED,2026-01-31,',
      'Sample Vet,"1,500",OWED,2026-01-31,',
      'Sample Vet,5,DUE,2026-01-31,',
      'Sample Vet,5,OWED,2999-01-01,',
    ].join('\r\n');
    const mapping = { supplier: 'supplier', amount: 'amount', balanceType: 'balance_type', asOfDate: 'as_of_date', note: 'note' };
    const make = async (text) =>
      call('POST', '/admin/imports', {
        token: SA(),
        body: { importType: 'SUPPLIER_OPENING', fileAssetId: await file(text) },
        headers: idem(),
      });
    const before = await ctx.db.collection('bookAccounts').countDocuments({});
    const created = await make(csv);
    assert.equal(created.status, 202, JSON.stringify(created.json));
    const id = created.json.data.id;
    const v = (await validate(id, { mapping })).json.data;
    assert.equal(v.status, 'VALIDATED', JSON.stringify(v));
    assert.deepEqual([v.rowCount, v.validRows, v.rejectedRows], [7, 2, 5]);
    assert.deepEqual(Object.fromEntries(v.errors.map((e) => [e.line, e.code])), {
      4: 'DUPLICATE_IN_FILE',
      5: 'NAME_LENGTH',
      6: 'AMOUNT_NOT_VALID',
      7: 'BALANCE_TYPE_NOT_VALID',
      8: 'DATE_IN_THE_FUTURE',
    });
    assert.equal(await ctx.db.collection('bookAccounts').countDocuments({}), before, 'a dry run adds no supplier');
    const done = await commit(id, { validationToken: v.validationToken, confirmed: true });
    assert.equal(done.status, 200, JSON.stringify(done.json));
    assert.deepEqual([done.json.data.committedRows, done.json.data.rejectedRows], [2, 5]);
    const mill = await ctx.db.collection('bookAccounts').findOne({ nameKey: 'sample feed mill' });
    const entries = await ctx.db.collection('bookEntries').find({ accountId: mill._id }).toArray();
    assert.deepEqual(
      entries.map((e) => [e.entryType, e.side, Number(e.amountPaise), e.description]),
      [['OPENING_BALANCE', 'CREDIT', 1200050, 'From the old book']],
    );
    const again = (await make('supplier,amount,balance_type,as_of_date\nSample Hatchery,9,OWED,2026-01-31\n')).json.data;
    const second = (await validate(again.id, { mapping: { ...mapping, note: undefined } })).json.data;
    assert.equal(second.errors[0].code, 'OPENING_BALANCE_EXISTS');
    // every refused row is listed, so the reject file made from the list is complete (D-0299)
    const many = (await make(`supplier,amount,balance_type,as_of_date\n${'X,1,OWED,2026-01-31\n'.repeat(150)}`)).json.data;
    const all = (await validate(many.id, { mapping: { ...mapping, note: undefined } })).json.data;
    assert.deepEqual([all.rejectedRows, all.errors.length], [150, 150]);
  });

  // One served place with PIN code 455001, and a switched-off one with 455002.
  async function area() {
    const nodes = ctx.db.collection('geoNodes');
    const add = async (type, parentId, code, active = true) =>
      (
        await nodes.insertOne({
          type,
          parentId,
          code,
          nameEn: `Sample ${type}`,
          nameHi: 'नमूना',
          active,
          sortOrder: 0,
          version: 1,
          createdAt: new Date(),
          updatedAt: new Date(),
        })
      ).insertedId;
    const state = await add('STATE', null, 'ST1');
    const district = await add('DISTRICT', state, 'DI1');
    const taluka = await add('TALUKA', district, 'TA1');
    const served = await add('VILLAGE_CITY', taluka, 'VI1');
    const closed = await add('VILLAGE_CITY', taluka, 'VI2', false);
    const pin = await add('PIN_CODE', served, '455001');
    await add('PIN_CODE', closed, '455002');
    return { pin };
  }

  test('customers become drafts: a dry run writes nothing, each passing row is one draft, and the file is not kept (D-0318)', async () => {
    const { pin } = await area();
    const head = 'full_name,mobile,email,business_name,customer_types,address_line1,pin_code';
    const row = (over = {}) => {
      const r = {
        fullName: 'Sample Trader',
        mobile: '9876500001',
        email: 'trader@example.test',
        businessName: 'Sample Traders',
        types: 'trader;shop owner',
        address: '12 Sample Road',
        pin: '455001',
        ...over,
      };
      return [r.fullName, r.mobile, r.email, r.businessName, r.types, r.address, r.pin].join(',');
    };
    const other = (n) => ({ mobile: `98765001${n}`, email: `row${n}@example.test` });
    const staffEmail = (await ctx.db.collection('users').findOne({ _id: new ObjectId(staff.GENERAL_MANAGER.id) })).email;
    const csv = [
      head,
      row(), // line 2
      row({ ...other('10'), types: 'CUSTOMER' }), // 3
      row({ ...other('11'), mobile: '12345' }), // 4
      row({ ...other('12'), types: 'WHOLESALER' }), // 5
      row({ ...other('13'), pin: '455002' }), // 6: switched off
      row({ ...other('14'), pin: '999999' }), // 7
      row({ ...other('15'), email: 'TRADER@example.test' }), // 8
      row({ ...other('16'), email: staffEmail }), // 9
      row({ ...other('17'), address: 'x' }), // 10
      row({ ...other('19'), businessName: '' }), // 11
    ].join('\r\n');
    const mapping = {
      fullName: 'full_name',
      mobile: 'mobile',
      email: 'email',
      businessName: 'business_name',
      customerTypes: 'customer_types',
      addressLine1: 'address_line1',
      pinCode: 'pin_code',
    };
    const assetId = await file(csv);
    const { storageKey } = await ctx.db.collection('fileAssets').findOne({ _id: new ObjectId(assetId) });
    const created = await call('POST', '/admin/imports', {
      token: SA(),
      body: { importType: 'CUSTOMERS', fileAssetId: assetId },
      headers: idem(),
    });
    assert.equal(created.status, 202, JSON.stringify(created.json));
    const id = created.json.data.id;
    const drafts = () => ctx.db.collection('users').countDocuments({ principalType: 'CUSTOMER', accountStatus: 'DRAFT' });
    const before = await drafts();
    const v = (await validate(id, { mapping })).json.data;
    assert.equal(v.status, 'VALIDATED', JSON.stringify(v));
    assert.deepEqual([v.rowCount, v.validRows, v.rejectedRows], [10, 2, 8]);
    assert.deepEqual(Object.fromEntries(v.errors.map((e) => [e.line, `${e.field}:${e.code}`])), {
      4: 'mobile:MOBILE_NOT_VALID',
      5: 'customerTypes:CUSTOMER_TYPES_NOT_VALID',
      6: 'pinCode:PIN_CODE_NOT_FOUND_OR_INACTIVE',
      7: 'pinCode:PIN_CODE_NOT_FOUND_OR_INACTIVE',
      8: 'email:DUPLICATE_IN_FILE',
      9: 'email:ACCOUNT_EXISTS',
      10: 'addressLine1:TEXT_TOO_SHORT',
      11: 'businessName:FIELD_REQUIRED',
    });
    assert.equal(await drafts(), before, 'a dry run makes no draft');

    const done = await commit(id, { validationToken: v.validationToken, confirmed: true });
    assert.equal(done.status, 200, JSON.stringify(done.json));
    assert.deepEqual([done.json.data.committedRows, done.json.data.rejectedRows], [2, 8]);
    assert.equal(await drafts(), before + 2);
    const user = await ctx.db.collection('users').findOne({ emailKey: 'trader@example.test' });
    assert.equal(user.passwordHash, null, 'no password: the customer sets it');
    assert.equal(await ctx.db.collection('consentRecords').countDocuments({ userId: user._id }), 0, 'no consent is assumed');
    const profile = await ctx.db.collection('customerProfiles').findOne({ userId: user._id });
    assert.equal(profile.approval.status, 'DRAFT');
    assert.deepEqual(profile.requestedCustomerTypes, ['TRADER', 'SHOP_OWNER']);
    assert.equal(String(profile.primaryPinCodeId), String(pin));
    const listed = await call('GET', '/admin/onboarding/drafts', { token: SA() });
    assert.ok(
      listed.json.items.some((d) => d.id === String(user._id)),
      'the draft is on the assisted sign-up list',
    );

    const job = await ctx.db.collection('importJobs').findOne({ _id: new ObjectId(id) });
    assert.deepEqual(job.rows, [], 'the personal details are not kept with the job');
    await assert.rejects(storage.read('assets', storageKey, { maxBytes: 100000 }), 'nor is the file');
    const again = await commit(id, { validationToken: v.validationToken, confirmed: true });
    assert.equal(again.status, 200);
    assert.equal(await drafts(), before + 2, 'posting again makes nothing');

    // undoing the batch (D-0325): a finished account is kept, an untouched draft goes with everything it left
    await ctx.db.collection('users').updateOne({ _id: user._id }, { $set: { accountStatus: 'ACTIVE' } });
    const res = await rollback(id);
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.deepEqual(undone(res), ['ROLLED_BACK', 1, 1, true]);
    assert.equal(res.json.data.errors.at(-1).code, 'KEPT_ACCOUNT_IN_USE');
    assert.equal(await drafts(), before);
    assert.equal(await ctx.db.collection('users').countDocuments({ emailKey: 'trader@example.test' }), 1);
    await ctx.db.collection('users').updateOne({ _id: user._id }, { $set: { accountStatus: 'DRAFT' } });
    assert.deepEqual(undone(await rollback(id)), ['ROLLED_BACK', 2, 0, false]);
    for (const [name, field] of [
      ['users', '_id'],
      ['customerProfiles', 'userId'],
      ['customerAddresses', 'customerUserId'],
    ])
      assert.equal(await ctx.db.collection(name).countDocuments({ [field]: user._id }), 0, name);
  });

  test('a customer file that is never posted is emptied after the draft period (D-0318)', async () => {
    const assetId = await file('full_name\nSample Person\n');
    const { storageKey } = await ctx.db.collection('fileAssets').findOne({ _id: new ObjectId(assetId) });
    const created = await call('POST', '/admin/imports', {
      token: SA(),
      body: { importType: 'CUSTOMERS', fileAssetId: assetId },
      headers: idem(),
    });
    const id = created.json.data.id;
    const day = 24 * 60 * 60 * 1000;
    assert.equal((await purgeUnpostedCustomerImports({ db: ctx.db, storage, days: 30 })).purged, 0, 'a new file is left alone');
    const later = () => new Date(Date.now() + 31 * day);
    assert.equal((await purgeUnpostedCustomerImports({ db: ctx.db, storage, days: 30, clock: later })).purged, 1);
    await assert.rejects(storage.read('assets', storageKey, { maxBytes: 100 }));
    const job = await ctx.db.collection('importJobs').findOne({ _id: new ObjectId(id) });
    assert.equal(job.status, 'FAILED');
    assert.equal((await purgeUnpostedCustomerImports({ db: ctx.db, storage, days: 30, clock: later })).purged, 0);
  });
});
