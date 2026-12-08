// Background jobs. Each is safe to run twice, on any schedule, and from more than one worker at once.
import { appendAuditEvent } from '../db/audit.js';
import { humanDuration, render } from '../email/templates.js';

const DAY = 86400 * 1000;
const MAX_EMAIL_ATTEMPTS = 5;
const SENDING_LOCK_MS = 2 * 60 * 1000;

// Hard-deletes registrations whose email address was never verified, counted from the day the registration was made
// (owner 2026-12-08 17:08 IST: 30 days, no warning email, delete the data). A person who verifies at the same moment is
// never deleted: the delete re-checks the status in the same atomic step.
export async function purgeUnverifiedRegistrations({ db, days, clock = () => new Date(), batchSize = 200 }) {
  const users = db.collection('users');
  const cutoff = new Date(clock().getTime() - days * DAY);
  let purged = 0;
  for (;;) {
    const batch = await users
      .find(
        { principalType: 'CUSTOMER', accountStatus: 'PENDING_EMAIL_VERIFICATION', emailVerifiedAt: null, createdAt: { $lt: cutoff } },
        { projection: { _id: 1 }, limit: batchSize },
      )
      .toArray();
    if (batch.length === 0) break;
    let deletedInBatch = 0;
    for (const { _id } of batch) {
      const res = await users.deleteOne({
        _id,
        principalType: 'CUSTOMER',
        accountStatus: 'PENDING_EMAIL_VERIFICATION',
        emailVerifiedAt: null,
        createdAt: { $lt: cutoff },
      });
      if (res.deletedCount === 1) {
        deletedInBatch += 1;
        await db.collection('emailVerificationTokens').deleteMany({ userId: _id });
        await db.collection('passwordResetTokens').deleteMany({ userId: _id });
        await db.collection('authSessions').deleteMany({ userId: _id });
      }
    }
    purged += deletedInBatch;
    if (deletedInBatch === 0) break; // every candidate changed under us; do not loop forever
  }
  if (purged > 0)
    await appendAuditEvent(
      db,
      {
        actorUserId: null,
        actorRole: 'SYSTEM',
        action: 'UNVERIFIED_REGISTRATIONS_PURGED',
        module: 'accounts',
        targetType: 'users',
        targetId: null,
        before: null,
        after: { count: purged, olderThanDays: days }, // counts only: the deleted people's details are not kept anywhere
        requestId: `job-purge-${clock().toISOString()}`,
      },
      { clock },
    );
  return { purged };
}

// Sends queued email one message at a time. At-least-once: a crash after the provider accepted a message but before the row is
// marked SENT sends it again after the lock expires. A message that keeps failing is parked as FAILED (nothing is retried forever).
// Neither the address nor the text is ever logged.
export async function sendQueuedEmails({ db, transport, clock = () => new Date(), limit = 50 }) {
  const outbox = db.collection('emailOutbox');
  let sent = 0;
  let failed = 0;
  for (let i = 0; i < limit; i++) {
    const t = clock();
    const row = await outbox.findOneAndUpdate(
      {
        $or: [
          { status: 'PENDING', nextAttemptAt: { $lte: t } },
          { status: 'SENDING', lockedUntil: { $lte: t } },
        ],
      },
      { $set: { status: 'SENDING', lockedUntil: new Date(t.getTime() + SENDING_LOCK_MS) }, $inc: { attempts: 1 } },
      { sort: { nextAttemptAt: 1 }, returnDocument: 'after' },
    );
    if (!row) break;
    try {
      const payload = row.payload ?? {};
      const message = render(row.template, row.locale, {
        ...payload,
        expiresText: payload.expiresMinutes ? humanDuration(payload.expiresMinutes, row.locale) : '',
      });
      await transport.send({ to: row.to, subject: message.subject, text: message.text });
      await outbox.updateOne(
        { _id: row._id },
        { $set: { status: 'SENT', sentAt: clock(), payload: null, lockedUntil: null, lastError: null } },
      );
      sent += 1;
    } catch (err) {
      failed += 1;
      const dead = row.attempts >= MAX_EMAIL_ATTEMPTS;
      const backoffMs = Math.min(2 ** row.attempts * 60 * 1000, 60 * 60 * 1000);
      await outbox.updateOne(
        { _id: row._id },
        {
          $set: {
            status: dead ? 'FAILED' : 'PENDING',
            nextAttemptAt: new Date(clock().getTime() + backoffMs),
            lockedUntil: null,
            lastError: String(err?.code ?? err?.name ?? 'SEND_FAILED').slice(0, 100), // a code, never the message text or address
            ...(dead ? { payload: null } : {}),
          },
        },
      );
    }
  }
  return { sent, failed };
}
