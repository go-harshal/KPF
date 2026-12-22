// Waiting changes, timed publication and version history of products and categories (PRD 9.4; D-0275), over real HTTP against the
// composed app and a real MongoDB replica set, plus the worker job that publishes on time.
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
import { createCatalogueMastersService } from '../src/services/catalogue-masters-service.js';
import { createProductService } from '../src/services/product-service.js';
import { publishScheduled } from '../src/worker/jobs.js';

const URI = process.env.MONGODB_URI;
if (process.env.KPF_REQUIRE_DB === '1' && !URI) {
  test('MongoDB integration tests must not be skipped in CI', () => assert.fail('KPF_REQUIRE_DB=1 but MONGODB_URI is not set'));
}

const PASSWORD = 'general manager pass 4455';
const HOUR = 3600 * 1000;

describe('catalogue drafts, timed publication and history (D-0275)', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
  let ctx;
  let dbName;
  let server;
  let base;
  let ipCounter = 10;
  const conformance = createConformanceMiddleware();
  const staff = {};
  const logLines = [];
  const log = createLogger({ write: (line) => logLines.push(line), service: 'kpf-test' });
  let unit;
  let otherUnit;
  let cat;
  let pin;

  before(async () => {
    assert.notEqual(process.env.NODE_ENV, 'production', 'never run integration tests against production');
    dbName = `kpf_test_${crypto.randomBytes(6).toString('hex')}`;
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test-publishing' });
    await ensureCollections(ctx.db);
    const env = loadEnv({ NODE_ENV: 'test', TRUST_PROXY_HOPS: '1' });
    const app = buildApp({ env, db: ctx.db, client: ctx.client, version: 'test', responseCheck: conformance.middleware, log });
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    base = `http://127.0.0.1:${server.address().port}/api/v1`;
    for (const role of ['SUPER_ADMIN', 'GENERAL_MANAGER', 'ASSISTANT_MANAGER']) staff[role] = await signedInManager(role);

    unit = (await ok('POST', '/admin/catalogue/units', { body: { code: 'BIRD', name: bi('Bird'), precision: 0 } })).data.id;
    otherUnit = (await ok('POST', '/admin/catalogue/units', { body: { code: 'CRATE', name: bi('Crate'), precision: 0 } })).data.id;
    cat = await publishedCategory('POULTRY', 'Poultry');
    pin = new ObjectId();
    const now = new Date();
    await ctx.db.collection('geoNodes').insertOne({
      _id: pin,
      type: 'PIN_CODE',
      code: '777777',
      parentId: new ObjectId(),
      nameEn: 'Test PIN',
      nameHi: 'पिन',
      active: true,
      sortOrder: 0,
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
  });
  after(async () => {
    if (server) await new Promise((r) => server.close(r));
    if (!ctx) return;
    if (dbName.startsWith('kpf_test_')) await ctx.db.dropDatabase();
    await ctx.close();
  });

  const newIp = () => `10.5.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;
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
    return { status: res.status, json: text ? JSON.parse(text) : null };
  }
  const as = (role) => staff[role].token;
  async function ok(method, path, opts = {}) {
    const r = await call(method, path, { token: as('SUPER_ADMIN'), ...opts });
    assert.ok(r.status < 300, `${method} ${path} -> ${r.status} ${JSON.stringify(r.json)}`);
    return r.json;
  }
  const bi = (en, hi = 'हिंदी') => ({ en, hi });
  const match = (version) => ({ 'If-Match': `"${version}"` });
  const rand = (n) => crypto.randomBytes(n).toString('hex');
  const audit = (action, targetId) => ctx.db.collection('auditEvents').find({ action, targetId }).sort({ createdAt: 1, _id: 1 }).toArray();
  const stored = (collection, id) => ctx.db.collection(collection).findOne({ _id: new ObjectId(id) });

  async function signedInManager(role) {
    const email = `${role.toLowerCase()}-${rand(4)}@example.test`;
    const { insertedId } = await ctx.db.collection('users').insertOne({
      principalType: 'MANAGEMENT',
      fullName: `Test ${role}`,
      email,
      emailKey: email,
      emailVerifiedAt: new Date(),
      passwordHash: await hashPassword(PASSWORD),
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
    const login = await call('POST', '/auth/admin/login', { body: { email, password: PASSWORD, deviceName: 'office pc' } });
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

  const categoryUrl = (id) => `/admin/catalogue/categories/${id}`;
  const productUrl = (id) => `/admin/catalogue/products/${id}`;
  async function publishedCategory(code, name) {
    const made = await ok('POST', '/admin/catalogue/categories', { body: { code, name: bi(name) } });
    await ok('POST', `${categoryUrl(made.data.id)}/publish`, { body: { publishNow: true }, headers: match(1) });
    return made.data.id;
  }
  const productBody = (sku, over = {}) => ({
    sku,
    name: bi(`Product ${sku}`),
    categoryId: cat,
    unitId: unit,
    visibility: 'VISIBLE',
    taxCode: '0105',
    gstRateBps: 0,
    serviceability: { pinCodeIds: [String(pin)], customerTypes: ['TRADER'] },
    ...over,
  });
  async function publishedProduct(sku, over) {
    const made = await ok('POST', '/admin/catalogue/products', { body: productBody(sku, over) });
    const pub = await ok('POST', `${productUrl(made.data.id)}/publish`, { body: { publishNow: true }, headers: match(1) });
    return pub.data;
  }
  const workerAt = (ms) => {
    const clock = () => new Date(ms);
    return publishScheduled({
      db: ctx.db,
      masters: createCatalogueMastersService({ client: ctx.client, db: ctx.db, clock }),
      products: createProductService({ client: ctx.client, db: ctx.db, clock }),
      clock,
      onError: (err) => assert.fail(`worker error: ${err?.stack ?? err}`),
    });
  };
  const inTwoHours = () => new Date(Date.now() + 2 * HOUR).toISOString();

  test('a change to a published product waits: customers keep the live one until it is published', async () => {
    const p = await publishedProduct('WAIT-1');
    const saved = await ok('PATCH', productUrl(p.id), {
      body: productBody('WAIT-1', { name: bi('New name'), visibility: 'HIDDEN' }),
      headers: match(p.version),
    });
    assert.equal(saved.data.name.en, 'Product WAIT-1', 'the live name is unchanged');
    assert.equal(saved.data.visibility, 'VISIBLE');
    assert.deepEqual(saved.data.pendingChanges.fields.sort(), ['name', 'visibility']);
    assert.equal(saved.data.pendingChanges.content.name.en, 'New name');
    assert.equal(saved.data.pendingChanges.updatedBy.role, 'SUPER_ADMIN');
    const live = await stored('products', p.id);
    assert.equal(live.name.en, 'Product WAIT-1');
    const [drafted] = await audit('catalogue.product.draft', p.id);
    assert.equal(drafted.before.name.en, 'Product WAIT-1');
    assert.equal(drafted.after.name.en, 'New name');

    // the list says something is waiting, without the content
    const list = await ok('GET', '/admin/catalogue/products');
    const row = list.items.find((x) => x.id === p.id);
    assert.ok(row.pendingChanges);
    assert.equal(row.pendingChanges.content, undefined);

    // saving what is live again leaves nothing waiting
    const back = await ok('PATCH', productUrl(p.id), { body: productBody('WAIT-1'), headers: match(saved.data.version) });
    assert.equal(back.data.pendingChanges, undefined);
    // and publishing with nothing waiting is refused
    const none = await call('POST', `${productUrl(p.id)}/publish`, {
      token: as('SUPER_ADMIN'),
      body: { publishNow: true },
      headers: match(back.data.version),
    });
    assert.equal(none.status, 409);
    assert.equal(none.json.code, 'STATUS_NOT_ALLOWED');
  });

  test('publishing now applies the waiting change; variants wait like everything else; the history keeps each publish', async () => {
    const p = await publishedProduct('HIST-1');
    const v = await ok('POST', `${productUrl(p.id)}/variants`, {
      body: { variants: [{ code: 'BIG', name: bi('Big'), isActive: true }], expectedVersion: p.version },
    });
    assert.deepEqual(v.data.variants, [], 'the new option is not live');
    assert.deepEqual(v.data.pendingChanges.fields, ['variants']);
    const variantId = v.data.pendingChanges.content.variants[0].id;
    const named = await ok('PATCH', productUrl(p.id), {
      body: productBody('HIST-1', { name: bi('Second name') }),
      headers: match(v.data.version),
    });
    assert.deepEqual(named.data.pendingChanges.fields.sort(), ['name', 'variants'], 'the waiting variant is kept by the later save');

    const pub = await ok('POST', `${productUrl(p.id)}/publish`, { body: { publishNow: true }, headers: match(named.data.version) });
    assert.equal(pub.data.name.en, 'Second name');
    assert.equal(pub.data.variants[0].id, variantId, 'the option keeps the id it was given while waiting');
    assert.equal(pub.data.pendingChanges, undefined);

    const history = await ok('GET', `${productUrl(p.id)}/history`, { token: as('ASSISTANT_MANAGER') });
    assert.deepEqual(
      history.items.map((x) => [x.number, x.via, x.current, x.content.name.en]),
      [
        [2, 'NOW', true, 'Second name'],
        [1, 'NOW', false, 'Product HIST-1'],
      ],
    );
    assert.equal(history.items[0].publishedBy.role, 'SUPER_ADMIN');
    const first = await ok('GET', `${productUrl(p.id)}/history?limit=1`);
    assert.equal(first.items.length, 1);
    assert.ok(first.nextCursor);
    const next = await ok('GET', `${productUrl(p.id)}/history?limit=1&cursor=${first.nextCursor}`);
    assert.equal(next.items[0].number, 1);
    assert.equal(next.nextCursor, null);
    const bad = await call('GET', `${productUrl(p.id)}/history?cursor=zzz`, { token: as('SUPER_ADMIN') });
    assert.equal(bad.status, 422);

    // restore: Super Admin only; the option made since stays, switched off; nothing is live until published
    const restoreUrl = `${productUrl(p.id)}/restore`;
    const body = { versionNo: 1, reason: 'the old text was right', expectedVersion: pub.data.version };
    assert.equal((await call('POST', restoreUrl, { token: as('GENERAL_MANAGER'), body })).status, 403);
    const missing = await call('POST', restoreUrl, { token: as('SUPER_ADMIN'), body: { ...body, versionNo: 9 } });
    assert.equal(missing.status, 422);
    const restored = await ok('POST', restoreUrl, { body });
    assert.equal(restored.data.name.en, 'Second name');
    assert.equal(restored.data.pendingChanges.restoredFrom, 1);
    assert.equal(restored.data.pendingChanges.content.name.en, 'Product HIST-1');
    assert.equal(restored.data.pendingChanges.content.variants[0].isActive, false);
    assert.equal((await audit('catalogue.product.restore', p.id))[0].reason, 'the old text was right');
    const again = await call('POST', restoreUrl, {
      token: as('SUPER_ADMIN'),
      body: { ...body, expectedVersion: restored.data.version },
    });
    assert.equal(again.status, 409);
    assert.equal(again.json.code, 'NOTHING_TO_CHANGE');

    // discard the restored change
    const discardUrl = `${productUrl(p.id)}/discard`;
    const stale = await call('POST', discardUrl, {
      token: as('SUPER_ADMIN'),
      body: { target: 'CHANGES', expectedVersion: restored.data.version - 1 },
    });
    assert.equal(stale.status, 412);
    assert.equal(
      (await call('POST', discardUrl, { token: as('ASSISTANT_MANAGER'), body: { target: 'CHANGES', expectedVersion: 1 } })).status,
      403,
    );
    const dropped = await ok('POST', discardUrl, {
      token: as('GENERAL_MANAGER'),
      body: { target: 'CHANGES', expectedVersion: restored.data.version },
    });
    assert.equal(dropped.data.pendingChanges, undefined);
    assert.equal(dropped.data.name.en, 'Second name');
    const nothing = await call('POST', discardUrl, {
      token: as('SUPER_ADMIN'),
      body: { target: 'CHANGES', expectedVersion: dropped.data.version },
    });
    assert.equal(nothing.json.code, 'NO_PENDING_CHANGES');
  });

  test('a set time: the worker publishes it then and not before, under the name of who set it', async () => {
    const p = await publishedProduct('TIME-1');
    const saved = await ok('PATCH', productUrl(p.id), {
      body: productBody('TIME-1', { name: bi('From tomorrow') }),
      headers: match(p.version),
    });
    const publishUrl = `${productUrl(p.id)}/publish`;
    for (const [body, reason] of [
      [{ publishAt: new Date(Date.now() - HOUR).toISOString() }, 'past'],
      [{ publishAt: new Date(Date.now() + 400 * 24 * HOUR).toISOString() }, 'over a year'],
      [{ publishAt: inTwoHours(), publishNow: true }, 'both'],
      [{}, 'neither'],
    ]) {
      const r = await call('POST', publishUrl, { token: as('SUPER_ADMIN'), body, headers: match(saved.data.version) });
      assert.equal(r.status, 422, reason);
    }
    const at = inTwoHours();
    const set = await ok('POST', publishUrl, {
      token: as('GENERAL_MANAGER'),
      body: { publishAt: at },
      headers: match(saved.data.version),
    });
    assert.equal(set.data.scheduledPublishAt, at);
    assert.equal(set.data.scheduledBy.role, 'GENERAL_MANAGER');
    assert.equal(set.data.name.en, 'Product TIME-1');

    // saving with nothing changed keeps the time; a change drops it
    const same = await ok('PATCH', productUrl(p.id), {
      body: productBody('TIME-1', { name: bi('From tomorrow') }),
      headers: match(set.data.version),
    });
    assert.equal(same.data.scheduledPublishAt, at);
    const changed = await ok('PATCH', productUrl(p.id), {
      body: productBody('TIME-1', { name: bi('From tomorrow!') }),
      headers: match(same.data.version),
    });
    assert.equal(changed.data.scheduledPublishAt, undefined);
    const again = await ok('POST', publishUrl, { body: { publishAt: at }, headers: match(changed.data.version) });
    const off = await ok('POST', `${productUrl(p.id)}/discard`, {
      body: { target: 'SCHEDULE', expectedVersion: again.data.version },
    });
    assert.equal(off.data.scheduledPublishAt, undefined);
    assert.ok(off.data.pendingChanges, 'the change still waits');
    const nothing = await call('POST', `${productUrl(p.id)}/discard`, {
      token: as('SUPER_ADMIN'),
      body: { target: 'SCHEDULE', expectedVersion: off.data.version },
    });
    assert.equal(nothing.json.code, 'NOTHING_SCHEDULED');

    const timed = await ok('POST', publishUrl, {
      token: as('GENERAL_MANAGER'),
      body: { publishAt: at },
      headers: match(off.data.version),
    });
    assert.deepEqual(await workerAt(Date.now() + HOUR), { published: 0, failed: 0, errors: 0 });
    assert.equal((await stored('products', p.id)).name.en, 'Product TIME-1');
    assert.deepEqual(await workerAt(Date.parse(at) + 1000), { published: 1, failed: 0, errors: 0 });
    const live = await ok('GET', productUrl(p.id));
    assert.equal(live.data.name.en, 'From tomorrow!');
    assert.equal(live.data.pendingChanges, undefined);
    assert.equal(live.data.scheduledPublishAt, undefined);
    assert.ok(live.data.version > timed.data.version);
    const history = await ok('GET', `${productUrl(p.id)}/history`);
    assert.equal(history.items[0].via, 'SCHEDULE');
    assert.equal(history.items[0].publishedBy.role, 'GENERAL_MANAGER');
    const published = await audit('catalogue.product.publish', p.id);
    assert.equal(published.at(-1).actorUserId, staff.GENERAL_MANAGER.id);
    // a second run finds nothing
    assert.deepEqual(await workerAt(Date.parse(at) + 2000), { published: 0, failed: 0, errors: 0 });
  });

  test('a timed publication that cannot happen keeps the change, drops the time and says why', async () => {
    const p = await publishedProduct('FAIL-1');
    const saved = await ok('PATCH', productUrl(p.id), {
      body: productBody('FAIL-1', { name: bi('Never') }),
      headers: match(p.version),
    });
    const at = inTwoHours();
    const set = await ok('POST', `${productUrl(p.id)}/publish`, { body: { publishAt: at }, headers: match(saved.data.version) });
    await ctx.db.collection('geoNodes').updateOne({ _id: pin }, { $set: { active: false } });
    try {
      assert.deepEqual(await workerAt(Date.parse(at) + 1000), { published: 0, failed: 1, errors: 0 });
    } finally {
      await ctx.db.collection('geoNodes').updateOne({ _id: pin }, { $set: { active: true } });
    }
    const after = await ok('GET', productUrl(p.id));
    assert.deepEqual(after.data.scheduleProblems.codes, ['PIN_CODE_NOT_ACTIVE']);
    assert.equal(after.data.scheduledPublishAt, undefined);
    assert.equal(after.data.name.en, 'Product FAIL-1');
    assert.equal(after.data.pendingChanges.content.name.en, 'Never');
    assert.ok(after.data.version > set.data.version);
    assert.equal((await audit('catalogue.product.scheduleFailed', p.id))[0].actorRole, 'SYSTEM');
    // the note can be dismissed
    const dismissed = await ok('POST', `${productUrl(p.id)}/discard`, {
      body: { target: 'SCHEDULE', expectedVersion: after.data.version },
    });
    assert.equal(dismissed.data.scheduleProblems, undefined);
  });

  test('a time set by someone who may no longer change the catalogue does not run', async () => {
    staff.LEAVER = await signedInManager('GENERAL_MANAGER');
    const made = await ok('POST', '/admin/catalogue/products', { body: productBody('LEFT-1') });
    const at = inTwoHours();
    await ok('POST', `${productUrl(made.data.id)}/publish`, {
      token: as('LEAVER'),
      body: { publishAt: at },
      headers: match(1),
    });
    await ctx.db.collection('userPermissionOverrides').insertOne({
      _id: new ObjectId(staff.LEAVER.id),
      restrictions: [{ area: 'catalogue', access: 'VIEW_ONLY', setByRole: 'SUPER_ADMIN' }],
      version: 1,
      updatedAt: new Date(),
    });
    assert.deepEqual(await workerAt(Date.parse(at) + 1000), { published: 0, failed: 1, errors: 0 });
    const after = await ok('GET', productUrl(made.data.id));
    assert.equal(after.data.status, 'DRAFT');
    assert.deepEqual(after.data.scheduleProblems.codes, ['SCHEDULER_NOT_ALLOWED']);
  });

  test('unpublishing keeps the newest work as the draft, and the live text stays in the history', async () => {
    const p = await publishedProduct('DOWN-1');
    await ctx.db.collection('catalogueVersions').deleteMany({ targetId: new ObjectId(p.id) }); // as if published before this existed
    const saved = await ok('PATCH', productUrl(p.id), {
      body: productBody('DOWN-1', { name: bi('Next text') }),
      headers: match(p.version),
    });
    const down = await ok('POST', `${productUrl(p.id)}/unpublish`, {
      body: { expectedVersion: saved.data.version, reason: 'season over' },
    });
    assert.equal(down.data.status, 'DRAFT');
    assert.equal(down.data.name.en, 'Next text');
    assert.equal(down.data.pendingChanges, undefined);
    const history = await ok('GET', `${productUrl(p.id)}/history`);
    assert.deepEqual(
      history.items.map((x) => [x.number, x.via, x.current, x.content.name.en]),
      [[1, 'EARLIER', false, 'Product DOWN-1']],
    );
    // a restore on a draft changes the draft itself
    const back = await ok('POST', `${productUrl(p.id)}/restore`, {
      body: { versionNo: 1, reason: 'keep the old text', expectedVersion: down.data.version },
    });
    assert.equal(back.data.name.en, 'Product DOWN-1');
    assert.equal(back.data.pendingChanges, undefined);
  });

  test('a unit or category that a waiting change points to cannot be switched off', async () => {
    const spare = await publishedCategory('SPARE', 'Spare');
    const p = await publishedProduct('MOVE-1');
    await ok('PATCH', productUrl(p.id), {
      body: productBody('MOVE-1', { categoryId: spare, unitId: otherUnit }),
      headers: match(p.version),
    });
    const archived = await call('POST', `${categoryUrl(spare)}/archive`, {
      token: as('SUPER_ADMIN'),
      body: { expectedVersion: 2 },
    });
    assert.equal(archived.status, 409);
    assert.equal(archived.json.code, 'CATEGORY_IN_USE');
    const off = await call('PATCH', `/admin/catalogue/units/${otherUnit}`, {
      token: as('SUPER_ADMIN'),
      body: { code: 'CRATE', name: bi('Crate'), precision: 0, isActive: false },
      headers: match(1),
    });
    assert.equal(off.status, 409);
    assert.equal(off.json.code, 'UNIT_IN_USE');
  });

  test('categories: the change waits, can be timed and published, and an earlier version restored', async () => {
    const id = await publishedCategory('EGGS', 'Eggs');
    const edited = await ok('PATCH', categoryUrl(id), {
      body: { code: 'EGGS', name: bi('Table eggs'), sortOrder: 3 },
      headers: match(2),
    });
    assert.equal(edited.data.name.en, 'Eggs');
    assert.deepEqual(edited.data.pendingChanges.fields.sort(), ['name', 'sortOrder']);
    const at = inTwoHours();
    await ok('POST', `${categoryUrl(id)}/publish`, { body: { publishAt: at }, headers: match(edited.data.version) });
    assert.deepEqual(await workerAt(Date.parse(at) + 1000), { published: 1, failed: 0, errors: 0 });
    const live = await ok('GET', categoryUrl(id));
    assert.equal(live.data.name.en, 'Table eggs');
    const history = await ok('GET', `${categoryUrl(id)}/history`, { token: as('ASSISTANT_MANAGER') });
    assert.deepEqual(
      history.items.map((x) => [x.number, x.via, x.content.name.en]),
      [
        [2, 'SCHEDULE', 'Table eggs'],
        [1, 'NOW', 'Eggs'],
      ],
    );
    assert.equal(
      (
        await call('POST', `${categoryUrl(id)}/restore`, {
          token: as('GENERAL_MANAGER'),
          body: { versionNo: 1, reason: 'as before', expectedVersion: live.data.version },
        })
      ).status,
      403,
    );
    const restored = await ok('POST', `${categoryUrl(id)}/restore`, {
      body: { versionNo: 1, reason: 'as before', expectedVersion: live.data.version },
    });
    assert.equal(restored.data.pendingChanges.content.name.en, 'Eggs');
    const gone = await ok('POST', `${categoryUrl(id)}/discard`, {
      body: { target: 'CHANGES', expectedVersion: restored.data.version },
    });
    assert.equal(gone.data.pendingChanges, undefined);
  });

  test('a time is not set for something that could not be published now', async () => {
    const root = await ok('POST', '/admin/catalogue/categories', { body: { code: 'FEED', name: bi('Feed') } });
    const child = await ok('POST', '/admin/catalogue/categories', {
      body: { code: 'STARTER', name: bi('Starter feed'), parentId: root.data.id },
    });
    const refused = await call('POST', `${categoryUrl(child.data.id)}/publish`, {
      token: as('SUPER_ADMIN'),
      body: { publishAt: inTwoHours() },
      headers: match(1),
    });
    assert.equal(refused.status, 409);
    assert.equal(refused.json.code, 'PARENT_NOT_PUBLISHED');
    const draft = await ok('POST', '/admin/catalogue/products', { body: productBody('NOTAX-1', { taxCode: undefined }) });
    const blocked = await call('POST', `${productUrl(draft.data.id)}/publish`, {
      token: as('SUPER_ADMIN'),
      body: { publishAt: inTwoHours() },
      headers: match(1),
    });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.json.code, 'PUBLISH_BLOCKED');
  });

  test('every response this suite provoked matches the contract', () => {
    assert.ok(conformance.stats.checked > 40, `only ${conformance.stats.checked} responses were checked`);
    const lines = conformance.violations.map((v) => `${v.method} ${v.route} -> ${v.status} ${v.kind} ${JSON.stringify(v.detail)}`);
    assert.deepEqual(lines, []);
  });
});
