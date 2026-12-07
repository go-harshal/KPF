import crypto from 'node:crypto';
import { ApiError } from '@kpf/shared';
import { runInTransaction } from './transaction.js';

// Server-side idempotency for retryable writes (contract: Idempotency-Key is 16 to 128 characters,
// "stored server-side with request hash and result").
//
// Flow, chosen because ANY error inside a MongoDB transaction aborts it, so a duplicate-key insert cannot live inside one:
//   1. begin(): claim the key with a plain insert, outside the business transaction.
//   2. the business transaction does its work AND marks the claim COMPLETED with the response, in the same transaction,
//      so the business change and the stored result commit together or not at all.
//   3. on failure the claim is released so the client can retry.
// A claim left IN_PROGRESS by a crashed process can be taken over after a timeout. The takeover rotates attemptId,
// and complete() only succeeds for the current attemptId, so the superseded attempt aborts instead of double-committing.

export const IDEMPOTENCY_COLLECTION = 'idempotencyRecords';
export const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_IN_PROGRESS_TIMEOUT_MS = 60 * 1000;
const MAX_RESPONSE_BYTES = 512 * 1024;
const KEY_PATTERN = /^[\x21-\x7E]{16,128}$/;

export const sha256Hex = (text) => crypto.createHash('sha256').update(text).digest('hex');

export function parseIdempotencyKey(value) {
  if (value === undefined || value === null || value === '') {
    throw new ApiError(
      400,
      'IDEMPOTENCY_KEY_REQUIRED',
      'Idempotency key required',
      'The Idempotency-Key header is required for this request.',
    );
  }
  if (typeof value !== 'string' || !KEY_PATTERN.test(value)) {
    throw new ApiError(
      400,
      'IDEMPOTENCY_KEY_INVALID',
      'Invalid idempotency key',
      'Idempotency-Key must be 16 to 128 printable characters without spaces.',
    );
  }
  return value;
}

// Deterministic JSON: object keys sorted, undefined dropped like JSON.stringify, array order preserved.
function canon(v) {
  if (v === undefined) return undefined;
  if (v === null) return 'null';
  switch (typeof v) {
    case 'string':
    case 'boolean':
      return JSON.stringify(v);
    case 'number':
      if (!Number.isFinite(v)) throw new TypeError('cannot hash a non-finite number');
      return JSON.stringify(v);
    case 'object': {
      if (v instanceof Date) return JSON.stringify(v.toISOString());
      if (Array.isArray(v)) return '[' + v.map((x) => canon(x) ?? 'null').join(',') + ']';
      const parts = [];
      for (const k of Object.keys(v).sort()) {
        const c = canon(v[k]);
        if (c !== undefined) parts.push(JSON.stringify(k) + ':' + c);
      }
      return '{' + parts.join(',') + '}';
    }
    default:
      throw new TypeError(`cannot hash a value of type ${typeof v}`);
  }
}

/** Hash of what the client asked for, e.g. { operationId, params, query, body }. Same request, same hash. */
export const requestHash = (fingerprint) => sha256Hex(canon(fingerprint));

/** Pure decision for an existing record: MISMATCH | REPLAY | IN_PROGRESS | STALE. */
export function classifyExisting(record, hash, { now, inProgressTimeoutMs = DEFAULT_IN_PROGRESS_TIMEOUT_MS }) {
  if (record.requestHash !== hash) return 'MISMATCH';
  if (record.state === 'COMPLETED') return 'REPLAY';
  return now.getTime() - record.startedAt.getTime() >= inProgressTimeoutMs ? 'STALE' : 'IN_PROGRESS';
}

const inProgress = () =>
  new ApiError(
    409,
    'IDEMPOTENCY_REQUEST_IN_PROGRESS',
    'Request in progress',
    'A request with this Idempotency-Key is still being processed. Retry shortly.',
  );

