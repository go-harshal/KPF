import { ApiError } from '@kpf/shared';

// Optimistic concurrency (Blueprint 6.1): `If-Match: "<version>"`. A stale version is 412, a missing header is 428.
export function etagFor(version) {
  return `"${version}"`;
}

export function parseIfMatch(header) {
  if (header === undefined || header === null || header === '') {
    throw new ApiError(428, 'PRECONDITION_REQUIRED', 'Precondition required', 'The If-Match header is required for this change.');
  }
  const m = /^(?:W\/)?"(\d{1,9})"$/.exec(String(header).trim());
  if (!m) throw new ApiError(400, 'IF_MATCH_INVALID', 'Invalid If-Match', 'If-Match must be a quoted version such as "3".');
  return Number(m[1]);
}

export function newVersioned(doc, now = new Date()) {
  return { ...doc, version: 1, createdAt: now, updatedAt: now };
}

function touchesVersion(update) {
  return ['$set', '$inc', '$unset', '$setOnInsert', '$min', '$max', '$mul', '$rename'].some((op) => {
    const body = update[op];
    return body && typeof body === 'object' && ('version' in body || 'updatedAt' in body);
  });
}

/**
 * Compare-and-set update. `filter` must not mention version; `update` must use update operators and must not touch
 * version or updatedAt. Returns the updated document, or throws 404 (no such record) or 412 (stale version).
 * Callers build `filter` and `update` from validated, typed values, never from raw request objects.
 */
export async function updateVersioned(collection, filter, expectedVersion, update, { session, now = () => new Date() } = {}) {
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1) throw new TypeError('expectedVersion must be a positive integer');
  if ('version' in filter) throw new TypeError('filter must not contain version');
  const ops = Object.keys(update);
  if (ops.length === 0 || ops.some((k) => !k.startsWith('$'))) throw new TypeError('update must use update operators');
  if (touchesVersion(update)) throw new TypeError('version and updatedAt are managed by updateVersioned');
  const merged = { ...update, $set: { ...update.$set, updatedAt: now() }, $inc: { ...update.$inc, version: 1 } };
  const updated = await collection.findOneAndUpdate({ ...filter, version: expectedVersion }, merged, { session, returnDocument: 'after' });
  if (updated) return updated;
  const exists = await collection.findOne(filter, { projection: { _id: 1 }, session });
  if (!exists) throw new ApiError(404, 'NOT_FOUND', 'Not found');
  throw new ApiError(412, 'VERSION_MISMATCH', 'Version mismatch', 'The record changed since you loaded it. Reload and try again.');
}
