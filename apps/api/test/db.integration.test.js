// Needs a real MongoDB replica set (transactions). Locally these tests SKIP when MONGODB_URI is unset.
// In CI set KPF_REQUIRE_DB=1 so a missing database FAILS instead of silently skipping.
import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { ApiError } from '@kpf/shared';
import { connect } from '../src/db/client.js';
import { ensureCollections } from '../src/db/indexes.js';
import { runInTransaction } from '../src/db/transaction.js';
import {
  executeIdempotent,
  beginIdempotent,
  completeIdempotent,
  releaseIdempotent,
  requestHash,
  sha256Hex,
  IDEMPOTENCY_COLLECTION,
} from '../src/db/idempotency.js';
import { appendAuditEvent } from '../src/db/audit.js';
import { updateVersioned, newVersioned } from '../src/db/version.js';

const URI = process.env.MONGODB_URI;
if (process.env.KPF_REQUIRE_DB === '1' && !URI) {
  test('MongoDB integration tests must not be skipped in CI', () => assert.fail('KPF_REQUIRE_DB=1 but MONGODB_URI is not set'));
}

describe('MongoDB core on a real replica set', { skip: URI ? false : 'MONGODB_URI not set; these tests need a replica set' }, () => {
  let ctx;
  let dbName;
  const coll = async (name) => {
    await ctx.db.createCollection(name);
    return ctx.db.collection(name);
  };

  before(async () => {
    assert.notEqual(process.env.NODE_ENV, 'production', 'never run integration tests against production');
    dbName = `kpf_test_${crypto.randomBytes(6).toString('hex')}`;
    ctx = await connect({ uri: URI, dbName, appName: 'kpf-test' });
    await ensureCollections(ctx.db);
  });
  after(async () => {
    if (!ctx) return;
    if (dbName.startsWith('kpf_test_')) await ctx.db.dropDatabase();
    await ctx.close();
  });

  test('ensureCollections is repeatable and installs validators and indexes', async () => {
    await ensureCollections(ctx.db);
    await ensureCollections(ctx.db);
    const idem = (await ctx.db.collection(IDEMPOTENCY_COLLECTION).indexes()).map((i) => i.name);
    assert.ok(idem.includes('uniq_scope_keyHash') && idem.includes('ttl_expiresAt'), idem.join());
    const audit = (await ctx.db.collection('auditEvents').indexes()).map((i) => i.name);
    for (const n of ['uniq_eventId', 'createdAt_desc', 'target_createdAt', 'actor_createdAt']) assert.ok(audit.includes(n), `missing ${n}`);
    const [info] = await ctx.db.listCollections({ name: 'auditEvents' }).toArray();
    assert.equal(info.options.validationAction, 'error');
    assert.equal(info.options.validationLevel, 'strict');
  });

  test('transaction: both writes commit, or neither does', async () => {
    const a = await coll('tx_a');
    const b = await coll('tx_b');
    await runInTransaction(ctx.client, async (s) => {
      await a.insertOne({ _id: 'ok' }, { session: s });
      await b.insertOne({ _id: 'ok' }, { session: s });
    });
    assert.equal(await a.countDocuments({ _id: 'ok' }), 1);
    assert.equal(await b.countDocuments({ _id: 'ok' }), 1);
    await assert.rejects(
      runInTransaction(ctx.client, async (s) => {
        await a.insertOne({ _id: 'bad' }, { session: s });
        await b.insertOne({ _id: 'bad' }, { session: s });
        throw new Error('stop');
      }),
      /stop/,
    );
    assert.equal(await a.countDocuments({ _id: 'bad' }), 0);
    assert.equal(await b.countDocuments({ _id: 'bad' }), 0);
  });

  test('stock race: 10 concurrent buyers, 3 units: exactly 3 succeed, never negative, one movement each', async () => {
    const stock = await coll('stock');
    const moves = await coll('movements');
    await moves.createIndex({ orderId: 1 }, { unique: true });
    await stock.insertOne({ _id: 'sku1', onHand: 3 });
    const attempts = Array.from({ length: 10 }, (_, i) =>
      runInTransaction(ctx.client, async (s) => {
        const r = await stock.updateOne({ _id: 'sku1', onHand: { $gte: 1 } }, { $inc: { onHand: -1 } }, { session: s });
        if (r.modifiedCount !== 1) throw new Error('OUT_OF_STOCK');
        await moves.insertOne({ orderId: `o${i}`, qty: 1 }, { session: s });
      }),
    );
    const results = await Promise.allSettled(attempts);
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 3);
    for (const r of results.filter((r) => r.status === 'rejected')) assert.match(String(r.reason?.message), /OUT_OF_STOCK/);
    assert.equal((await stock.findOne({ _id: 'sku1' })).onHand, 0);
    assert.equal(await moves.countDocuments({}), 3);
  });

  describe('idempotency', () => {
    let orders;
    let idem;
    const run = (scope, key, hash, work, opts) => executeIdempotent(ctx, { scope, key, requestHash: hash }, work, opts);
    const newKey = () => crypto.randomUUID();
    before(async () => {
      orders = await coll('idem_orders');
      idem = ctx.db.collection(IDEMPOTENCY_COLLECTION);
    });

    test('runs once, then replays the stored response', async () => {
      const k = newKey();
      const h = requestHash({ op: 'createOrder', body: { a: 1 } });
      let runs = 0;
      const work = async (s) => {
        runs++;
        await orders.insertOne({ k }, { session: s });
        return { status: 201, body: { id: 'o1' } };
      };
      const r1 = await run('u1:createOrder', k, h, work);
      const r2 = await run('u1:createOrder', k, h, work);
      assert.deepEqual(r1, { replayed: false, status: 201, body: { id: 'o1' } });
      assert.deepEqual(r2, { replayed: true, status: 201, body: { id: 'o1' } });
      assert.equal(runs, 1);
      assert.equal(await orders.countDocuments({ k }), 1);
    });

    test('same key with a different request is refused with 422', async () => {
      const k = newKey();
      await run('u1:createOrder', k, requestHash({ a: 1 }), async () => ({ status: 200, body: null }));
      await assert.rejects(
        run('u1:createOrder', k, requestHash({ a: 2 }), async () => ({ status: 200, body: null })),
        (e) => e instanceof ApiError && e.status === 422 && e.code === 'IDEMPOTENCY_KEY_REUSED',
      );
    });

    test('another principal using the same key never sees the first principal response', async () => {
      const k = newKey();
      const h = requestHash({ a: 1 });
      let runs = 0;
      const work = async () => (runs++, { status: 200, body: { runs } });
      const a = await run('userA:createOrder', k, h, work);
      const b = await run('userB:createOrder', k, h, work);
      assert.equal(a.replayed, false);
      assert.equal(b.replayed, false);
      assert.equal(runs, 2);
    });

    test('5 concurrent identical requests: the work runs once, the rest get 409 or a replay', async () => {
      const k = newKey();
      const h = requestHash({ a: 1 });
      let runs = 0;
      const slow = async (s) => {
        runs++;
        await sleep(200);
        await orders.insertOne({ k }, { session: s });
        return { status: 201, body: { ok: true } };
      };
      const res = await Promise.allSettled(Array.from({ length: 5 }, () => run('u1:createOrder', k, h, slow)));
      assert.equal(runs, 1);
      assert.equal(res.filter((r) => r.status === 'fulfilled' && !r.value.replayed).length, 1);
      for (const r of res.filter((r) => r.status === 'rejected')) {
        assert.ok(r.reason instanceof ApiError && r.reason.code === 'IDEMPOTENCY_REQUEST_IN_PROGRESS', String(r.reason));
      }
      assert.equal(await orders.countDocuments({ k }), 1);
      assert.equal((await run('u1:createOrder', k, h, slow)).replayed, true);
    });

    test('a failed attempt rolls back, releases the key, and a retry runs again', async () => {
      const k = newKey();
      const h = requestHash({ a: 1 });
      await assert.rejects(
        run('u1:createOrder', k, h, async (s) => {
          await orders.insertOne({ k }, { session: s });
          throw new ApiError(409, 'STOCK_CONFLICT', 'Stock conflict');
        }),
        (e) => e.code === 'STOCK_CONFLICT',
      );
      assert.equal(await orders.countDocuments({ k }), 0, 'business write rolled back');
      assert.equal(await idem.countDocuments({ scope: 'u1:createOrder', keyHash: sha256Hex(k) }), 0, 'claim released');
      const again = await run('u1:createOrder', k, h, async (s) => {
        await orders.insertOne({ k }, { session: s });
        return { status: 201, body: null };
      });
      assert.equal(again.replayed, false);
      assert.equal(await orders.countDocuments({ k }), 1);
    });

    test('a crashed attempt is taken over after the timeout, and a fresh one is not', async () => {
      const h = requestHash({ a: 1 });
      const stale = newKey();
      const claim = (k, startedAt, attemptId) =>
        idem.insertOne({
          scope: 'u1:stale',
          keyHash: sha256Hex(k),
          requestHash: h,
          state: 'IN_PROGRESS',
          attemptId,
          startedAt,
          completedAt: null,
          response: null,
          expiresAt: new Date(Date.now() + 3600_000),
        });
      await claim(stale, new Date(Date.now() - 10 * 60_000), 'dead-attempt');
      const r = await run('u1:stale', stale, h, async () => ({ status: 200, body: { took: 'over' } }));
      assert.equal(r.replayed, false);
      const rec = await idem.findOne({ scope: 'u1:stale', keyHash: sha256Hex(stale) });
      assert.equal(rec.state, 'COMPLETED');
      assert.notEqual(rec.attemptId, 'dead-attempt');
      const fresh = newKey();
      await claim(fresh, new Date(), 'live-attempt');
      await assert.rejects(
        run('u1:stale', fresh, h, async () => ({ status: 200, body: null })),
        (e) => e.code === 'IDEMPOTENCY_REQUEST_IN_PROGRESS',
      );
    });

    test('a superseded attempt cannot commit its business change', async () => {
      const k = newKey();
      const h = requestHash({ a: 1 });
      const begun = await beginIdempotent(ctx.db, { scope: 'u1:superseded', key: k, requestHash: h });
      assert.equal(begun.kind, 'EXECUTE');
      await assert.rejects(
        runInTransaction(ctx.client, async (s) => {
          await orders.insertOne({ k }, { session: s });
          await completeIdempotent(ctx.db, { ...begun.handle, attemptId: 'someone-else' }, { status: 200, body: null }, { session: s });
        }),
        (e) => e.code === 'IDEMPOTENCY_ATTEMPT_SUPERSEDED',
      );
      assert.equal(await orders.countDocuments({ k }), 0);
      await releaseIdempotent(ctx.db, begun.handle);
    });
  });

  test('audit: insert works, the validator rejects junk, duplicates are refused, and it rolls back with the change', async () => {
    const audit = ctx.db.collection('auditEvents');
    const input = {
      actorUserId: 'u1',
      actorRole: 'SUPER_ADMIN',
      action: 'PRICE_PUBLISH',
      module: 'pricing',
      targetType: 'priceRule',
      targetId: 'r1',
      requestId: 'req_audit',
      before: { price: 100 },
      after: { price: 120 },
    };
    const id = await appendAuditEvent(ctx.db, input);
    const doc = await audit.findOne({ eventId: id });
    assert.equal(doc.action, 'PRICE_PUBLISH');
    assert.ok(doc.createdAt instanceof Date);
    assert.deepEqual(doc.after, { price: 120 });
    await assert.rejects(audit.insertOne({ foo: 1 }), (e) => e.code === 121, 'schema validation rejects a malformed event');
    const copy = { ...doc };
    delete copy._id;
    await assert.rejects(audit.insertOne(copy), (e) => e.code === 11000, 'eventId is unique');
    const items = await coll('audit_items');
    await assert.rejects(
      runInTransaction(ctx.client, async (s) => {
        await items.insertOne({ _id: 'x' }, { session: s });
        await appendAuditEvent(ctx.db, { ...input, requestId: 'req_rollback' }, { session: s });
        throw new Error('rollback');
      }),
      /rollback/,
    );
    assert.equal(await items.countDocuments({}), 0);
    assert.equal(await audit.countDocuments({ requestId: 'req_rollback' }), 0, 'audit event rolled back with the change');
  });

  test('versioned update: success, 412 when stale, 404 when missing, and one winner among 5 racers', async () => {
    const items = await coll('items');
    await items.insertOne({ _id: 'i1', ...newVersioned({ name: 'a' }) });
    const u = await updateVersioned(items, { _id: 'i1' }, 1, { $set: { name: 'b' } });
    assert.equal(u.version, 2);
    assert.equal(u.name, 'b');
    await assert.rejects(
      updateVersioned(items, { _id: 'i1' }, 1, { $set: { name: 'c' } }),
      (e) => e.status === 412 && e.code === 'VERSION_MISMATCH',
    );
    await assert.rejects(updateVersioned(items, { _id: 'nope' }, 1, { $set: { name: 'c' } }), (e) => e.status === 404);
    const racers = await Promise.allSettled(
      Array.from({ length: 5 }, (_, i) => updateVersioned(items, { _id: 'i1' }, 2, { $set: { name: `r${i}` } })),
    );
    assert.equal(racers.filter((r) => r.status === 'fulfilled').length, 1);
    for (const r of racers.filter((r) => r.status === 'rejected')) assert.equal(r.reason.status, 412);
    assert.equal((await items.findOne({ _id: 'i1' })).version, 3);
  });
});