/** Claim the key. Returns { kind: 'EXECUTE', handle } or { kind: 'REPLAY', response }. Throws 409 or 422 otherwise. */
export async function beginIdempotent(
  db,
  { scope, key, requestHash: hash },
  { clock = () => new Date(), ttlMs = DEFAULT_TTL_MS, inProgressTimeoutMs = DEFAULT_IN_PROGRESS_TIMEOUT_MS } = {},
) {
  if (!scope || typeof scope !== 'string') throw new TypeError('scope is required');
  const col = db.collection(IDEMPOTENCY_COLLECTION);
  const keyHash = sha256Hex(key);
  for (let round = 0; round < 3; round++) {
    const now = clock();
    const attemptId = crypto.randomUUID();
    const expiresAt = new Date(now.getTime() + ttlMs);
    try {
      await col.insertOne({
        scope,
        keyHash,
        requestHash: hash,
        state: 'IN_PROGRESS',
        attemptId,
        startedAt: now,
        completedAt: null,
        response: null,
        expiresAt,
      });
      return { kind: 'EXECUTE', handle: { scope, keyHash, attemptId } };
    } catch (err) {
      if (err?.code !== 11000) throw err;
    }
    const existing = await col.findOne({ scope, keyHash });
    if (!existing) continue; // removed between our insert and our read; claim again
    const verdict = classifyExisting(existing, hash, { now: clock(), inProgressTimeoutMs });
    if (verdict === 'MISMATCH') {
      throw new ApiError(
        422,
        'IDEMPOTENCY_KEY_REUSED',
        'Idempotency key reused',
        'This Idempotency-Key was already used with a different request.',
      );
    }
    if (verdict === 'REPLAY') return { kind: 'REPLAY', response: existing.response };
    if (verdict === 'IN_PROGRESS') throw inProgress();
    const taken = await col.findOneAndUpdate(
      { _id: existing._id, state: 'IN_PROGRESS', attemptId: existing.attemptId },
      { $set: { attemptId, startedAt: now, expiresAt } },
      { returnDocument: 'after' },
    );
    if (taken) return { kind: 'EXECUTE', handle: { scope, keyHash, attemptId } };
    throw inProgress();
  }
  throw inProgress();
}

/** Mark the claim COMPLETED with the response. Call this INSIDE the business transaction, passing its session. */
export async function completeIdempotent(db, handle, response, { session, clock = () => new Date() } = {}) {
  if (!Number.isInteger(response?.status) || response.status < 100 || response.status > 599)
    throw new TypeError('response.status must be an HTTP status');
  if (Buffer.byteLength(JSON.stringify(response.body ?? null)) > MAX_RESPONSE_BYTES)
    throw new TypeError('response body too large to store');
  const res = await db
    .collection(IDEMPOTENCY_COLLECTION)
    .updateOne(
      { scope: handle.scope, keyHash: handle.keyHash, state: 'IN_PROGRESS', attemptId: handle.attemptId },
      { $set: { state: 'COMPLETED', response: { status: response.status, body: response.body ?? null }, completedAt: clock() } },
      { session },
    );
  if (res.matchedCount !== 1) {
    throw new ApiError(
      409,
      'IDEMPOTENCY_ATTEMPT_SUPERSEDED',
      'Request superseded',
      'Another attempt took over this Idempotency-Key. Retry.',
    );
  }
}

/** Drop an unfinished claim so the client can retry. Never touches a COMPLETED record or another attempt's claim. */
export async function releaseIdempotent(db, handle) {
  await db
    .collection(IDEMPOTENCY_COLLECTION)
    .deleteOne({ scope: handle.scope, keyHash: handle.keyHash, state: 'IN_PROGRESS', attemptId: handle.attemptId });
}

/**
 * Run `work(session)` at most once per (scope, key). `work` returns { status, body } and must follow the rules in
 * runInTransaction. Returns { replayed, status, body }.
 */
export async function executeIdempotent({ client, db }, input, work, options = {}) {
  const begun = await beginIdempotent(db, input, options);
  if (begun.kind === 'REPLAY') return { replayed: true, ...begun.response };
  try {
    const response = await runInTransaction(client, async (session) => {
      const result = await work(session);
      await completeIdempotent(db, begun.handle, result, { session, clock: options.clock });
      return result;
    });
    return { replayed: false, status: response.status, body: response.body ?? null };
  } catch (err) {
    await releaseIdempotent(db, begun.handle).catch(() => {});
    throw err;
  }
}

const bson = (type, extra = {}) => ({ bsonType: type, ...extra });
export const idempotencySpec = Object.freeze({
  name: IDEMPOTENCY_COLLECTION,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['scope', 'keyHash', 'requestHash', 'state', 'attemptId', 'startedAt', 'expiresAt'],
      properties: {
        scope: bson('string', { minLength: 1, maxLength: 300 }),
        keyHash: bson('string', { minLength: 64, maxLength: 64 }),
        requestHash: bson('string', { minLength: 64, maxLength: 64 }),
        state: { enum: ['IN_PROGRESS', 'COMPLETED'] },
        attemptId: bson('string'),
        startedAt: bson('date'),
        completedAt: { bsonType: ['date', 'null'] },
        response: { bsonType: ['object', 'null'] },
        expiresAt: bson('date'),
      },
    },
  },
  indexes: [
    { key: { scope: 1, keyHash: 1 }, options: { name: 'uniq_scope_keyHash', unique: true } },
    // Idempotency records are not statutory evidence, so expiry is allowed here (Blueprint 5.4 forbids TTL only on financial, audit and consent records).
    { key: { expiresAt: 1 }, options: { name: 'ttl_expiresAt', expireAfterSeconds: 0 } },
  ],
});
