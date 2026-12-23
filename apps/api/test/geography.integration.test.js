// The location master end to end over real HTTP against the composed app and a real MongoDB replica set: who may read and write,
// the chain rules, the public pickers, deactivation, optimistic concurrency, the registration check, the import service and the
// import command-line tool. Locally these SKIP when MONGODB_URI is unset. In CI (KPF_REQUIRE_DB=1) a missing database fails instead.
//
// EVERY PLACE NAME, CODE AND PIN CODE BELOW IS SYNTHETIC TEST DATA. Nothing here says anything about where the farm sells: the owner
// has supplied no PIN coverage and the shipped list is empty. The numbers are not meant to be real PIN codes.
import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { ObjectId } from 'mongodb';
import { geographyRules as rules, totp } from '@kpf/shared';
import { loadEnv } from '../src/config/env.js';
import { buildApp } from '../src/compose.js';
import { connect } from '../src/db/client.js';
import { ensureCollections } from '../src/db/indexes.js';
import { createConformanceMiddleware } from '../src/http/response-conformance.js';
import { createLogger } from '../src/logging/logger.js';
import { hashPassword } from '../src/security/passwords.js';
import { createGeographyService, NO_ORDERS_MODULE_YET_GUARD } from '../src/services/geography-service.js';

const URI = process.env.MONGODB_URI;
if (process.env.KPF_REQUIRE_DB === '1' && !URI) {
  test('MongoDB integration tests must not be skipped in CI', () => assert.fail('KPF_REQUIRE_DB=1 but MONGODB_URI is not set'));
}

const PASSWORD = 'correct horse battery staple 7';
const MANAGER_PASSWORD = 'general manager pass 4455';
const rand = (n) => crypto.randomBytes(n).toString('hex');
const execFileAsync = promisify(execFile);
const CLI = fileURLToPath(new URL('../scripts/import-geography.js', import.meta.url));
const SHIPPED_LIST = fileURLToPath(new URL('../../../data/geography/geo-master.csv', import.meta.url));
const HEADER = rules.GEO_CSV_HEADER;
const ZWSP = String.fromCharCode(0x200b);

