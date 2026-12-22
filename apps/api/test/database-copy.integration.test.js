// Backup and restore (PRD 24.3; D-0279) against a real replica set: what comes back is exactly what was copied, and a restore never
// writes over data. Locally this SKIPS when MONGODB_URI is unset; CI (KPF_REQUIRE_DB=1) fails instead.
import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BSON, ObjectId, Long, Double } from 'mongodb';
import { connect } from '../src/db/client.js';
import { ensureCollections } from '../src/db/indexes.js';
import { backupDatabase, checkCopy, restoreDatabase } from '../src/ops/database-copy.js';

const URI = process.env.MONGODB_URI;
if (process.env.KPF_REQUIRE_DB === '1' && !URI) {
  test('MongoDB integration tests must not be skipped in CI', () => assert.fail('KPF_REQUIRE_DB=1 but MONGODB_URI is not set'));
}

describe('database copy and restore', { skip: URI ? false : 'MONGODB_URI not set' }, () => {
  const names = ['from', 'to', 'busy'].map((n) => `kpf_test_${n}_${crypto.randomBytes(5).toString('hex')}`);
  const open = {};
  let dir;

  before(async () => {
    for (const [i, key] of ['from', 'to', 'busy'].entries()) open[key] = await connect({ uri: URI, dbName: names[i] });
    dir = await mkdtemp(join(tmpdir(), 'kpf-copy-'));
  });
  after(async () => {
    for (const { db, close } of Object.values(open)) {
      await db.dropDatabase();
      await close();
    }
    await rm(dir, { recursive: true, force: true });
  });

  test('every row comes back with its types, then the rules and indexes are in place; a used database is refused', async () => {
    const { db, client } = open.from;
    await ensureCollections(db);
    const at = new Date('2026-12-22T10:00:00.000Z');
    const row = {
      _id: new ObjectId(),
      key: 'SAMPLE',
      value: { whole: 3, price: new Double(5), big: Long.fromString('9007199254740993'), note: 'अंडा\nline', at },
      version: 1,
      createdAt: at,
      updatedAt: at,
    };
    await db.collection('settings').insertOne(row);
    const folder = join(dir, 'one');
    const manifest = await backupDatabase({ client, db, dir: folder, clock: () => at });
    assert.equal(manifest.takenAt, at.toISOString());
    assert.equal(manifest.collections.find((c) => c.name === 'settings').count, 1);
    assert.equal((await stat(join(folder, 'settings.ndjson'))).mode & 0o077, 0, 'the copy is private to its owner');

    await restoreDatabase({ db: open.to.db, dir: folder });
    const read = (source) => source.collection('settings').findOne({}, { promoteValues: false });
    const stringify = (doc) => BSON.EJSON.stringify(doc, { relaxed: false });
    assert.equal(stringify(await read(open.to.db)), stringify(await read(db)));
    const indexes = async (source) => (await source.collection('users').indexes()).map((i) => i.name).sort();
    assert.deepEqual(await indexes(open.to.db), await indexes(db));
    await assert.rejects(open.to.db.collection('settings').insertOne({ key: 'BAD' }), /Document failed validation/);

    await assert.rejects(restoreDatabase({ db: open.to.db, dir: folder }), { code: 'TARGET_NOT_EMPTY' });
  });

  test('a changed or unfinished copy is refused before anything is written', async () => {
    const { db, client } = open.from;
    const folder = join(dir, 'two');
    await backupDatabase({ client, db, dir: folder });
    await assert.rejects(backupDatabase({ client, db, dir: folder }), /EEXIST/);
    const path = join(folder, 'settings.ndjson');
    await writeFile(path, (await readFile(path, 'utf8')).replace('SAMPLE', 'EDITED'));
    await assert.rejects(restoreDatabase({ db: open.busy.db, dir: folder }), { code: 'COPY_DAMAGED' });
    assert.deepEqual(await open.busy.db.listCollections().toArray(), []);
    await assert.rejects(checkCopy(join(dir, 'nothing')), { code: 'NOT_A_COPY' });
  });
});
