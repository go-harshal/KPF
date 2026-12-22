// Geography checks that need no database: the registration chain rule (against a minimal in-memory collection), the shape of the stored
// document and its validator against the shared rules, the handlers and limits, and the import command-line tool's early exits.
// Every name, code and PIN code is SYNTHETIC. The database behaviour is covered by geography.integration.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { ObjectId } from 'mongodb';
import { authz, geographyRules as rules } from '@kpf/shared';
import { COLLECTION_SPECS } from '../src/db/indexes.js';
import { GEO_NODES, GEO_TYPES, geoNodesSpec } from '../src/db/geo.js';
import { createGeographyHandlers } from '../src/handlers/geography-handlers.js';
import {
  createGeographyService,
  NO_ORDERS_MODULE_YET_GUARD,
  parseAlsoDeactivate,
  parseAlsoReactivate,
  toGeoResource,
} from '../src/services/geography-service.js';

const execFileAsync = promisify(execFile);
const CLI = fileURLToPath(new URL('../scripts/import-geography.js', import.meta.url));

const LEVELS = rules.GEO_LEVELS;
const doc = (type, parent, over = {}) => ({
  _id: new ObjectId(),
  type,
  code: type === 'PIN_CODE' ? '999001' : `${type.slice(0, 2)}1`,
  parentId: parent?._id ?? null,
  nameEn: `en ${type}`,
  nameHi: `हि ${type}`,
  active: true,
  sortOrder: 0,
  version: 1,
  createdAt: new Date('2026-12-08T10:00:00Z'),
  updatedAt: new Date('2026-12-08T11:00:00Z'),
  ...over,
});
const chainDocs = () => {
  const out = [];
  for (const level of LEVELS) out.push(doc(level, out.at(-1) ?? null));
  return out;
};
const addressOf = (docs) => ({
  stateId: String(docs[0]._id),
  districtId: String(docs[1]._id),
  talukaId: String(docs[2]._id),
  villageCityId: String(docs[3]._id),
  pinCodeId: String(docs[4]._id),
});
// Only what isServiceableAddress uses: find({ _id: { $in: [...] } }).toArray(). `queries` records every query that reached the "database".
const serviceOver = (docs, queries = []) =>
  createGeographyService({
    client: {},
    db: {
      collection: () => ({
        find: (f) => (queries.push(f), { toArray: async () => docs.filter((d) => f._id.$in.some((i) => String(i) === String(d._id))) }),
      }),
    },
    areaGuard: NO_ORDERS_MODULE_YET_GUARD,
  });

test('registration: an address of five active places that form one chain is serviceable; an empty master serves nothing', async () => {
  const docs = chainDocs();
  assert.equal(await serviceOver(docs).isServiceableAddress(addressOf(docs)), true);
  assert.equal(await serviceOver([]).isServiceableAddress(addressOf(docs)), false, 'the master starts empty and then serves nothing');
});

test('registration: the resolved address carries the PIN code and the English name of each level, taken from the right place', async () => {
  const docs = chainDocs();
  docs.forEach((d, i) => (d.nameEn = `Name of level ${i}`));
  docs[4].code = '999123';
  const resolved = await serviceOver(docs).resolveServiceableAddress(addressOf(docs));
  assert.deepEqual(resolved, {
    pinCode: '999123',
    stateName: 'Name of level 0',
    districtName: 'Name of level 1',
    talukaName: 'Name of level 2',
    villageCityName: 'Name of level 3',
  });
  assert.equal(
    await serviceOver([]).resolveServiceableAddress(addressOf(docs)),
    null,
    'nothing is resolved for an address that is not served',
  );
});

test('registration: every place must be active, at every level', async () => {
  for (let i = 0; i < LEVELS.length; i += 1) {
    const docs = chainDocs();
    docs[i].active = false;
    assert.equal(await serviceOver(docs).isServiceableAddress(addressOf(docs)), false, `${LEVELS[i]} inactive`);
  }
});