describe('location master on a real replica set', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
  let ctx;
  let dbName;
  let server;
  let base;
  let workDir;
  let ipCounter = 10;
  let service;
  const conformance = createConformanceMiddleware();
  const logLines = [];
  const log = createLogger({ write: (line) => logLines.push(line), service: 'kpf-test' });
  const users = () => ctx.db.collection('users');
  const nodes = () => ctx.db.collection('geoNodes');
  const stored = (type, code) => nodes().findOne({ type, code });
  const audits = (filter) => ctx.db.collection('auditEvents').find(filter).sort({ _id: 1 }).toArray();

  before(async () => {
    assert.notEqual(process.env.NODE_ENV, 'production', 'never run integration tests against production');
    dbName = `kpf_test_${crypto.randomBytes(6).toString('hex')}`;
    workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'kpf-geo-it-'));
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-geography' });
    await ensureCollections(ctx.db);
    const env = loadEnv({ NODE_ENV: 'test', TRUST_PROXY_HOPS: '1', ASSET_STORAGE_DIR: path.join(workDir, 'assets') });
    const app = buildApp({ env, db: ctx.db, client: ctx.client, version: 'test', responseCheck: conformance.middleware, log });
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}/api/v1`;
    service = createGeographyService({ client: ctx.client, db: ctx.db, areaGuard: NO_ORDERS_MODULE_YET_GUARD });
  });
  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    if (ctx) {
      if (dbName.startsWith('kpf_test_')) await ctx.db.dropDatabase();
      await ctx.close();
    }
    if (workDir) await fsp.rm(workDir, { recursive: true, force: true });
  });

  const newIp = () => `10.3.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
  async function call(method, urlPath, { body, token, ip = newIp(), headers = {} } = {}) {
    const res = await fetch(base + urlPath, {
      method,
      headers: {
        'X-Forwarded-For': ip,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { raw: text };
    }
    return { status: res.status, json, headers: res.headers };
  }

  async function manager(role) {
    const mandatory = ['SUPER_ADMIN', 'GENERAL_MANAGER'].includes(role);
    const email = `${role.toLowerCase()}-${rand(4)}@example.test`;
    const { insertedId } = await users().insertOne({
      principalType: 'MANAGEMENT',
      fullName: 'Test Manager',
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
      mfaRequired: mandatory,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const login = await call('POST', '/auth/admin/login', { body: { email, password: MANAGER_PASSWORD, deviceName: 'office pc' } });
    assert.equal(login.status, 200, JSON.stringify(login.json));
    const t = login.json.data.session.accessToken;
    if (!mandatory) return { id: String(insertedId), token: t };
    const enrol = await call('POST', '/auth/admin/mfa/enrol', { token: t, body: { factor: 'TOTP' } });
    assert.equal(enrol.status, 200, JSON.stringify(enrol.json));
    const confirm = await call('POST', '/auth/admin/mfa/confirm', {
      token: t,
      body: { challengeId: enrol.json.data.challengeId, code: totp.totp(enrol.json.data.provisioning.secret, Date.now()) },
    });
    assert.equal(confirm.status, 200, JSON.stringify(confirm.json));
    return { id: String(insertedId), token: t };
  }
  async function customer() {
    const email = `geo-${rand(4)}@example.test`;
    await users().insertOne({
      principalType: 'CUSTOMER',
      fullName: 'Geo Buyer',
      email,
      emailKey: email,
      emailVerifiedAt: new Date(),
      passwordHash: await hashPassword(PASSWORD),
      managementRole: null,
      accountStatus: 'ACTIVE',
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: null,
      authVersion: 1,
      mfaRequired: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const login = await call('POST', '/auth/login', { body: { identifier: email, password: PASSWORD, deviceName: 'phone' } });
    assert.equal(login.status, 200, JSON.stringify(login.json));
    return { token: login.json.data.accessToken };
  }

  const nodeBody = (level, code, parentId, over = {}) => ({
    level,
    code,
    name: { en: `Test ${level} ${code}`, hi: `परीक्षण ${code}` },
    parentId,
    status: 'ACTIVE',
    ...over,
  });
  const create = (who, level, code, parentId, over) =>
    call('POST', '/admin/geo/nodes', { token: who.token, body: nodeBody(level, code, parentId, over) });
  async function created(who, level, code, parentId, over) {
    const r = await create(who, level, code, parentId, over);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    return r.json.data;
  }
  // State -> District -> Taluka -> Village/City -> PIN code, all active.
  async function chain(who, tag, pin) {
    const state = await created(who, 'STATE', `S${tag}`, null);
    const district = await created(who, 'DISTRICT', `D${tag}`, state.id);
    const taluka = await created(who, 'TALUKA', `T${tag}`, district.id);
    const village = await created(who, 'VILLAGE_CITY', `V${tag}`, taluka.id);
    const pinNode = await created(who, 'PIN_CODE', pin, village.id);
    return { state, district, taluka, village, pin: pinNode };
  }
  const patch = (who, node, version, changes = {}, headers = {}) =>
    call('PATCH', `/admin/geo/nodes/${node.id}`, {
      token: who.token,
      headers: version === null ? headers : { 'If-Match': `"${version}"`, ...headers },
      body: {
        level: node.level,
        code: node.code,
        name: node.name,
        parentId: node.parentId ?? null,
        status: node.status,
        ...changes,
      },
    });
  const registration = (c, over = {}) => ({
    fullName: 'Test Buyer',
    mobile: `9${String(crypto.randomInt(0, 1e9)).padStart(9, '0')}`,
    email: `buyer-${rand(5)}@example.test`,
    password: PASSWORD,
    businessName: 'Test Traders',
    customerTypesRequested: ['TRADER'],
    address: {
      stateId: c.state.id,
      districtId: c.district.id,
      talukaId: c.taluka.id,
      villageCityId: c.village.id,
      pinCodeId: c.pin.id,
      addressLine1: '12 Test Road',
    },
    consent: { accepted: true, termsVersion: 't1', privacyNoticeVersion: 'p1', language: 'en' },
    ...over,
  });
  const register = (body) => call('POST', '/auth/customer/register', { body });
  const codes = (items) => items.map((i) => i.code);

  let sa;
  let gm;
  let am;

  describe('an EMPTY master (as shipped)', () => {
    test('every picker answers an empty list and registration is refused: nothing is served until someone adds places', async () => {
      assert.equal(await nodes().countDocuments(), 0);
      const states = await call('GET', '/geo/states');
      assert.equal(states.status, 200);
      assert.deepEqual(states.json.items, []);
      assert.equal(states.json.nextCursor, null);
      const someId = new ObjectId().toHexString();
      for (const [p, q] of [
        ['districts', 'stateId'],
        ['talukas', 'districtId'],
        ['villages', 'talukaId'],
        ['pincodes', 'villageCityId'],
      ]) {
        const r = await call('GET', `/geo/${p}?${q}=${someId}`);
        assert.equal(r.status, 200, p);
        assert.deepEqual(r.json.items, [], p);
      }
      const unknown = Object.fromEntries(
        ['state', 'district', 'taluka', 'village', 'pin'].map((k) => [k, { id: new ObjectId().toHexString() }]),
      );
      const reg = await register(registration(unknown));
      assert.equal(reg.status, 422);
      assert.equal(reg.json.code, 'PIN_NOT_SERVICEABLE', JSON.stringify(reg.json));
      assert.equal(
        await users().countDocuments({ principalType: 'CUSTOMER', fullName: 'Test Buyer' }),
        0,
        'a refused registration stores nothing',
      );
    });

    test('the file shipped with the project holds the one served place, and a preview writes nothing', async () => {
      const text = await fsp.readFile(SHIPPED_LIST, 'utf8');
      const preview = await service.previewImport(text);
      assert.equal(preview.fileError, undefined);
      assert.deepEqual(preview.counts, { rows: 5, creates: 5, updates: 0, unchanged: 0, statusNotApplied: 0, rejected: 0, warnings: 0 });
      assert.equal(await nodes().countDocuments(), 0);
    });
  });

  describe('who may do what', () => {
    before(async () => {
      sa = await manager('SUPER_ADMIN');
      gm = await manager('GENERAL_MANAGER');
      am = await manager('ASSISTANT_MANAGER');
    });

    test('only a signed-in Super Admin writes; General Manager and Assistant Manager read; a customer and a stranger do neither', async () => {
      const body = nodeBody('STATE', 'SDENY', null);
      assert.equal((await call('POST', '/admin/geo/nodes', { body })).status, 401);
      assert.equal((await call('POST', '/admin/geo/nodes', { token: gm.token, body })).status, 403);
      assert.equal((await call('POST', '/admin/geo/nodes', { token: am.token, body })).status, 403);
      const cust = await customer();
      assert.equal((await call('POST', '/admin/geo/nodes', { token: cust.token, body })).status, 403);
      assert.equal((await call('GET', '/admin/geo/nodes', { token: cust.token })).status, 403);
      assert.equal((await call('GET', '/admin/geo/nodes')).status, 401);
      assert.equal((await call('GET', '/admin/geo/nodes', { token: gm.token })).status, 200);
      assert.equal((await call('GET', '/admin/geo/nodes', { token: am.token })).status, 200);
      assert.equal(await nodes().countDocuments({ code: 'SDENY' }), 0);
      const made = await created(sa, 'STATE', 'SAUTH', null);
      assert.equal((await patch(gm, made, 1, { status: 'INACTIVE' })).status, 403);
      assert.equal((await patch(am, made, 1, { status: 'INACTIVE' })).status, 403);
      assert.equal((await nodes().findOne({ code: 'SAUTH' })).active, true);
    });
  });

  describe('removing a place entered by mistake (D-0305)', () => {
    const remove = (who, node, over = {}) =>
      call('POST', `/admin/geo/nodes/${node.id}/remove`, {
        token: who.token,
        body: { expectedVersion: node.version, reason: 'typed under the wrong parent', confirmed: true, ...over },
      });
    const off = async (node) => {
      const r = await patch(sa, node, node.version, { status: 'INACTIVE' });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      return r.json.data;
    };

    test('only a switched-off place that nothing uses goes, only for the Super Admin, and its code can then be used again', async () => {
      const c = await chain(sa, 'RM1', '990001');
      const other = await chain(sa, 'RM2', '990002');
      const active = await remove(sa, c.pin);
      assert.equal(active.status, 409, JSON.stringify(active.json));
      assert.equal(active.json.code, 'GEO_PLACE_STILL_ACTIVE');

      const village = await off(c.village);
      const full = await remove(sa, village);
      assert.equal(full.status, 409, JSON.stringify(full.json));
      assert.equal(full.json.code, 'GEO_PLACE_IN_USE');
      assert.match(JSON.stringify(full.json), /PLACES_BELOW/);

      const pin = await off(c.pin);
      const product = new ObjectId();
      await ctx.db
        .collection('products')
        .insertOne({ _id: product, serviceability: { pinCodeIds: [new ObjectId(pin.id)] } }, { bypassDocumentValidation: true });
      const used = await remove(sa, pin);
      assert.equal(used.status, 409, JSON.stringify(used.json));
      assert.match(JSON.stringify(used.json), /PRODUCTS/);
      await ctx.db.collection('products').deleteOne({ _id: product });

      assert.equal((await remove(gm, pin)).status, 403);
      assert.equal((await remove(sa, pin, { expectedVersion: pin.version + 1 })).status, 412);
      assert.equal((await remove(sa, pin, { reason: 'no' })).status, 422);
      const gone = await remove(sa, pin);
      assert.equal(gone.status, 204, JSON.stringify(gone.json));
      assert.equal(await nodes().countDocuments({ _id: new ObjectId(pin.id) }), 0);
      assert.equal((await remove(sa, pin)).status, 404);
      const event = await ctx.db.collection('auditEvents').findOne({ action: 'nodes.remove', targetId: pin.id });
      assert.equal(event.before.code, '990001');
      assert.equal(event.reason, 'typed under the wrong parent');
      await created(sa, 'PIN_CODE', '990001', other.village.id);
    });
  });

  describe('create', () => {
    test('a full chain is created; each answer carries the version and an ETag; the public pickers show it without the version', async () => {
      const r = await create(sa, 'STATE', 'SCH1', null, { sortOrder: 4 });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.equal(r.headers.get('etag'), '"1"');
      const { id, createdAt, updatedAt, ...rest } = r.json.data;
      assert.match(id, /^[0-9a-f]{24}$/);
      assert.deepEqual(rest, {
        level: 'STATE',
        code: 'SCH1',
        name: { en: 'Test STATE SCH1', hi: 'परीक्षण SCH1' },
        status: 'ACTIVE',
        sortOrder: 4,
        version: 1,
      });
      assert.ok(Date.parse(updatedAt) > 0);
      assert.equal(r.json.data.parentId, undefined, 'a state has no parent');
      assert.ok(Date.parse(createdAt) > 0);

      const c = await chain(sa, 'CH2', '999201');
      assert.equal(c.pin.level, 'PIN_CODE');
      assert.equal(c.pin.parentId, c.village.id);
      assert.equal(c.district.parentId, c.state.id);

      const states = await call('GET', '/geo/states');
      const listed = states.json.items.find((s) => s.id === c.state.id);
      assert.deepEqual(listed, { id: c.state.id, level: 'STATE', code: 'SCH2', name: c.state.name, status: 'ACTIVE', sortOrder: 0 });
      const pins = await call('GET', `/geo/pincodes?villageCityId=${c.village.id}`);
      assert.deepEqual(pins.json.items, [
        { id: c.pin.id, level: 'PIN_CODE', code: '999201', name: c.pin.name, status: 'ACTIVE', sortOrder: 0, parentId: c.village.id },
      ]);
      const row = await nodes().findOne({ _id: new ObjectId(c.pin.id) });
      assert.equal(String(row.parentId), c.village.id);
      assert.equal(row.type, 'PIN_CODE');
      assert.equal(row.version, 1);
    });

    test('every create is audited with the actor, in the same commit', async () => {
      const made = await created(sa, 'STATE', 'SAUD1', null);
      const [event] = await audits({ action: 'nodes.create', targetId: made.id });
      assert.equal(event.module, 'geography');
      assert.equal(event.targetType, 'geoNode');
      assert.equal(event.actorRole, 'SUPER_ADMIN');
      assert.equal(event.actorUserId, sa.id);
      assert.equal(event.before, null);
      assert.deepEqual(event.after, {
        level: 'STATE',
        code: 'SAUD1',
        parentId: null,
        name: made.name,
        status: 'ACTIVE',
        sortOrder: 0,
        version: 1,
      });
    });

    test('codes are tidied and names are normalised; a PIN code is six digits; hidden characters in a name are refused', async () => {
      const made = await created(sa, 'STATE', ' scl1 ', null, { name: { en: '  Test   State  ', hi: 'परीक्षण   राज्य' } });
      assert.equal(made.code, 'SCL1');
      assert.deepEqual(made.name, { en: 'Test State', hi: 'परीक्षण राज्य' });
      const c = await chain(sa, 'CL3', '999301');
      const refuse = async (level, code, parentId, over, path, message) => {
        const r = await create(sa, level, code, parentId, over);
        assert.equal(r.status, 422, JSON.stringify(r.json));
        assert.deepEqual(r.json.meta.errors, [{ path, message }], JSON.stringify(r.json));
      };
      await refuse('PIN_CODE', '012345', c.village.id, {}, 'code', 'PIN_CODE_NOT_VALID');
      await refuse('PIN_CODE', '12345', c.village.id, {}, 'code', 'PIN_CODE_NOT_VALID');
      await refuse('STATE', 'has space', null, {}, 'code', 'CODE_NOT_VALID');
      await refuse('STATE', 'SNAME', null, { name: { en: `a${ZWSP}b`, hi: 'क' } }, 'name', 'NAME_NOT_VALID');
      assert.equal((await create(sa, 'STATE', 'SSORT', null, { sortOrder: 100000 })).status, 422, 'the contract caps sortOrder at 99999');
      assert.equal(await nodes().countDocuments({ code: { $in: ['012345', '12345', 'HAS SPACE', 'SNAME', 'SSORT'] } }), 0);
    });

    test('the parent rules: a state has none; every other level needs one level up that exists', async () => {
      const c = await chain(sa, 'CP4', '999401');
      const refuse = async (r, message, path = 'parentId') => {
        assert.equal(r.status, 422, JSON.stringify(r.json));
        assert.deepEqual(r.json.meta.errors, [{ path, message }]);
      };
      await refuse(await create(sa, 'STATE', 'SPAR1', c.state.id), 'PARENT_NOT_ALLOWED');
      await refuse(await create(sa, 'DISTRICT', 'DPAR1', null), 'PARENT_REQUIRED');
      await refuse(await create(sa, 'DISTRICT', 'DPAR2', 'not-an-id'), 'PARENT_REQUIRED');
      await refuse(await create(sa, 'DISTRICT', 'DPAR3', new ObjectId().toHexString()), 'PARENT_NOT_FOUND');
      await refuse(await create(sa, 'TALUKA', 'TPAR1', c.state.id), 'PARENT_NOT_FOUND'); // a taluka goes under a district, not a state
      await refuse(await create(sa, 'PIN_CODE', '999402', c.taluka.id), 'PARENT_NOT_FOUND'); // a PIN code goes under a village or city
      assert.equal(await nodes().countDocuments({ code: { $in: ['SPAR1', 'DPAR1', 'DPAR2', 'DPAR3', 'TPAR1', '999402'] } }), 0);
    });

    test('a level and code can be used once; the same code at another level is a different place; a repeat is 409 and changes nothing', async () => {
      const first = await created(sa, 'STATE', 'SDUP1', null);
      const again = await create(sa, 'STATE', 'sdup1', null);
      assert.equal(again.status, 409, JSON.stringify(again.json));
      assert.equal(again.json.code, 'GEO_NODE_EXISTS');
      assert.equal(await nodes().countDocuments({ type: 'STATE', code: 'SDUP1' }), 1);
      const other = await created(sa, 'DISTRICT', 'SDUP1', first.id);
      assert.notEqual(other.id, first.id);
      assert.equal((await audits({ action: 'nodes.create', targetId: first.id })).length, 1, 'the refused repeat wrote no audit event');
    });

    test('a request the contract does not allow is refused before it reaches the rules', async () => {
      const r = await call('POST', '/admin/geo/nodes', {
        token: sa.token,
        body: { level: 'STATE', code: 'SX', name: { en: 'x' }, parentId: null, status: 'ACTIVE' },
      });
      assert.equal(r.status, 422);
      const extra = await call('POST', '/admin/geo/nodes', { token: sa.token, body: { ...nodeBody('STATE', 'SXTRA', null), version: 9 } });
      assert.equal(extra.status, 422);
      const wrongLevel = await call('POST', '/admin/geo/nodes', { token: sa.token, body: nodeBody('PINCODE', 'SW', null) });
      assert.equal(wrongLevel.status, 422);
      assert.equal(await nodes().countDocuments({ code: { $in: ['SX', 'SXTRA', 'SW'] } }), 0);
    });
  });

  describe('public pickers', () => {
    test('a place is listed only while it and every place above it is active; switching it back on brings everything back', async () => {
      const c = await chain(sa, 'PK5', '999501');
      const list = async (p, q, id) => (await call('GET', `/geo/${p}?${q}=${id}`)).json.items.map((i) => i.id);
      assert.deepEqual(await list('districts', 'stateId', c.state.id), [c.district.id]);
      assert.deepEqual(await list('pincodes', 'villageCityId', c.village.id), [c.pin.id]);

      const off = await patch(sa, c.district, 1, { status: 'INACTIVE' });
      assert.equal(off.status, 200, JSON.stringify(off.json));
      assert.equal(off.json.data.status, 'INACTIVE');
      assert.equal(off.json.data.version, 2);
      assert.equal(off.headers.get('etag'), '"2"');
      assert.deepEqual(await list('districts', 'stateId', c.state.id), []);
      assert.deepEqual(await list('talukas', 'districtId', c.district.id), [], 'below an inactive place: empty');
      assert.deepEqual(await list('pincodes', 'villageCityId', c.village.id), [], 'the whole chain must be active');
      assert.equal((await nodes().findOne({ _id: new ObjectId(c.taluka.id) })).active, true, 'the stored status below is untouched');

      const on = await patch(sa, off.json.data, 2, { status: 'ACTIVE' });
      assert.equal(on.status, 200, JSON.stringify(on.json));
      assert.deepEqual(await list('districts', 'stateId', c.state.id), [c.district.id]);
      assert.deepEqual(await list('pincodes', 'villageCityId', c.village.id), [c.pin.id]);
    });

    test('the parent must be a valid id; an unknown parent, a parent of the wrong level and no parent at all are told apart correctly', async () => {
      const c = await chain(sa, 'PV6', '999601');
      for (const q of [
        '',
        '?stateId=',
        '?stateId=abc',
        '?stateId=zzzzzzzzzzzzzzzzzzzzzzzz',
        `?stateId[]=${c.state.id}`,
        `?stateId=${c.state.id}&stateId=${c.state.id}`,
      ]) {
        const r = await call('GET', `/geo/districts${q}`);
        assert.equal(r.status, 422, q);
        assert.deepEqual(r.json.meta.errors, [{ path: 'stateId', message: 'ID_NOT_VALID' }], q);
      }
      const wrongLevel = await call('GET', `/geo/districts?stateId=${c.taluka.id}`);
      assert.deepEqual(wrongLevel.json.items, []);
      const unknown = await call('GET', `/geo/districts?stateId=${new ObjectId().toHexString()}`);
      assert.deepEqual(unknown.json.items, []);
    });

    test('paging follows sort order then code, never skips or repeats, and a bad limit or cursor is refused', async () => {
      const state = await created(sa, 'STATE', 'SPG7', null);
      const specs = [
        ['D3', 3],
        ['D1', 1],
        ['D2', 1],
        ['D9', 0],
        ['D0', 0],
        ['D7', 3],
        ['D5', 2],
      ];
      for (const [code, sortOrder] of specs) await created(sa, 'DISTRICT', code + 'X', state.id, { sortOrder });
      const expected = specs
        .map(([code, so]) => ({ code: code + 'X', so }))
        .sort((a, b) => a.so - b.so || (a.code < b.code ? -1 : 1))
        .map((x) => x.code);
      for (const url of [`/geo/districts?stateId=${state.id}`, `/admin/geo/nodes?level=DISTRICT&parentId=${state.id}`]) {
        const seen = [];
        let cursor = null;
        let pages = 0;
        do {
          const r = await call('GET', `${url}&limit=3${cursor ? `&cursor=${cursor}` : ''}`, {
            token: url.startsWith('/admin') ? sa.token : undefined,
          });
          assert.equal(r.status, 200, JSON.stringify(r.json));
          assert.ok(r.json.items.length <= 3);
          seen.push(...codes(r.json.items));
          cursor = r.json.nextCursor;
          pages += 1;
        } while (cursor && pages < 10);
        assert.deepEqual(seen, expected, url);
        assert.equal(pages, 3, url);
      }
      for (const bad of ['0', '101', 'x', '-1', '1.5', '']) {
        const r = await call('GET', `/geo/districts?stateId=${state.id}&limit=${bad}`);
        assert.equal(r.status, 422, `limit=${bad}`);
      }
      for (const bad of ['not-a-cursor', 'e30', Buffer.from('{"o":-1,"c":"A","t":"STATE"}').toString('base64url'), 'x'.repeat(300)]) {
        const r = await call('GET', `/geo/districts?stateId=${state.id}&cursor=${bad}`);
        assert.equal(r.status, 400, bad);
        assert.equal(r.json.code, 'INVALID_CURSOR');
      }
    });

    test('the public pickers are limited to 300 requests a minute for each address', async () => {
      // The limiter counts in fixed windows aligned to the clock, so if a minute boundary falls inside this test the count starts
      // again once: the number of answers before the first 429 is then between 300 and 600 (600 when the boundary falls right after the first 300), and exactly 300 when it does not.
      const ip = '10.99.0.1';
      let ok = 0;
      let limited = null;
      while (limited === null && ok < 700) {
        const batch = await Promise.all(Array.from({ length: 20 }, () => call('GET', '/geo/states', { ip })));
        for (const r of batch) {
          if (r.status === 200) ok += 1;
          else if (limited === null) limited = r;
        }
      }
      assert.equal(limited?.status, 429, `no 429 after ${ok} requests`);
      assert.ok(ok >= 300 && ok <= 600, `${ok} answers before the first 429`);
      assert.equal((await call('GET', '/geo/states', { ip: '10.99.0.2' })).status, 200, 'another address is not affected');
    });
  });

  describe('admin list', () => {
    test('filters by level, parent and status; shows every status with the version; refuses values it does not know', async () => {
      const c = await chain(sa, 'AL8', '999801');
      await patch(sa, c.taluka, 1, { status: 'INACTIVE' });
      const get = (q) => call('GET', `/admin/geo/nodes${q}`, { token: am.token });
      const pins = await get('?level=PIN_CODE');
      assert.ok(codes(pins.json.items).includes('999801'));
      assert.ok(pins.json.items.every((i) => i.level === 'PIN_CODE' && Number.isInteger(i.version) && i.createdAt && i.updatedAt));
      const inactive = await get('?status=INACTIVE');
      assert.ok(codes(inactive.json.items).includes('TAL8'));
      assert.ok(inactive.json.items.every((i) => i.status === 'INACTIVE'));
      const kids = await get(`?parentId=${c.district.id}`);
      assert.deepEqual(codes(kids.json.items), ['TAL8']);
      assert.deepEqual(codes((await get(`?parentId=${c.district.id}&status=ACTIVE`)).json.items), []);
      for (const [q, path, message] of [
        ['?level=PINCODE', 'level', 'LEVEL_NOT_VALID'],
        ['?level=state', 'level', 'LEVEL_NOT_VALID'],
        ['?status=active', 'status', 'STATUS_NOT_VALID'],
        ['?parentId=abc', 'parentId', 'ID_NOT_VALID'],
      ]) {
        const r = await get(q);
        assert.equal(r.status, 422, q);
        assert.deepEqual(r.json.meta.errors, [{ path, message }], q);
      }
    });
  });

  describe('update', () => {
    test('names, sort order and status change; the version goes up by one; the audit event holds before and after', async () => {
      const made = await created(sa, 'STATE', 'SUP9', null);
      const r = await patch(sa, made, 1, { name: { en: 'New Name', hi: 'नया नाम' }, sortOrder: 7 });
      assert.equal(r.status, 200, JSON.stringify(r.json));
      assert.deepEqual([r.json.data.name, r.json.data.sortOrder, r.json.data.version], [{ en: 'New Name', hi: 'नया नाम' }, 7, 2]);
      assert.equal(r.headers.get('etag'), '"2"');
      const events = await audits({ action: 'nodes.update', targetId: made.id });
      assert.equal(events.length, 1);
      assert.equal(events[0].before.name.en, made.name.en);
      assert.equal(events[0].after.name.en, 'New Name');
      assert.deepEqual([events[0].before.version, events[0].after.version, events[0].actorRole], [1, 2, 'SUPER_ADMIN']);
    });

    test('sending the same values again changes nothing: no new version, no audit event; a missing sortOrder leaves it as it was', async () => {
      const made = await created(sa, 'STATE', 'SNOP1', null, { sortOrder: 5 });
      const same = await patch(sa, made, 1, {});
      assert.equal(same.status, 200);
      assert.equal(same.json.data.version, 1);
      assert.equal(same.json.data.sortOrder, 5, 'sortOrder was not sent, so it stays');
      assert.equal((await audits({ action: 'nodes.update', targetId: made.id })).length, 0);
    });

    test('If-Match is required (428), must be a quoted number (400) and must be current (412); an unknown or malformed id is 404', async () => {
      const made = await created(sa, 'STATE', 'SIFM1', null);
      assert.equal((await patch(sa, made, null, { status: 'INACTIVE' })).status, 428);
      assert.equal((await patch(sa, made, null, { status: 'INACTIVE' }, { 'If-Match': '1' })).status, 400);
      assert.equal((await patch(sa, made, null, { status: 'INACTIVE' }, { 'If-Match': '"abc"' })).status, 400);
      const ok = await patch(sa, made, 1, { status: 'INACTIVE' });
      assert.equal(ok.status, 200);
      const stale = await patch(sa, made, 1, { status: 'ACTIVE' });
      assert.equal(stale.status, 412, JSON.stringify(stale.json));
      assert.equal(stale.json.code, 'VERSION_MISMATCH');
      assert.equal((await nodes().findOne({ _id: new ObjectId(made.id) })).active, false, 'the stale change did not apply');
      assert.equal((await patch(sa, { ...made, id: new ObjectId().toHexString() }, 1)).status, 404);
      assert.equal((await patch(sa, { ...made, id: 'zzz' }, 1)).status, 404);
      assert.equal((await patch(sa, { ...made, id: 'zzz' }, null)).status, 404, 'the id is checked before the precondition');
    });

    test('level, code and parent never change', async () => {
      const c = await chain(sa, 'UP10', '999901');
      const otherDistrict = await created(sa, 'DISTRICT', 'DUP10B', c.state.id);
      const refuse = async (changes, expected) => {
        const r = await patch(sa, c.taluka, 1, changes);
        assert.equal(r.status, 422, JSON.stringify(changes) + JSON.stringify(r.json));
        assert.deepEqual(r.json.meta.errors, expected);
      };
      await refuse({ code: 'OTHER' }, [{ path: 'code', message: 'CODE_CANNOT_CHANGE' }]);
      await refuse({ level: 'VILLAGE_CITY' }, [{ path: 'level', message: 'LEVEL_CANNOT_CHANGE' }]);
      await refuse({ parentId: otherDistrict.id }, [{ path: 'parentId', message: 'PARENT_CANNOT_CHANGE' }]);
      await refuse({ parentId: null }, [{ path: 'parentId', message: 'PARENT_CANNOT_CHANGE' }]);
      await refuse({ parentId: 'x' }, [{ path: 'parentId', message: 'PARENT_CANNOT_CHANGE' }]);
      const row = await nodes().findOne({ _id: new ObjectId(c.taluka.id) });
      assert.deepEqual([row.version, String(row.parentId), row.code], [1, c.district.id, 'TUP10']);
      const lower = await patch(sa, c.taluka, 1, { code: 'tup10', name: { en: 'Renamed', hi: 'नया' } });
      assert.equal(lower.status, 200, 'a code differing only in case is the same code');
    });
  });

  describe('registration uses the chain', () => {
    test('an address is accepted only while its five places exist, form one chain and are all active', async () => {
      const c = await chain(sa, 'RG11', '999111');
      const other = await chain(sa, 'RG12', '999112');
      const refused = async (body, label) => {
        const r = await register(body);
        assert.equal(r.status, 422, label);
        assert.equal(r.json.code, 'PIN_NOT_SERVICEABLE', label);
        assert.equal(await users().countDocuments({ emailKey: body.email }), 0, label);
      };
      const withAddress = (over) => {
        const body = registration(c);
        body.address = { ...body.address, ...over };
        return body;
      };
      await refused(withAddress({ pinCodeId: other.pin.id }), 'a PIN from another chain');
      await refused(withAddress({ villageCityId: other.village.id }), 'a village from another chain');
      await refused(withAddress({ stateId: other.state.id }), 'a state from another chain');
      await refused(withAddress({ pinCodeId: c.village.id }), 'a village where the PIN code should be');
      await refused(withAddress({ districtId: c.state.id }), 'the same place twice');
      await refused(withAddress({ stateId: new ObjectId().toHexString() }), 'an unknown place');
      await refused(withAddress({ pinCodeId: 'not-an-id' }), 'an id that is not an id');

      const ok = await register(registration(c));
      assert.equal(ok.status, 202, JSON.stringify(ok.json));

      await patch(sa, c.pin, 1, { status: 'INACTIVE' });
      await refused(registration(c), 'an inactive PIN code');
      await patch(sa, c.pin, 2, { status: 'ACTIVE' });
      assert.equal((await register(registration(c))).status, 202);
      await patch(sa, c.state, 1, { status: 'INACTIVE' });
      await refused(registration(c), 'an inactive state at the top of an otherwise active chain');
    });
  });

  describe('the pending-orders guard (PRD 8.3)', () => {
    const actor = () => ({ id: new ObjectId(), role: 'SUPER_ADMIN', fullName: 'Test Admin' });
    const body = (node, changes) => ({
      level: node.type,
      code: node.code,
      name: { en: node.nameEn, hi: node.nameHi },
      parentId: node.parentId ? String(node.parentId) : null,
      status: node.active ? 'ACTIVE' : 'INACTIVE',
      ...changes,
    });

    test('a guard that reports pending orders blocks every deactivation (any level) and nothing changes; switching on is never blocked', async () => {
      const calls = [];
      const blocking = createGeographyService({
        client: ctx.client,
        db: ctx.db,
        areaGuard: { hasPendingOrders: async (node, options) => (calls.push({ node, hasSession: Boolean(options?.session) }), true) },
      });
      const state = await blocking.create({ body: nodeBody('STATE', 'SGD1', null), actor: actor(), requestId: 'r1' });
      const district = await blocking.create({ body: nodeBody('DISTRICT', 'DGD1', String(state._id)), actor: actor(), requestId: 'r2' });
      for (const node of [district, state]) {
        await assert.rejects(
          blocking.update({
            id: String(node._id),
            ifMatch: '"1"',
            body: body(node, { status: 'INACTIVE' }),
            actor: actor(),
            requestId: 'r3',
          }),
          (e) => e.status === 409 && e.code === 'GEO_AREA_HAS_PENDING_ORDERS',
        );
        const row = await nodes().findOne({ _id: node._id });
        assert.deepEqual([row.active, row.version], [true, 1]);
        assert.equal((await audits({ action: 'nodes.update', targetId: String(node._id) })).length, 0);
      }
      assert.deepEqual(
        calls.map((c) => [c.node.level, c.hasSession]),
        [
          ['DISTRICT', true],
          ['STATE', true],
        ],
        'the guard is asked about the place being switched off, inside the transaction',
      );
      assert.equal(typeof calls[0].node.nodeId, 'string');

      // already inactive in the store: switching ON does not ask the guard at all
      await nodes().updateOne({ _id: district._id }, { $set: { active: false } });
      const before = calls.length;
      const back = await blocking.update({
        id: String(district._id),
        ifMatch: '"1"',
        body: body(district, { status: 'ACTIVE' }),
        actor: actor(),
        requestId: 'r4',
      });
      assert.equal(back.active, true);
      assert.equal(calls.length, before);
      // a rename without any status change does not ask either
      await blocking.update({
        id: String(district._id),
        ifMatch: '"2"',
        body: body(district, { name: { en: 'Renamed', hi: 'नया' } }),
        actor: actor(),
        requestId: 'r5',
      });
      assert.equal(calls.length, before);
    });

    test('with the stand-in guard (no orders module yet) a deactivation goes through and is audited', async () => {
      const made = await created(sa, 'STATE', 'SGD2', null);
      const r = await patch(sa, made, 1, { status: 'INACTIVE' });
      assert.equal(r.status, 200);
      const [event] = await audits({ action: 'nodes.update', targetId: made.id });
      assert.deepEqual([event.before.status, event.after.status], ['ACTIVE', 'INACTIVE']);
    });

    test('a service built without a guard is refused', () => {
      assert.throws(() => createGeographyService({ client: ctx.client, db: ctx.db }), /areaGuard is required/);
      assert.throws(() => createGeographyService({ client: ctx.client, db: ctx.db, areaGuard: {} }), /areaGuard is required/);
    });
  });

  describe('the import service', () => {
    const csv = (...lines) => `${HEADER}\r\n${lines.join('\r\n')}\r\n`;
    const operator = 'Test Operator';
    const run = async (text) => {
      const preview = await service.previewImport(text);
      assert.equal(preview.fileError, undefined, JSON.stringify(preview.fileError));
      const applied = await service.applyImport({ plan: preview.plan, runId: crypto.randomUUID(), fileSha256: rand(32), operator });
      return { preview, applied };
    };

    test('a chain listed backwards is created parents first; the file status is used for new places; the batch is audited with every place', async () => {
      const text = csv(
        'PIN_CODE,999701,VIM1,Pin one,पिन एक,ACTIVE,',
        'VILLAGE_CITY,VIM1,TIM1,Village IM1,गाँव,ACTIVE,5',
        'TALUKA,TIM1,DIM1,Taluka IM1,तहसील,ACTIVE,',
        'DISTRICT,DIM1,SIM1,District IM1,जिला,INACTIVE,',
        'STATE,SIM1,,State IM1,राज्य,ACTIVE,',
      );
      const preview = await service.previewImport(text);
      assert.deepEqual(preview.counts, { rows: 5, creates: 5, updates: 0, unchanged: 0, statusNotApplied: 0, rejected: 0, warnings: 0 });
      assert.equal(await stored('STATE', 'SIM1'), null, 'a preview writes nothing');
      const runId = crypto.randomUUID();
      const sha = rand(32);
      const applied = await service.applyImport({ plan: preview.plan, runId, fileSha256: sha, operator });
      assert.deepEqual([applied.created, applied.updated, applied.batches, applied.skipped], [5, 0, 1, []]);
      const s = await stored('STATE', 'SIM1');
      const d = await stored('DISTRICT', 'DIM1');
      const t = await stored('TALUKA', 'TIM1');
      const v = await stored('VILLAGE_CITY', 'VIM1');
      const p = await stored('PIN_CODE', '999701');
      assert.deepEqual(
        [s.parentId, String(d.parentId), String(t.parentId), String(v.parentId), String(p.parentId)],
        [null, String(s._id), String(d._id), String(t._id), String(v._id)],
      );
      assert.deepEqual([d.active, v.sortOrder, s.version, s.active], [false, 5, 1, true]);
      const events = await audits({ action: 'nodes.import', targetId: runId });
      assert.equal(events.length, 1);
      assert.deepEqual(events[0].after, {
        runId,
        fileSha256: sha,
        batch: 1,
        created: [
          ['STATE', 'SIM1'],
          ['DISTRICT', 'DIM1'],
          ['TALUKA', 'TIM1'],
          ['VILLAGE_CITY', 'VIM1'],
          ['PIN_CODE', '999701'],
        ],
      });
      assert.deepEqual(
        [events[0].actorRole, events[0].actorUserId, events[0].actorName],
        ['SYSTEM', null, `operator script (${operator})`],
      );
      assert.equal(events[0].module, 'geography');
      // running the same file again changes nothing
      const again = await service.previewImport(text);
      assert.deepEqual(again.counts, { rows: 5, creates: 0, updates: 0, unchanged: 5, statusNotApplied: 0, rejected: 0, warnings: 0 });
    });

    test('a changed name or sort order updates the stored place; a different status is reported and never applied', async () => {
      const first = csv('STATE,SIM2,,State IM2,राज्य,ACTIVE,', 'DISTRICT,DIM2,SIM2,District IM2,जिला,ACTIVE,');
      await run(first);
      const changed = csv('STATE,SIM2,,State IM2 renamed,राज्य,INACTIVE,9', 'DISTRICT,DIM2,SIM2,District IM2,जिला,ACTIVE,');
      const { preview, applied } = await run(changed);
      assert.deepEqual(preview.counts, { rows: 2, creates: 0, updates: 1, unchanged: 1, statusNotApplied: 1, rejected: 0, warnings: 0 });
      assert.deepEqual(preview.plan.statusNotApplied, [
        { line: 2, level: 'STATE', code: 'SIM2', fileStatus: 'INACTIVE', currentStatus: 'ACTIVE' },
      ]);
      assert.deepEqual([applied.created, applied.updated], [0, 1]);
      const s = await stored('STATE', 'SIM2');
      assert.deepEqual([s.nameEn, s.sortOrder, s.active, s.version], ['State IM2 renamed', 9, true, 2]);
      const [event] = (await audits({ action: 'nodes.import' })).filter((e) => e.after?.code === 'SIM2');
      assert.deepEqual(event.before.changes, { nameEn: 'State IM2', sortOrder: 0 });
      assert.deepEqual(event.after.changes, { nameEn: 'State IM2 renamed', sortOrder: 9 });
    });

    test('refused lines are listed with a fixed reason and the rest still plan; a place never moves', async () => {
      await run(
        csv(
          'STATE,SIM3,,State IM3,राज्य,ACTIVE,',
          'DISTRICT,DIM3A,SIM3,District A,जिला,ACTIVE,',
          'DISTRICT,DIM3B,SIM3,District B,जिला,ACTIVE,',
          'TALUKA,TIM3,DIM3A,Taluka,तहसील,ACTIVE,',
        ),
      );
      const text = csv(
        'STATE,SIM3,,State IM3,राज्य,ACTIVE,',
        'TALUKA,TIM3,DIM3B,Taluka,तहसील,ACTIVE,', // would move to another district
        'TALUKA,TIM3X,NOPE,Taluka X,तहसील,ACTIVE,', // parent not in the file or the master
        'PIN_CODE,12345,VIM3,Bad pin,पिन,ACTIVE,',
        'STATE,SIM3Y,,Only Latin hi,Only latin,ACTIVE,',
        'STATE,SIM3Z',
      );
      const preview = await service.previewImport(text);
      assert.deepEqual(
        preview.rejected.map((r) => [r.line, r.reason]),
        [
          [3, 'MOVE_NOT_ALLOWED'],
          [4, 'PARENT_NOT_FOUND'],
          [5, 'PIN_CODE_NOT_VALID'],
          [7, 'WRONG_COLUMN_COUNT'],
        ],
      );
      assert.deepEqual(preview.plan.warnings, [{ line: 6, level: 'STATE', code: 'SIM3Y', reason: 'HINDI_NAME_HAS_NO_DEVANAGARI' }]);
      assert.equal(preview.counts.creates, 1);
      assert.equal(preview.counts.rejected, 4);
    });

    test('a file the tool cannot use gives a file error, not a plan', async () => {
      for (const [text, code] of [
        ['', 'FILE_EMPTY'],
        ['level,code\n', 'MISSING_COLUMN'],
        [`${HEADER},extra\n`, 'UNKNOWN_COLUMN'],
      ])
        assert.equal((await service.previewImport(text)).fileError.code, code);
    });

    test('more than 500 new places go in batches of 500: one transaction and one audit event each', async () => {
      const lines = [
        'STATE,SIM4,,State IM4,राज्य,ACTIVE,',
        'DISTRICT,DIM4,SIM4,District,जिला,ACTIVE,',
        'TALUKA,TIM4,DIM4,Taluka,तहसील,ACTIVE,',
      ];
      for (let i = 1; i <= 1201; i += 1)
        lines.push(`VILLAGE_CITY,VB${String(i).padStart(4, '0')},TIM4,Village ${i},गाँव ${i},ACTIVE,${i % 100}`);
      const preview = await service.previewImport(csv(...lines));
      assert.equal(preview.counts.creates, 1204);
      const runId = crypto.randomUUID();
      const applied = await service.applyImport({ plan: preview.plan, runId, fileSha256: rand(32), operator });
      assert.deepEqual([applied.created, applied.batches], [1204, 3]);
      assert.equal(await nodes().countDocuments({ type: 'VILLAGE_CITY', code: /^VB\d{4}$/ }), 1201);
      const events = await audits({ action: 'nodes.import', targetId: runId });
      assert.deepEqual(
        events.map((e) => [e.after.batch, e.after.created.length]),
        [
          [1, 500],
          [2, 500],
          [3, 204],
        ],
      );
      const again = await service.previewImport(csv(...lines));
      assert.deepEqual([again.counts.creates, again.counts.unchanged], [0, 1204]);
    });

    test('a place edited after the preview is skipped and reported, never overwritten', async () => {
      await run(csv('STATE,SIM5,,State IM5,राज्य,ACTIVE,'));
      const preview = await service.previewImport(csv('STATE,SIM5,,Name from the file,राज्य,ACTIVE,'));
      assert.equal(preview.counts.updates, 1);
      const row = await stored('STATE', 'SIM5');
      await service.update({
        id: String(row._id),
        ifMatch: '"1"',
        body: { level: 'STATE', code: 'SIM5', name: { en: 'Edited by an admin', hi: 'राज्य' }, parentId: null, status: 'ACTIVE' },
        actor: { id: new ObjectId(), role: 'SUPER_ADMIN', fullName: 'Test Admin' },
        requestId: 'edit',
      });
      const applied = await service.applyImport({ plan: preview.plan, runId: crypto.randomUUID(), fileSha256: rand(32), operator });
      assert.deepEqual(
        [applied.updated, applied.skipped],
        [0, [{ line: 2, level: 'STATE', code: 'SIM5', reason: 'CHANGED_DURING_IMPORT' }]],
      );
      assert.equal((await stored('STATE', 'SIM5')).nameEn, 'Edited by an admin');
    });

    test('a place added by someone else during the run stops it with 409 and the batch is saved all or nothing', async () => {
      const preview = await service.previewImport(
        csv('STATE,SIM6,,State IM6,राज्य,ACTIVE,', 'DISTRICT,DIM6,SIM6,District,जिला,ACTIVE,', 'TALUKA,TIM6,DIM6,Taluka,तहसील,ACTIVE,'),
      );
      assert.equal(preview.counts.creates, 3);
      await nodes().insertOne({
        type: 'DISTRICT',
        code: 'DIM6',
        parentId: new ObjectId(),
        nameEn: 'Added meanwhile',
        nameHi: 'बीच में जोड़ा',
        active: true,
        sortOrder: 0,
        version: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      await assert.rejects(
        service.applyImport({ plan: preview.plan, runId: crypto.randomUUID(), fileSha256: rand(32), operator }),
        (e) => e.status === 409 && e.code === 'GEO_IMPORT_CONFLICT',
      );
      assert.equal(await stored('STATE', 'SIM6'), null, 'nothing from the failed batch was saved');
      assert.equal(await stored('TALUKA', 'TIM6'), null);
    });
  });

  describe('the import command-line tool', () => {
    const reports = () => path.join(workDir, 'reports');
    const writeList = async (name, text) => {
      const file = path.join(workDir, name);
      await fsp.writeFile(file, text);
      return file;
    };
    const runCli = async (args) => {
      const env = { ...process.env, NODE_ENV: 'test', MONGODB_URI: URI, MONGODB_DB: dbName };
      try {
        const r = await execFileAsync(process.execPath, [CLI, '--operator', 'Test Operator', '--report-dir', reports(), ...args], { env });
        return { code: 0, ...r };
      } catch (e) {
        return { code: e.code, stdout: e.stdout, stderr: e.stderr };
      }
    };
    const files = async (pattern) => (await fsp.readdir(reports()).catch(() => [])).filter((f) => pattern.test(f));
    const good = `${HEADER}\r\nSTATE,SCLI1,,State CLI1,राज्य,ACTIVE,\r\nDISTRICT,DCLI1,SCLI1,District CLI1,जिला,ACTIVE,\r\n`;

    test('a dry run of the shipped list says what it would create, writes no place and leaves a run log; the connection string is never printed', async () => {
      const before = await nodes().countDocuments();
      const r = await runCli(['--file', SHIPPED_LIST]);
      assert.equal(r.code, 0, r.stderr);
      assert.match(r.stdout, /Would create 5, update 0, leave 0 as they are; 0 refused/);
      assert.match(r.stdout, /Dry run: nothing was written/);
      assert.equal(await nodes().countDocuments(), before);
      const logs = await files(/^geo-import-.*\.json$/);
      assert.equal(logs.length, 1);
      const log = JSON.parse(await fsp.readFile(path.join(reports(), logs[0]), 'utf8'));
      assert.deepEqual([log.mode, log.counts.rows, log.operator], ['DRY_RUN', 5, 'Test Operator']);
      assert.ok(!(r.stdout + r.stderr).includes(URI), 'the connection string must not appear in the output');
    });

    test('a dry run reports what would be done and writes nothing; --yes writes; the same file again creates nothing', async () => {
      const file = await writeList('good.csv', good);
      const dry = await runCli(['--file', file]);
      assert.equal(dry.code, 0, dry.stderr);
      assert.match(dry.stdout, /Would create 2, update 0, leave 0 as they are; 0 refused/);
      assert.equal(await stored('STATE', 'SCLI1'), null);
      const wrote = await runCli(['--file', file, '--yes']);
      assert.equal(wrote.code, 0, wrote.stderr);
      assert.match(wrote.stdout, /Done: created 2, updated 0\./);
      assert.ok(await stored('DISTRICT', 'DCLI1'));
      const again = await runCli(['--file', file, '--yes']);
      assert.equal(again.code, 0);
      assert.match(again.stdout, /Would create 0, update 0, leave 2 as they are/);
      assert.match(again.stdout, /Done: created 0, updated 0\./);
      const [event] = await audits({ action: 'nodes.import', 'after.created.0.1': 'SCLI1' });
      assert.equal(event.actorName, 'operator script (Test Operator)');
      assert.equal(event.after.fileSha256, crypto.createHash('sha256').update(good).digest('hex'));
    });

    test('refused lines: exit 3 and a reject file; --yes alone writes nothing; --allow-partial writes the lines that are fine', async () => {
      const text = `${HEADER}\r\nSTATE,SCLI2,,State CLI2,राज्य,ACTIVE,\r\nTALUKA,TCLI2,NOPE,Taluka,तहसील,ACTIVE,\r\n`;
      const file = await writeList('partial.csv', text);
      const dry = await runCli(['--file', file]);
      assert.equal(dry.code, 3);
      assert.match(dry.stdout, /line 3: PARENT_NOT_FOUND \(TALUKA TCLI2\)/);
      const rejectFiles = await files(/-rejected\.csv$/);
      assert.ok(rejectFiles.length >= 1);
      const rejectText = await fsp.readFile(path.join(reports(), rejectFiles.at(-1)), 'utf8');
      assert.match(rejectText, /^level,code,parent_code,name_en,name_hi,status,sort_order,reject_reason,source_line\r\n/);
      assert.match(rejectText, /TALUKA,TCLI2,NOPE,Taluka,तहसील,ACTIVE,,PARENT_NOT_FOUND,3\r\n/);
      assert.equal((await fsp.stat(path.join(reports(), rejectFiles.at(-1)))).mode & 0o777, 0o600);
      const refused = await runCli(['--file', file, '--yes']);
      assert.equal(refused.code, 3);
      assert.match(refused.stdout, /Nothing was written/);
      assert.equal(await stored('STATE', 'SCLI2'), null);
      const partial = await runCli(['--file', file, '--yes', '--allow-partial']);
      assert.equal(partial.code, 3);
      assert.ok(await stored('STATE', 'SCLI2'));
      assert.equal(await stored('TALUKA', 'TCLI2'), null);
    });

    test('a file that cannot be used at all exits 2 and says why; a missing operator or a flag without a value is a usage error', async () => {
      const noHeader = await runCli(['--file', await writeList('bad-header.csv', 'level,code\r\nSTATE,X\r\n')]);
      assert.equal(noHeader.code, 2);
      assert.match(noHeader.stderr, /MISSING_COLUMN/);
      const latin1 = path.join(workDir, 'latin1.csv');
      await fsp.writeFile(
        latin1,
        Buffer.concat([Buffer.from(`${HEADER}\r\nSTATE,SLAT,,`), Buffer.from([0xe9, 0xff]), Buffer.from(',x,ACTIVE,\r\n')]),
      );
      const notUtf8 = await runCli(['--file', latin1]);
      assert.equal(notUtf8.code, 2);
      assert.match(notUtf8.stderr, /not valid UTF-8/);
      assert.equal(await stored('STATE', 'SLAT'), null);
      const env = { ...process.env, NODE_ENV: 'test', MONGODB_URI: URI, MONGODB_DB: dbName };
      for (const args of [[], ['--operator'], ['--operator', '--yes'], ['--operator', 'x', '--file']]) {
        const r = await execFileAsync(process.execPath, [CLI, ...args], { env }).then(
          () => ({ code: 0 }),
          (e) => ({ code: e.code }),
        );
        assert.equal(r.code, 2, JSON.stringify(args));
      }
    });
  });

  test('every answer from the geography operations matches the contract, and no log line carries a request body', () => {
    assert.deepEqual(conformance.violations, []);
    assert.ok(conformance.stats.checked > 60, `only ${conformance.stats.checked} responses were checked`);
    assert.ok(!logLines.join('\n').includes('परीक्षण'), 'place names from request bodies are not logged');
  });
});
