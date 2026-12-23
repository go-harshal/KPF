// Background jobs. Each is safe to run twice, on any schedule, and from more than one worker at once.
import { deleteDraftRecords } from '../db/customers.js';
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

// Hard-deletes customer DRAFTS nobody finished: the account (which holds the mobile number and email address), its profile, address
// and hand-off record. Owner 2026-12-09 12:42 IST: 30 days for drafts as well, counted from the day the draft was made (D-0108).
// Never deletes a draft that has a link waiting or a session open, and never one that has been submitted: the account is deleted
// only while it is still DRAFT, in one atomic step. The profile is deleted LAST and drives the search, so a crash part-way leaves
// a profile that the next run finishes, never a customer without its account.
export async function purgeAbandonedDrafts({ db, days, clock = () => new Date(), batchSize = 200 }) {
  const users = db.collection('users');
  const profiles = db.collection('customerProfiles');
  const handoffs = db.collection('onboardingHandoffs');
  const now = clock();
  const cutoff = new Date(now.getTime() - days * DAY);
  let purged = 0;
  const skipped = new Set();
  for (;;) {
    const batch = await profiles
      .find(
        { 'approval.status': 'DRAFT', createdAt: { $lt: cutoff }, _id: { $nin: [...skipped] } },
        { projection: { _id: 1, userId: 1 }, limit: batchSize },
      )
      .toArray();
    if (batch.length === 0) break;
    let done = 0;
    for (const { _id, userId } of batch) {
      const live = await handoffs.countDocuments({
        draftUserId: userId,
        revokedAt: null,
        submittedAt: null,
        $or: [{ redeemedAt: null, expiresAt: { $gt: now } }, { sessionExpiresAt: { $gt: now } }],
      });
      if (live > 0) {
        skipped.add(_id);
        continue;
      }
      const gone = await users.deleteOne({ _id: userId, principalType: 'CUSTOMER', accountStatus: 'DRAFT' });
      if (gone.deletedCount === 0 && (await users.countDocuments({ _id: userId })) > 0) {
        skipped.add(_id); // the account is no longer a draft: leave everything alone
        continue;
      }
      const res = await deleteDraftRecords(db, userId);
      if (res.deletedCount === 1) done += 1;
    }
    purged += done;
    if (done === 0 && batch.every((b) => skipped.has(b._id))) break;
  }
  if (purged > 0)
    await appendAuditEvent(
      db,
      {
        actorUserId: null,
        actorRole: 'SYSTEM',
        action: 'ABANDONED_DRAFTS_PURGED',
        module: 'onboarding',
        targetType: 'customer',
        targetId: null,
        before: null,
        after: { count: purged, olderThanDays: days }, // counts only: the deleted people's details are kept nowhere
        requestId: `job-purge-drafts-${now.toISOString()}`,
      },
      { clock },
    );
  return { purged };
}