test('registration: each place must be a child of the one before, and each must be the right level', async () => {
  for (let i = 0; i < LEVELS.length; i += 1) {
    const docs = chainDocs();
    docs[i].parentId = new ObjectId(); // somewhere else; for a state, a parent it must not have
    assert.equal(await serviceOver(docs).isServiceableAddress(addressOf(docs)), false, `${LEVELS[i]} with a different parent`);
  }
  for (let i = 0; i < LEVELS.length; i += 1) {
    const docs = chainDocs();
    docs[i].type = LEVELS[(i + 1) % LEVELS.length];
    assert.equal(await serviceOver(docs).isServiceableAddress(addressOf(docs)), false, `${LEVELS[i]} stored as another level`);
  }
  const docs = chainDocs();
  const address = addressOf(docs);
  assert.equal(await serviceOver(docs).isServiceableAddress({ ...address, districtId: address.stateId }), false, 'the same place twice');
  assert.equal(
    await serviceOver(docs).isServiceableAddress({ ...address, talukaId: address.villageCityId, villageCityId: address.talukaId }),
    false,
    'two levels swapped',
  );
});

test('registration: missing, malformed or unknown ids are not serviceable and never throw', async () => {
  const docs = chainDocs();
  const address = addressOf(docs);
  const service = serviceOver(docs);
  for (const key of Object.keys(address)) {
    assert.equal(await service.isServiceableAddress({ ...address, [key]: undefined }), false, `${key} missing`);
    assert.equal(await service.isServiceableAddress({ ...address, [key]: 'not-an-id' }), false, `${key} malformed`);
    assert.equal(await service.isServiceableAddress({ ...address, [key]: { $ne: null } }), false, `${key} an object`);
    assert.equal(await service.isServiceableAddress({ ...address, [key]: new ObjectId().toHexString() }), false, `${key} unknown`);
  }
  for (const bad of [undefined, null, {}, 'x', 5, []]) assert.equal(await service.isServiceableAddress(bad), false, JSON.stringify(bad));
  // Obviously bad input is refused without asking the database anything.
  const queries = [];
  const quiet = serviceOver(docs, queries);
  for (const key of Object.keys(address)) {
    await quiet.isServiceableAddress({ ...address, [key]: undefined });
    await quiet.isServiceableAddress({ ...address, [key]: 'not-an-id' });
  }
  await quiet.isServiceableAddress({ ...address, districtId: address.stateId });
  assert.equal(queries.length, 0, 'missing, malformed and repeated ids never reach the database');
  await quiet.isServiceableAddress(address);
  assert.equal(queries.length, 1, 'a well-formed address costs one query');
  assert.equal(
    await service.isServiceableAddress({ ...address, pinCodeId: address.pinCodeId.toUpperCase() }),
    true,
    'hex ids are case-insensitive',
  );
});

test('a service cannot be built without a pending-orders guard', () => {
  assert.throws(() => createGeographyService({ client: {}, db: {} }), /areaGuard is required/);
  assert.throws(() => createGeographyService({ client: {}, db: {}, areaGuard: { hasPendingOrders: true } }), /areaGuard is required/);
});

test('the stand-in guard says no pending orders (there is no orders module yet) and cannot be changed', async () => {
  assert.equal(await NO_ORDERS_MODULE_YET_GUARD.hasPendingOrders({ level: 'STATE', nodeId: 'x' }), false);
  assert.ok(Object.isFrozen(NO_ORDERS_MODULE_YET_GUARD));
});

test('the public resource has no version or dates; the admin resource has them; a state has no parentId', () => {
  const [state, district] = chainDocs();
  assert.deepEqual(toGeoResource(state), {
    id: String(state._id),
    level: 'STATE',
    code: state.code,
    name: { en: 'en STATE', hi: 'हि STATE' },
    status: 'ACTIVE',
    sortOrder: 0,
  });
  assert.equal(toGeoResource(district).parentId, String(state._id));
  const detail = toGeoResource({ ...district, active: false, sortOrder: 7 }, { detail: true });
  assert.deepEqual(
    [detail.status, detail.sortOrder, detail.version, detail.createdAt, detail.updatedAt],
    ['INACTIVE', 7, 1, '2026-12-08T10:00:00.000Z', '2026-12-08T11:00:00.000Z'],
  );
});

