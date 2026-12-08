// Private file storage on a local directory (D-0102). Nothing in this directory is ever served by the web server: a file leaves
// only through code that has checked who is asking. Two zones:
//   quarantine/  bytes exactly as received, not yet checked, never served;
//   assets/      checked files (pictures re-encoded), the only place a later download may read from.
// Keys are 32 random hex characters made here. A caller can never choose a path: the key is validated before it is joined to the
// directory, and the uploaded file name never reaches the file system. The directory layout is aa/<key> to keep folders small.
// This is the only module that touches the file system for uploads, so a later object-storage adapter (the host is not chosen,
// OPEN-19) replaces this one file and keeps the same four methods: receive, put, read, remove.
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const ZONES = Object.freeze(['quarantine', 'assets']);
const KEY = /^[a-f0-9]{32}$/;

export class StorageError extends Error {
  constructor(code) {
    super(code);
    this.name = 'StorageError';
    this.code = code; // TOO_LARGE | BAD_KEY | NOT_FOUND
  }
}

export function createFileStorage({ rootDir, newKey = () => crypto.randomBytes(16).toString('hex') }) {
  if (typeof rootDir !== 'string' || !path.isAbsolute(rootDir)) throw new Error('storage rootDir must be an absolute path');
  const root = path.resolve(rootDir);
  let ready = null;
  const dirOf = (zone) => path.join(root, zone);
  const tmpDir = path.join(root, 'tmp');

  function init() {
    ready ??= (async () => {
      for (const dir of [root, tmpDir, ...ZONES.map(dirOf)]) await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
    })().catch((err) => {
      ready = null;
      throw err;
    });
    return ready;
  }

  function locate(zone, key) {
    if (!ZONES.includes(zone)) throw new StorageError('BAD_KEY');
    if (typeof key !== 'string' || !KEY.test(key)) throw new StorageError('BAD_KEY');
    return path.join(dirOf(zone), key.slice(0, 2), key);
  }

  async function place(tmpPath, zone) {
    const key = newKey();
    const target = locate(zone, key);
    await fsp.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
    await fsp.link(tmpPath, target); // fails if the key exists: a file is never overwritten
    await fsp.unlink(tmpPath);
    return key;
  }

  return {
    // Streams a request body into quarantine. Counts the bytes as they arrive and stops at maxBytes: the whole body is never held
    // in memory and a client cannot send more than the cap by lying about Content-Length. Returns { key, bytes, sha256 }.
    async receive(stream, { maxBytes }) {
      await init();
      const tmpPath = path.join(tmpDir, `${newKey()}.part`);
      const hash = crypto.createHash('sha256');
      let bytes = 0;
      const counter = new Transform({
        transform(chunk, _enc, cb) {
          bytes += chunk.length;
          if (bytes > maxBytes) return cb(new StorageError('TOO_LARGE'));
          hash.update(chunk);
          cb(null, chunk);
        },
      });
      try {
        await pipeline(stream, counter, fs.createWriteStream(tmpPath, { flags: 'wx', mode: 0o600 }));
        const key = await place(tmpPath, 'quarantine');
        return { key, bytes, sha256: hash.digest('hex') };
      } catch (err) {
        await fsp.unlink(tmpPath).catch(() => {});
        throw err;
      }
    },

    // Stores bytes that the server itself produced (a re-encoded picture, or a checked file) in the assets zone.
    async put(buffer, zone = 'assets') {
      await init();
      const tmpPath = path.join(tmpDir, `${newKey()}.part`);
      try {
        await fsp.writeFile(tmpPath, buffer, { flag: 'wx', mode: 0o600 });
        return await place(tmpPath, zone);
      } catch (err) {
        await fsp.unlink(tmpPath).catch(() => {});
        throw err;
      }
    },

    // Reads a whole file, refusing one larger than maxBytes (the stored size can never be trusted blindly).
    async read(zone, key, { maxBytes }) {
      const file = locate(zone, key);
      let handle;
      try {
        handle = await fsp.open(file, 'r');
      } catch (err) {
        if (err.code === 'ENOENT') throw new StorageError('NOT_FOUND');
        throw err;
      }
      try {
        const { size } = await handle.stat();
        if (size > maxBytes) throw new StorageError('TOO_LARGE');
        return await handle.readFile();
      } finally {
        await handle.close();
      }
    },

    // Removing a file that is already gone is not an error: a retry after a crash must work.
    async remove(zone, key) {
      const file = locate(zone, key);
      await fsp.unlink(file).catch((err) => {
        if (err.code !== 'ENOENT') throw err;
      });
    },

    // Deletes partial files that a crash left behind in tmp/. Returns how many.
    async sweepTemp({ olderThanMs, now = Date.now() }) {
      await init();
      let n = 0;
      for (const name of await fsp.readdir(tmpDir)) {
        if (!name.endsWith('.part')) continue;
        const file = path.join(tmpDir, name);
        const st = await fsp.stat(file).catch(() => null);
        if (st && now - st.mtimeMs > olderThanMs) {
          await fsp.unlink(file).catch(() => {});
          n += 1;
        }
      }
      return n;
    },
    init,
    root,
  };
}
