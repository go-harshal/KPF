// An independent copy of the database, and the way back (PRD 24.3; D-0279). The managed database service's own backups stay the
// main protection; this is for a copy the farm holds itself and for moving to another server. One file per collection, one document
// per line in MongoDB's canonical Extended JSON, so dates, identifiers and whole numbers come back exactly as they were.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { BSON } from 'mongodb';
import { ensureCollections } from '../db/indexes.js';

const { EJSON } = BSON;

export class CopyError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'CopyError';
    this.code = code;
  }
}

const MANIFEST = 'manifest.json';
const fileOf = (name) => `${name}.ndjson`;
const SAFE_NAME = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

async function sha256(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

/** Copies every collection as it was at one moment (a snapshot session), into a new or empty folder. */
export async function backupDatabase({ client, db, dir, clock = () => new Date() }) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const names = (await db.listCollections({ type: 'collection' }, { nameOnly: true }).toArray())
    .map((c) => c.name)
    .filter((name) => !name.startsWith('system.'))
    .sort();
  const takenAt = clock();
  const collections = [];
  const session = client.startSession({ snapshot: true });
  try {
    for (const name of names) {
      if (!SAFE_NAME.test(name)) throw new CopyError('UNEXPECTED_COLLECTION', `will not copy a collection named ${name}`);
      const path = join(dir, fileOf(name));
      // opened before reading, so a file that is already there fails here and is left as it was
      const file = await open(path, 'wx', 0o600);
      let count = 0;
      try {
        // promoteValues off: a number stored as a double or a long stays one, instead of being guessed again on the way back
        for await (const doc of db.collection(name).find({}, { session, sort: { _id: 1 }, promoteValues: false })) {
          await file.appendFile(`${EJSON.stringify(doc, { relaxed: false })}\n`);
          count += 1;
        }
      } finally {
        await file.close();
      }
      collections.push({ name, count, sha256: await sha256(path) });
    }
  } finally {
    await session.endSession();
  }
  const manifest = { format: 1, takenAt: takenAt.toISOString(), database: db.databaseName, collections };
  // written last: a folder without it is an unfinished copy
  await writeFile(join(dir, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  return manifest;
}

async function readManifest(dir) {
  let manifest;
  try {
    manifest = JSON.parse(await readFile(join(dir, MANIFEST), 'utf8'));
  } catch {
    throw new CopyError('NOT_A_COPY', 'the folder has no readable manifest.json: it is not a finished copy');
  }
  if (manifest?.format !== 1 || !Array.isArray(manifest.collections) || !manifest.collections.every((c) => SAFE_NAME.test(c?.name ?? '')))
    throw new CopyError('NOT_A_COPY', 'manifest.json is not one this tool wrote');
  return manifest;
}

/** Checks every file against the manifest before anything is written. */
export async function checkCopy(dir) {
  const manifest = await readManifest(dir);
  for (const { name, sha256: expected } of manifest.collections) {
    const found = await sha256(join(dir, fileOf(name))).catch(() => null);
    if (found !== expected) throw new CopyError('COPY_DAMAGED', `${fileOf(name)} is missing or has been changed`);
  }
  return manifest;
}

/** Puts a copy into an EMPTY database, then adds the validators and indexes. It never overwrites or deletes anything. */
export async function restoreDatabase({ db, dir, batch = 500 }) {
  const manifest = await checkCopy(dir);
  const present = await db.listCollections({}, { nameOnly: true }).toArray();
  for (const { name } of present) {
    if (name.startsWith('system.')) continue;
    if (await db.collection(name).findOne({}, { projection: { _id: 1 } }))
      throw new CopyError('TARGET_NOT_EMPTY', `the database ${db.databaseName} already holds data; restore into a new one`);
  }
  for (const { name, count } of manifest.collections) {
    const lines = createInterface({ input: createReadStream(join(dir, fileOf(name))), crlfDelay: Infinity });
    let docs = [];
    let written = 0;
    const flush = async () => {
      if (!docs.length) return;
      // the rows were accepted when first written; an older row must not be refused by a newer rule
      await db.collection(name).insertMany(docs, { bypassDocumentValidation: true });
      written += docs.length;
      docs = [];
    };
    for await (const line of lines) {
      if (!line) continue;
      docs.push(EJSON.parse(line, { relaxed: false }));
      if (docs.length >= batch) await flush();
    }
    await flush();
    if (written !== count) throw new CopyError('COPY_DAMAGED', `${name}: ${written} rows read, ${count} expected`);
  }
  await ensureCollections(db);
  return manifest;
}