// ---------------------------------------------------------------- the stored document
test('the collection spec is registered, never empty by default, and its unique key is level + code', () => {
  assert.ok(COLLECTION_SPECS.includes(geoNodesSpec));
  assert.equal(geoNodesSpec.name, GEO_NODES);
  assert.deepEqual(GEO_TYPES, LEVELS, 'the database and the rules know the same five levels in the same order');
  const unique = geoNodesSpec.indexes.filter((i) => i.options.unique);
  assert.deepEqual(
    unique.map((i) => i.key),
    [{ type: 1, code: 1 }],
  );
  const names = geoNodesSpec.indexes.map((i) => i.options.name);
  assert.equal(new Set(names).size, names.length, 'index names are unique');
});

test('the database validator accepts the same codes as the shared rules (drift guard)', () => {
  const branches = geoNodesSpec.validator.$jsonSchema.anyOf;
  const patternFor = (level) => new RegExp(branches.find((b) => b.properties.type.enum.includes(level)).properties.code.pattern);
  const samples = [
    '',
    '0',
    '1',
    'A',
    'a',
    'AB',
    'A-B',
    'A_B',
    '-A',
    '_A',
    'A B',
    'A'.repeat(20),
    'A'.repeat(21),
    '123456',
    '012345',
    '12345',
    '1234567',
    'X1234',
    'अब',
  ];
  for (const level of LEVELS)
    for (const code of samples)
      assert.equal(patternFor(level).test(code), rules.codeIsValid(level, code), `${level} ${JSON.stringify(code)}`);
  // parent rules: only a state has no parent
  const parentOf = (level) => branches.find((b) => b.properties.type.enum.includes(level)).properties.parentId.bsonType;
  assert.deepEqual(LEVELS.map(parentOf), ['null', 'objectId', 'objectId', 'objectId', 'objectId']);
  const required = geoNodesSpec.validator.$jsonSchema.required;
  for (const f of ['type', 'code', 'parentId', 'nameEn', 'nameHi', 'active', 'sortOrder', 'version', 'createdAt', 'updatedAt'])
    assert.ok(required.includes(f), f);
  const props = geoNodesSpec.validator.$jsonSchema.properties;
  assert.deepEqual(
    [props.nameEn.maxLength, props.nameHi.maxLength, props.sortOrder.maximum, props.code.maxLength],
    [rules.NAME_MAX, rules.NAME_MAX, rules.SORT_ORDER_MAX, 20],
  );
});

// ---------------------------------------------------------------- handlers and limits
const GEO_OPS = [
  'get_geo_states',
  'get_geo_districts',
  'get_geo_talukas',
  'get_geo_villages',
  'get_geo_pincodes',
  'get_admin_geo_nodes',
  'post_admin_geo_nodes',
  'patch_admin_geo_nodes_id',
  'get_admin_geo_nodes_id_deactivation_preview',
  'get_admin_geo_nodes_id_reactivation_preview',
  'post_admin_geo_nodes_id_reactivate_customers',
  'post_admin_geo_nodes_id_remove',
];

test('the handlers cover exactly the twelve geography operations of the contract', () => {
  const handlers = createGeographyHandlers({ geography: {} });
  assert.deepEqual(Object.keys(handlers).sort(), [...GEO_OPS].sort());
  const fromPolicy = Object.entries(authz.OPERATIONS)
    .filter(([, o]) => /^\/(geo\/|admin\/geo\/)/.test(o.p))
    .map(([id]) => id)
    .sort();
  assert.deepEqual(fromPolicy, [...GEO_OPS].sort(), 'no geography operation is left without a handler');
});

