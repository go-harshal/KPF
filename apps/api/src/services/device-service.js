// Push devices of a customer (D-0126). Customer-owned: every query is keyed on the caller. The token is never returned or logged.
//  - register: a device is tied to the session that registered it; the same token sent again by the same customer updates that device
//    (idempotent; the contract's only success code for register is 201, so a repeat is 201 too); a token that another customer holds (the phone changed hands) is moved to the caller, because a token belongs to one
//    app install. At most 10 devices per customer (the oldest registration is dropped to make room).
//  - rotate: replaces the token of an owned device; a device that is not theirs is a 404.
//  - remove: idempotent (204 when absent or not theirs, so ownership cannot be probed).
//  - logout drops the devices of that session; logout-all drops all of the customer's devices (contract: "Revoked on logout").
import { ObjectId } from 'mongodb';
import { ApiError } from '@kpf/shared';
import { DEVICES } from '../db/devices.js';
import { sha256Hex } from '../security/tokens.js';

export const MAX_DEVICES = 10;
const oidOf = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);
const toResource = (d) => ({
  id: String(d._id),
  platform: d.platform,
  ...(d.appVersion ? { appVersion: d.appVersion } : {}),
  registeredAt: d.registeredAt.toISOString(),
  ...(d.lastRotatedAt ? { lastRotatedAt: d.lastRotatedAt.toISOString() } : {}),
});

export function createDeviceService({ db, clock = () => new Date() }) {
  const col = db.collection(DEVICES);

  async function claim(tokenHash, userId) {
    // the token may be held by someone else's row (device changed hands): that row goes
    await col.deleteMany({ tokenHash, customerUserId: { $ne: userId } });
  }

  return Object.freeze({
    async ownerOf(id) {
      const _id = oidOf(id);
      const row = _id ? await col.findOne({ _id }, { projection: { customerUserId: 1 } }) : null;
      return row ? { ownerId: String(row.customerUserId) } : null;
    },

    async register({ user, session, body }) {
      const tokenHash = sha256Hex(body.pushToken);
      const now = clock();
      await claim(tokenHash, user._id);
      const existing = await col.findOne({ tokenHash, customerUserId: user._id });
      if (existing) {
        await col.updateOne(
          { _id: existing._id },
          { $set: { sessionId: session._id, platform: body.platform, appVersion: body.appVersion ?? null, locale: body.locale ?? null } },
        );
        return { status: 201, data: toResource(await col.findOne({ _id: existing._id })) };
      }
      const mine = await col
        .find({ customerUserId: user._id }, { projection: { _id: 1 } })
        .sort({ registeredAt: 1, _id: 1 })
        .toArray();
      if (mine.length >= MAX_DEVICES)
        await col.deleteMany({ _id: { $in: mine.slice(0, mine.length - MAX_DEVICES + 1).map((d) => d._id) } });
      const doc = {
        customerUserId: user._id,
        sessionId: session._id,
        platform: body.platform,
        pushToken: body.pushToken,
        tokenHash,
        appVersion: body.appVersion ?? null,
        locale: body.locale ?? null,
        registeredAt: now,
        lastRotatedAt: null,
      };
      try {
        const { insertedId } = await col.insertOne(doc);
        return { status: 201, data: toResource({ ...doc, _id: insertedId }) };
      } catch (e) {
        if (e?.code !== 11000) throw e;
        // two registrations of the same token at once: the other won; report the stored one
        const row = await col.findOne({ tokenHash, customerUserId: user._id });
        if (!row) throw e;
        return { status: 201, data: toResource(row) };
      }
    },

    async rotate({ user, session, deviceId, body }) {
      const _id = oidOf(deviceId);
      const own = _id ? await col.findOne({ _id, customerUserId: user._id }, { projection: { _id: 1 } }) : null;
      if (!own) throw new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
      const tokenHash = sha256Hex(body.pushToken);
      await claim(tokenHash, user._id);
      // a second device of mine already using this token would break the unique key: it is the same install, so it goes
      await col.deleteMany({ tokenHash, customerUserId: user._id, _id: { $ne: _id } });
      await col.updateOne({ _id }, { $set: { pushToken: body.pushToken, tokenHash, sessionId: session._id, lastRotatedAt: clock() } });
      return { status: 200, data: toResource(await col.findOne({ _id })) };
    },

    async remove({ user, deviceId }) {
      const _id = oidOf(deviceId);
      if (_id) await col.deleteOne({ _id, customerUserId: user._id });
      return { status: 204 };
    },

    async dropForSession(sessionId) {
      await col.deleteMany({ sessionId });
    },
    async dropForCustomer(userId) {
      await col.deleteMany({ customerUserId: userId });
    },
  });
}
