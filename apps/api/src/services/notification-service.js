// The customer's notification inbox (D-0138). Own rows only. Newest first. Marking read is idempotent: reading twice keeps the first time.
import { ObjectId } from 'mongodb';
import { ApiError } from '@kpf/shared';
import { NOTIFICATIONS } from '../db/notifications.js';
import { decodeCursor, encodeCursor } from './onboarding-service.js';
import { parseLimit } from './session-service.js';

const oidOf = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);
const validation = (path, message) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', {
    meta: { errors: [{ path, message }] },
  });

export const toNotificationResource = (n) => ({
  id: String(n._id),
  title: n.title,
  ...(n.body ? { body: n.body } : {}),
  channel: n.channel,
  read: n.readAt !== null && n.readAt !== undefined,
  createdAt: new Date(n.createdAt).toISOString(),
  ...(n.actionUrl ? { actionUrl: n.actionUrl } : {}),
});

export function createNotificationService({ db, clock = () => new Date() }) {
  const col = db.collection(NOTIFICATIONS);
  return Object.freeze({
    async ownerOf(id) {
      const _id = oidOf(id);
      const row = _id ? await col.findOne({ _id }, { projection: { customerUserId: 1 } }) : null;
      return row ? { ownerId: String(row.customerUserId) } : null;
    },
    async list({ user, query, staff = false }) {
      const limit = parseLimit(query.limit);
      const filter = { [staff ? 'staffUserId' : 'customerUserId']: user._id };
      if (query.unreadOnly !== undefined) {
        if (!['true', 'false'].includes(query.unreadOnly)) throw validation('unreadOnly', 'MUST_BE_TRUE_OR_FALSE');
        if (query.unreadOnly === 'true') filter.readAt = null;
      }
      if (query.cursor !== undefined) {
        const c = decodeCursor(query.cursor);
        filter.$and = [{ $or: [{ createdAt: { $lt: c.t } }, { createdAt: c.t, _id: { $lt: c.i } }] }];
      }
      const rows = await col
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit + 1)
        .toArray();
      const page = rows.slice(0, limit);
      return { items: page.map(toNotificationResource), nextCursor: rows.length > limit ? encodeCursor(page[page.length - 1]) : null };
    },
    async markRead({ user, id, staff = false }) {
      const who = staff ? 'staffUserId' : 'customerUserId';
      const _id = oidOf(id);
      if (!_id) throw new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
      const done = await col.updateOne({ _id, [who]: user._id, readAt: null }, { $set: { readAt: clock() } });
      if (done.matchedCount === 0 && !(await col.findOne({ _id, [who]: user._id }, { projection: { _id: 1 } })))
        throw new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
      return { status: 204 };
    },
  });
}