test('the public pickers are limited per address and only per address; the five limits are the same', () => {
  const publicOps = GEO_OPS.filter((id) => authz.OPERATIONS[id].kind === 'public');
  assert.deepEqual(publicOps.sort(), Object.keys(rules.GEO_LOOKUP_POLICY).sort());
  for (const id of publicOps)
    assert.deepEqual(rules.GEO_LOOKUP_POLICY[id], { limits: [{ key: 'ip', max: 300, windowSeconds: 60 }], cooldownSeconds: 0 });
  const handlers = createGeographyHandlers({ geography: {} });
  for (const id of publicOps)
    assert.deepEqual(handlers[id].rateLimit({}, { ip: '1.2.3.4', principal: { id: 'u' } }), { ip: '1.2.3.4' }, id);
  assert.ok(Object.isFrozen(rules.GEO_LOOKUP_POLICY));
});

test('the public handlers pass the right level and parent query name; the admin handlers pass the caller and the If-Match header', async () => {
  const seen = [];
  const handlers = createGeographyHandlers({
    geography: {
      listPublic: async (a) => (seen.push(a), { items: [], nextCursor: null }),
      listAdmin: async (q) => (seen.push({ admin: q }), { items: [], nextCursor: null }),
      create: async (a) => (
        seen.push({ create: a }),
        {
          _id: new ObjectId(),
          type: 'STATE',
          code: 'S1',
          nameEn: 'a',
          nameHi: 'क',
          active: true,
          sortOrder: 0,
          version: 1,
          parentId: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        }
      ),
      update: async (a) => (
        seen.push({ update: a }),
        {
          _id: new ObjectId(),
          type: 'STATE',
          code: 'S1',
          nameEn: 'a',
          nameHi: 'क',
          active: true,
          sortOrder: 0,
          version: 4,
          parentId: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        }
      ),
    },
  });
  const req = { query: { q: 1 }, body: { b: 1 }, params: { id: 'abc' }, id: 'req-1', get: (h) => (h === 'If-Match' ? '"3"' : undefined) };
  const user = { _id: new ObjectId(), managementRole: 'SUPER_ADMIN', fullName: 'Test Admin' };
  const expected = {
    get_geo_states: ['STATE', null],
    get_geo_districts: ['DISTRICT', 'stateId'],
    get_geo_talukas: ['TALUKA', 'districtId'],
    get_geo_villages: ['VILLAGE_CITY', 'talukaId'],
    get_geo_pincodes: ['PIN_CODE', 'villageCityId'],
  };
  for (const [id, [level, parentParam]] of Object.entries(expected)) {
    const r = await handlers[id].handle({ req });
    assert.equal(r.status, 200);
    assert.deepEqual(seen.pop(), { level, parentParam, query: { q: 1 } }, id);
  }
  assert.equal((await handlers.get_admin_geo_nodes.handle({ req })).status, 200);
  assert.deepEqual(seen.pop(), { admin: { q: 1 } });
  const made = await handlers.post_admin_geo_nodes.handle({ req, user, ip: '9.9.9.9' });
  assert.equal(made.headers.ETag, '"1"');
  assert.equal(made.data.version, 1);
  const call = seen.pop().create;
  assert.deepEqual(
    [call.body, call.requestId, call.ip, call.actor.role, call.actor.fullName, String(call.actor.id)],
    [{ b: 1 }, 'req-1', '9.9.9.9', 'SUPER_ADMIN', 'Test Admin', String(user._id)],
  );
  const changed = await handlers.patch_admin_geo_nodes_id.handle({ req, user, ip: '9.9.9.9' });
  assert.equal(changed.headers.ETag, '"4"');
  const u = seen.pop().update;
  assert.deepEqual([u.id, u.ifMatch, u.body, u.requestId], ['abc', '"3"', { b: 1 }, 'req-1']);
});

