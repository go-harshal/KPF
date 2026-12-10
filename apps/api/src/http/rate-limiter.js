// Shared fixed-window limiter on MongoDB, so all API instances count together and a restart forgets nothing (D-0090).
// Same call as the in-memory limiter in packages/shared: check(operationId, subjects) -> { allowed, retryAfterSeconds }.
// Differences, on purpose: windows are aligned to the clock (a row per window), and every attempt is counted, including one
// refused by another rule, because a single atomic increment per rule is what keeps the count right with many instances.
// Subjects (IP address, email) are hashed with a server secret before they are stored.
import crypto from 'node:crypto';

export const RATE_LIMIT_COLLECTION = 'rateLimitCounters';

export function createMongoRateLimiter({ db, policy, secret, clock = () => Date.now() }) {
  const coll = db.collection(RATE_LIMIT_COLLECTION);
  const hash = (v) => crypto.createHmac('sha256', secret).update(String(v)).digest('base64url').slice(0, 32);

  async function check(operationId, subjects) {
    const r = policy[operationId];
    if (!r) throw new Error(`not a policed route: ${operationId}`);
    const nowMs = clock();
    const nowSec = Math.floor(nowMs / 1000);
    let retryAfter = 0;
    for (const l of r.limits) {
      const subject = subjects?.[l.key];
      if (typeof subject !== 'string' || subject === '') throw new Error(`missing ${l.key} subject for ${operationId}`);
      const index = Math.floor(nowSec / l.windowSeconds);
      const windowEnd = (index + 1) * l.windowSeconds;
      const row = await coll.findOneAndUpdate(
        { _id: `${operationId}|${l.key}|${hash(subject)}|${index}` },
        { $inc: { count: 1 }, $setOnInsert: { expireAt: new Date((windowEnd + 120) * 1000) } },
        { upsert: true, returnDocument: 'after' },
      );
      if (row.count > l.max) retryAfter = Math.max(retryAfter, windowEnd - nowSec);
    }
    if (r.cooldownSeconds) {
      const subject = subjects?.email;
      if (typeof subject !== 'string' || subject === '') throw new Error(`missing email subject for ${operationId}`);
      const id = `${operationId}|cooldown|${hash(subject)}`;
      // Matches only when no cooldown is running. If a live row exists the upsert collides on _id (E11000): cooldown active.
      try {
        await coll.updateOne(
          { _id: id, until: { $lte: new Date(nowMs) } },
          {
            $set: { until: new Date(nowMs + r.cooldownSeconds * 1000), expireAt: new Date(nowMs + (r.cooldownSeconds + 120) * 1000) },
            $setOnInsert: { count: 0 },
          },
          { upsert: true },
        );
      } catch (err) {
        if (err?.code !== 11000) throw err;
        const live = await coll.findOne({ _id: id });
        const left = live?.until ? Math.ceil((live.until.getTime() - nowMs) / 1000) : r.cooldownSeconds;
        retryAfter = Math.max(retryAfter, Math.max(left, 1));
      }
    }
    return retryAfter > 0 ? { allowed: false, retryAfterSeconds: retryAfter } : { allowed: true, retryAfterSeconds: 0 };
  }
  // True when the operation has a limiter policy. The router uses it at start-up so a handler that asks for a limit without one fails fast.
  const has = (operationId) => Object.hasOwn(policy, operationId);
  return { check, has };
}
