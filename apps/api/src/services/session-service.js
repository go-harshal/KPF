// "My sessions": a person lists the devices signed in to their own account and ends any of them (PRD 7.2, contract operations
// get_me_sessions and delete_me_sessions_sessionId). Only the person's own sessions are ever read or changed: the query always
// carries the caller's user id, and another person's session answers 404 exactly like one that does not exist.
// What is shown: id, when it started, when it stops working, the device name the app sent at sign-in, last use, and whether it is
// the session making this call. No token, hash or address is ever returned. Sign-in addresses are not stored, so the optional
// ipMasked and platform fields of the contract are not filled (nothing new is collected to fill them).
import { ObjectId } from 'mongodb';
import { ApiError } from '@kpf/shared';

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;
const HEX24 = /^[0-9a-f]{24}$/i;
// The authorisation engine refuses an empty owner id as "record not loaded" (403), so a missing record needs a real value that
// can never be a person's id (those are 24 hex characters).
export const NO_OWNER = '-';

const invalid = (field, message) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', {
    meta: { errors: [{ path: field, message }] },
  });

export function parseLimit(raw) {
  if (raw === undefined) return DEFAULT_LIMIT;
  if (typeof raw !== 'string' || !/^\d{1,4}$/.test(raw)) throw invalid('limit', 'must be an integer from 1 to 100');
  const n = Number(raw);
  if (n < 1 || n > MAX_LIMIT) throw invalid('limit', 'must be an integer from 1 to 100');
  return n;
}

export function encodeCursor(row) {
  return Buffer.from(JSON.stringify({ t: row.createdAt.getTime(), i: String(row._id) })).toString('base64url');
}

export function decodeCursor(raw) {
  try {
    if (typeof raw !== 'string' || raw.length === 0 || raw.length > 200) throw new Error('shape');
    const c = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (!Number.isSafeInteger(c?.t) || c.t < 0 || typeof c.i !== 'string' || !HEX24.test(c.i)) throw new Error('shape');
    return { t: new Date(c.t), i: new ObjectId(c.i) };
  } catch {
    throw new ApiError(400, 'INVALID_CURSOR', 'Invalid cursor', 'The cursor is not valid. Start again from the first page.');
  }
}

export function toSessionResource(row, currentId) {
  const out = {
    id: String(row._id),
    createdAt: row.createdAt.toISOString(),
    expiresAt: new Date(Math.min(row.idleExpiresAt.getTime(), row.absoluteExpiresAt.getTime())).toISOString(),
    current: String(row._id) === String(currentId),
  };
  if (row.deviceName) out.deviceName = row.deviceName;
  if (row.lastSeenAt instanceof Date) out.lastSeenAt = row.lastSeenAt.toISOString();
  return out;
}

export function createSessionService({ db, clock = () => new Date(), auditAuth }) {
  const sessions = db.collection('authSessions');

  return Object.freeze({
    // The owner of a session, for the authorisation step. An id that is not an id, or a session that does not exist, gives
    // NO_OWNER, which never equals a person, so the answer is the same 404 as for someone else's session.
    async ownerOf(sessionId) {
      if (typeof sessionId !== 'string' || !HEX24.test(sessionId)) return NO_OWNER;
      const row = await sessions.findOne({ _id: new ObjectId(sessionId) }, { projection: { userId: 1 } });
      return row ? String(row.userId) : NO_OWNER;
    },

    async list({ user, currentSessionId, query = {} }) {
      const limit = parseLimit(query.limit);
      const t = clock();
      const filter = { userId: user._id, revokedAt: null, idleExpiresAt: { $gt: t }, absoluteExpiresAt: { $gt: t } };
      if (query.cursor !== undefined) {
        const c = decodeCursor(query.cursor);
        filter.$or = [{ createdAt: { $lt: c.t } }, { createdAt: c.t, _id: { $lt: c.i } }];
      }
      const rows = await sessions
        .find(filter, { projection: { accessHash: 0, refreshHash: 0, previousRefreshHash: 0 } })
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit + 1)
        .toArray();
      const more = rows.length > limit;
      const page = more ? rows.slice(0, limit) : rows;
      return {
        items: page.map((r) => toSessionResource(r, currentSessionId)),
        nextCursor: more ? encodeCursor(page[page.length - 1]) : null,
      };
    },

    // Ends one of the caller's own sessions. Ending one that is already ended answers the same 204, so a retry is harmless.
    async revoke({ user, sessionId, requestId, ip }) {
      const res = await sessions.updateOne(
        { _id: new ObjectId(sessionId), userId: user._id, revokedAt: null },
        { $set: { revokedAt: clock(), revokedReason: 'USER_REVOKED' } },
      );
      if (res.modifiedCount === 1) await auditAuth?.(user, 'auth.session.revoked_by_owner', { requestId, ip, after: { sessionId } });
    },
  });
}