// ---------------------------------------------------------------- the import tool: exits before any database is touched
test('the import tool refuses bad usage and unusable files (exit 2) before it connects to anything', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'kpf-geo-cli-'));
  try {
    const env = { ...process.env, NODE_ENV: 'test', MONGODB_URI: '', MONGODB_DB: 'kpf_never_used' };
    const run = (args) =>
      execFileAsync(process.execPath, [CLI, ...args], { env }).then(
        (r) => ({ code: 0, ...r }),
        (e) => ({ code: e.code, stdout: e.stdout, stderr: e.stderr }),
      );
    for (const args of [
      [],
      ['--yes'],
      ['--operator'],
      ['--operator', '--yes'],
      ['--operator', 'x', '--file'],
      ['--operator', 'x', '--report-dir'],
    ]) {
      const r = await run(args);
      assert.equal(r.code, 2, JSON.stringify(args));
      assert.match(r.stderr, /usage: import-geography\.js/);
    }
    const missing = await run(['--operator', 'x', '--file', path.join(dir, 'nope.csv')]);
    assert.equal(missing.code, 2);
    assert.match(missing.stderr, /Cannot read the file nope\.csv\./);
    assert.ok(!missing.stderr.includes(dir), 'only the file name is shown, not the folder');

    const latin1 = path.join(dir, 'latin1.csv');
    await fsp.writeFile(latin1, Buffer.concat([Buffer.from('level,code\r\nSTATE,'), Buffer.from([0xe9, 0xff])]));
    const notUtf8 = await run(['--operator', 'x', '--file', latin1]);
    assert.equal(notUtf8.code, 2);
    assert.match(notUtf8.stderr, /not valid UTF-8/);

    const big = path.join(dir, 'big.csv');
    await fsp.writeFile(big, Buffer.alloc(rules.IMPORT_MAX_BYTES + 1, 0x61));
    const tooBig = await run(['--operator', 'x', '--file', big]);
    assert.equal(tooBig.code, 2);
    assert.match(tooBig.stderr, /the limit is 10485760/);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('P1-526 the list of customers chosen with a place: none is fine, up to 50 distinct ids, anything else is refused', () => {
  const id = (n) => n.toString(16).padStart(24, '0');
  assert.deepEqual(parseAlsoDeactivate(undefined), { ok: true, ids: [] });
  assert.deepEqual(parseAlsoDeactivate([id(1), id(2)]), { ok: true, ids: [id(1), id(2)] });
  assert.equal(parseAlsoDeactivate(Array.from({ length: 50 }, (_, i) => id(i + 1))).ok, true);
  for (const bad of ['x', {}, [id(1), id(1)], ['nope'], [5], Array.from({ length: 51 }, (_, i) => id(i + 1))])
    assert.deepEqual(parseAlsoDeactivate(bad), { ok: false, reason: 'ALSO_DEACTIVATE_NOT_VALID' });
});

test('P1-535 the customers brought back with a place switch-on: ids and a reason go together, up to 500 distinct ids, reason 3 to 500', () => {
  const id = (n) => n.toString(16).padStart(24, '0');
  assert.deepEqual(parseAlsoReactivate(undefined, undefined), { ok: true, ids: [], reason: null });
  assert.deepEqual(parseAlsoReactivate([id(1), id(2)], '  Open again '), { ok: true, ids: [id(1), id(2)], reason: 'Open again' });
  assert.equal(
    parseAlsoReactivate(
      Array.from({ length: 500 }, (_, i) => id(i + 1)),
      'ok then',
    ).ok,
    true,
  );
  for (const bad of ['x', {}, [id(1), id(1)], ['nope'], [5], Array.from({ length: 501 }, (_, i) => id(i + 1))])
    assert.equal(parseAlsoReactivate(bad, 'ok then').reason, 'ALSO_REACTIVATE_NOT_VALID');
  assert.deepEqual(parseAlsoReactivate([id(1)], undefined), { ok: false, path: 'alsoReactivateReason', reason: 'LENGTH_3_TO_500' });
  assert.deepEqual(parseAlsoReactivate([id(1)], 'x'), { ok: false, path: 'alsoReactivateReason', reason: 'LENGTH_3_TO_500' });
  assert.equal(parseAlsoReactivate([id(1)], 'y'.repeat(501)).reason, 'LENGTH_3_TO_500');
  assert.deepEqual(parseAlsoReactivate(undefined, 'a reason'), {
    ok: false,
    path: 'alsoReactivateReason',
    reason: 'ALSO_REACTIVATE_NOT_APPLICABLE',
  });
});