// A customer import file, and the rows read from it, hold personal details. One that was never posted is emptied after the same
// time as an unfinished draft (D-0108, D-0318). A posted one is emptied when it is posted.
export async function purgeUnpostedCustomerImports({ db, storage, days, clock = () => new Date(), batchSize = 50 }) {
  const jobs = db.collection('importJobs');
  const now = clock();
  const found = await jobs
    .find(
      {
        importType: 'CUSTOMERS',
        status: { $nin: ['COMMITTED', 'ROLLED_BACK'] },
        fileRemovedAt: null,
        createdAt: { $lt: new Date(now - days * DAY) },
      },
      { limit: batchSize },
    )
    .toArray();
  let purged = 0;
  for (const job of found) {
    // claimed first, so a file being checked or posted right now is left alone and nothing can post it afterwards
    const claimed = await jobs.updateOne(
      { _id: job._id, status: job.status, $or: [{ lockUntil: null }, { lockUntil: { $lte: now } }] },
      { $set: { status: 'FAILED', rows: [], tokenHash: null, lockUntil: null, updatedAt: now } },
    );
    if (claimed.matchedCount === 0) continue;
    const asset = await db.collection('fileAssets').findOne({ _id: job.fileAssetId });
    if (asset?.storageKey) await storage.remove('assets', asset.storageKey);
    await jobs.updateOne({ _id: job._id }, { $set: { fileRemovedAt: now } });
    purged += 1;
  }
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

// Clears out uploads that were never finished (D-0102). Safe to run twice and from several workers: each change is one conditional
// update, and the row is kept (status REJECTED, reason EXPIRED) so the history stays.
//   - an upload address that expired without bytes;
//   - bytes received but never completed for `hours` hours, or a check that died half way: the quarantined file is deleted;
//   - a quarantined original left behind after a file became AVAILABLE (the removal failed once);
//   - partial files that a crash left in the temporary folder.
export async function purgeAbandonedUploads({ db, storage, hours = 24, clock = () => new Date(), batchSize = 200 }) {
  const assets = db.collection('fileAssets');
  const now = clock();
  const cutoff = new Date(now.getTime() - hours * 3600 * 1000);
  let expired = 0;
  let abandoned = 0;
  let leftovers = 0;
  const expire = {
    $set: {
      status: 'REJECTED',
      rejectReason: 'EXPIRED',
      rejectedAt: now,
      updatedAt: now,
      uploadLockUntil: null,
      scanLockUntil: null,
      quarantineKey: null,
    },
  };
  const waiting = {
    status: 'PENDING_UPLOAD',
    expiresAt: { $lt: now },
    $or: [{ uploadLockUntil: null }, { uploadLockUntil: { $lte: now } }],
  };
  const stuck = { status: { $in: ['UPLOADED', 'SCANNING'] }, updatedAt: { $lt: cutoff } };
  for (const [filter, bump] of [
    [waiting, () => (expired += 1)],
    [stuck, () => (abandoned += 1)],
  ]) {
    for (;;) {
      const batch = await assets.find(filter, { projection: { _id: 1 }, limit: batchSize }).toArray();
      if (batch.length === 0) break;
      let changed = 0;
      for (const { _id } of batch) {
        const before = await assets.findOneAndUpdate({ _id, ...filter }, expire, { returnDocument: 'before' });
        if (!before) continue;
        changed += 1;
        bump();
        if (before.quarantineKey) await storage.remove('quarantine', before.quarantineKey);
      }
      if (changed === 0) break;
    }
  }
  const left = await assets
    .find({ status: 'AVAILABLE', quarantineKey: { $ne: null } }, { projection: { _id: 1, quarantineKey: 1 }, limit: batchSize })
    .toArray();
  for (const row of left) {
    await storage.remove('quarantine', row.quarantineKey);
    await assets.updateOne({ _id: row._id, quarantineKey: row.quarantineKey }, { $set: { quarantineKey: null } });
    leftovers += 1;
  }
  // Files of a deleted customer whose bytes could not be removed at the time (D-0266).
  const erased = await assets
    .find(
      { status: 'REJECTED', rejectReason: 'OWNER_DELETED', $or: [{ storageKey: { $ne: null } }, { quarantineKey: { $ne: null } }] },
      { projection: { _id: 1, storageKey: 1, quarantineKey: 1 }, limit: batchSize },
    )
    .toArray();
  for (const row of erased) {
    if (row.quarantineKey) await storage.remove('quarantine', row.quarantineKey);
    if (row.storageKey) await storage.remove('assets', row.storageKey);
    await assets.updateOne({ _id: row._id }, { $set: { storageKey: null, quarantineKey: null } });
    leftovers += 1;
  }
  const temporary = await storage.sweepTemp({ olderThanMs: 3600 * 1000, now: now.getTime() });
  if (expired + abandoned + leftovers + temporary > 0)
    await appendAuditEvent(
      db,
      {
        actorUserId: null,
        actorRole: 'SYSTEM',
        action: 'UPLOADS_PURGED',
        module: 'uploads',
        targetType: 'fileAssets',
        targetId: null,
        before: null,
        after: { expired, abandoned, leftovers, temporaryFiles: temporary }, // counts only
        requestId: `job-uploads-${now.toISOString()}`,
      },
      { clock },
    );
  return { expired, abandoned, leftovers, temporaryFiles: temporary };
}

// Tells Super Admin and General Manager once when a stock line falls to the low-stock threshold or below (D-0205, PRD 11.4). The
// alert is claimed on the stock line itself (lowStockAlertedAt) in one atomic step, so two workers cannot both send it; the flag is
// cleared when stock is back above the threshold, so the next fall alerts again. No threshold set means no alert. Whole units.
const unitsText = (micro) => {
  const m = BigInt(micro);
  const whole = m / 1_000_000n;
  const frac = (m % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : String(whole);
};
export async function sweepLowStock({ db, notifier, threshold, clock = () => new Date(), batchSize = 100 }) {
  if (!Number.isInteger(threshold) || threshold < 0) return { cleared: 0, alerted: 0 };
  const balances = db.collection('inventoryBalances');
  const limit = BigInt(threshold) * 1_000_000n;
  const cleared = await balances.updateMany(
    { lowStockAlertedAt: { $ne: null }, onHandMicro: { $gt: Number(limit) } },
    { $set: { lowStockAlertedAt: null } },
  );
  const low = await balances.find({ onHandMicro: { $lte: Number(limit) }, lowStockAlertedAt: null }, { limit: batchSize }).toArray();
  let alerted = 0;
  for (const b of low) {
    const at = clock();
    const claimed = await balances.findOneAndUpdate(
      { _id: b._id, lowStockAlertedAt: null, onHandMicro: { $lte: Number(limit) } },
      { $set: { lowStockAlertedAt: at } },
    );
    if (!claimed) continue;
    const product = await db.collection('products').findOne({ _id: b.productId }, { projection: { name: 1 } });
    const r = await notifier.lowStock({
      balanceId: b._id,
      productName: product?.name ?? { en: 'A product', hi: 'एक उत्पाद' },
      quantity: unitsText(b.onHandMicro),
      episode: at.getTime(),
    });
    if (r.written > 0) alerted += 1;
  }
  return { cleared: cleared.modifiedCount, alerted };
}

// Tells a customer once that a coupon assigned to them ends soon (COUPON_EXPIRING, PRD 17.5). The window is three days (D-0206). The
// notice's own repeat key (assignment and end time) stops a second notice; if the Super Admin extends the coupon, a new end time
// notifies again. Only published coupons that have not ended, and only assignments that are still active, are looked at.
export async function sweepCouponExpiry({ db, notifier, clock = () => new Date(), days = 3, batchSize = 200 }) {
  const now = clock();
  const until = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
  const coupons = await db
    .collection('coupons')
    .find({ status: 'PUBLISHED', validUntil: { $gt: now, $lte: until } }, { limit: batchSize })
    .toArray();
  let notified = 0;
  for (const coupon of coupons) {
    const rows = await db.collection('couponAssignments').find({ couponId: coupon._id, status: 'ACTIVE' }).toArray();
    for (const assignment of rows) {
      const r = await notifier.couponExpiring({ assignment, coupon });
      if (r.written) notified += 1;
    }
  }
  return { notified };
}

// Moves up one level the open tickets whose time at their level has run out, as the published support policy says (PRD 18.3;
// D-0278), and tells the staff. A notice that fails does not undo the move.
export async function escalateTickets({ tickets, notifier, onError = () => {} }) {
  const moved = await tickets.escalateDue();
  for (const { id, version } of moved) {
    try {
      await notifier.ticketEscalated(id, { version });
    } catch (err) {
      onError(err);
    }
  }
  return { escalated: moved.length };
}

// Publishes the products and categories whose set time has come (PRD 9.4; D-0275). Each is its own transaction, taken on the
// authority of the person who set the time; one that cannot go live keeps the reasons and loses its time, so it is not retried.
export async function publishScheduled({ db, masters, products, clock = () => new Date(), batchSize = 50, onError = () => {} }) {
  const due = (collection) =>
    db
      .collection(collection)
      .find({ 'schedule.at': { $lte: clock() } }, { projection: { _id: 1 } })
      .sort({ 'schedule.at': 1 })
      .limit(batchSize)
      .toArray();
  const result = { published: 0, failed: 0, errors: 0 };
  const run = async (work) => {
    try {
      const outcome = await work();
      if (outcome === 'published') result.published += 1;
      if (outcome === 'failed') result.failed += 1;
    } catch (err) {
      result.errors += 1; // left as it is, and tried again at the next run
      onError(err);
    }
  };
  for (const c of await due('categories')) await run(() => masters.publishCategoryDue({ id: c._id }));
  for (const p of await due('products')) await run(() => products.publishDue({ id: p._id }));
  return result;
}

// Sends queued push messages (D-0341), one notice at a time, to every phone of the customer whose sign-in is still alive. A token the
// provider no longer knows is removed. A notice that keeps failing is parked as FAILED. Nothing about the message or token is logged.
export async function sendQueuedPushes({ db, sender, clock = () => new Date(), limit = 50 }) {
  if (!sender) return { sent: 0, failed: 0 };
  const outbox = db.collection('pushOutbox');
  const devices = db.collection('devices');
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
    const owned = await devices.find({ customerUserId: row.userId }).toArray();
    const alive = await db
      .collection('authSessions')
      .find(
        { _id: { $in: owned.map((d) => d.sessionId) }, revokedAt: null, idleExpiresAt: { $gt: t }, absoluteExpiresAt: { $gt: t } },
        { projection: { _id: 1 } },
      )
      .toArray();
    const live = new Set(alive.map((s) => String(s._id)));
    let error = null;
    for (const device of owned.filter((d) => live.has(String(d.sessionId)))) {
      try {
        const answer = await sender.send({ token: device.pushToken, title: row.title, body: row.body, link: row.link });
        if (answer === 'GONE') await devices.deleteOne({ _id: device._id, pushToken: device.pushToken });
        else sent += 1;
      } catch (err) {
        error = String(err?.code ?? err?.name ?? 'SEND_FAILED').slice(0, 100);
      }
    }
    // a retry may repeat the message on a phone that already had it; that is preferred to losing it
    const dead = error && row.attempts >= MAX_EMAIL_ATTEMPTS;
    if (error) failed += 1;
    await outbox.updateOne(
      { _id: row._id },
      {
        $set: {
          status: error ? (dead ? 'FAILED' : 'PENDING') : 'SENT',
          nextAttemptAt: new Date(clock().getTime() + Math.min(2 ** row.attempts * 60 * 1000, 60 * 60 * 1000)),
          lockedUntil: null,
          lastError: error,
        },
      },
    );
  }
  return { sent, failed };
}
