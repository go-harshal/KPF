// Staff password recovery (D-0189): ask for a link, then choose a new password with it.
//   POST /auth/admin/password/forgot   public: the same answer whether or not an account uses the address
//   POST /auth/admin/password/reset    public: choose a new password with the e-mailed link
// Rules (PRD 7.2: "a single-use, expiring reset link to the verified email"; recovery needs security checks and audit records):
//  - only an ACTIVE management account that has a password is sent a link; a waiting, deactivated or customer account is sent nothing;
//  - the link goes ONLY to the registered address and holds a random token that is stored as a hash, shown to nobody and logged nowhere;
//    the token sits after the "#" so a browser never sends it to a server;
//  - a new link ends the older one; using the link is atomic and single use; a refused password does NOT use it up;
//  - resetting ends every session of the account, clears any sign-in lock, tells the person by e-mail and writes an audit event; NO session
//    is created, so Super Admin and General Manager still need their authenticator at the next sign-in;
//  - every unusable link answers the same 400, so the answer teaches nothing.
import { ApiError, passwordPolicy, uniquenessKeys } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { runInTransaction } from '../db/transaction.js';
import { hashPassword } from '../security/passwords.js';
import { randomToken, sha256Hex } from '../security/tokens.js';
import { STAFF_RESET } from './staff-activation.js';
import { createBreachCheck } from '../security/breach-check.js';

const MINUTE = 60 * 1000;

const linkInvalid = () =>
  new ApiError(
    400,
    'LINK_INVALID_OR_EXPIRED',
    'This link is not valid or has expired',
    'The link is not valid, has expired, or was already used. Ask for a new one.',
  );

export function createStaffRecoveryService({ breachCheck = createBreachCheck(), client, db, config, outbox, clock = () => new Date() }) {
  const users = db.collection('users');
  const claims = db.collection('activationClaims');
  const sessions = db.collection('authSessions');

  const audit = (action, user, after, { ip, requestId }, session) =>
    appendAuditEvent(
      db,
      {
        actorUserId: String(user._id),
        actorRole: user.managementRole,
        actorName: user.fullName ?? null,
        action,
        module: 'auth',
        targetType: 'user',
        targetId: String(user._id),
        before: null,
        after,
        ip: ip ?? null,
        requestId: requestId ?? 'n/a',
        reason: null,
      },
      { session, clock },
    );

  return Object.freeze({
    /** Sends a link when an ACTIVE staff account with a password uses the address; otherwise does nothing. Never says which. */
    async forgot({ email }, { ip, requestId } = {}) {
      const key = uniquenessKeys.emailKey(email);
      if (!key) return;
      const user = await users.findOne({
        emailKey: key,
        principalType: 'MANAGEMENT',
        accountStatus: 'ACTIVE',
        passwordHash: { $type: 'string' },
      });
      if (!user) return;
      const minutes = config.passwordResetTtlMinutes;
      await runInTransaction(client, async (session) => {
        const at = clock();
        const token = randomToken(32);
        const expiresAt = new Date(at.getTime() + minutes * MINUTE);
        await claims.updateMany(
          { userId: user._id, purpose: STAFF_RESET, usedAt: null },
          { $set: { usedAt: at, revokedReason: 'REPLACED' } },
          { session },
        );
        await claims.insertOne(
          {
            purpose: STAFF_RESET,
            userId: user._id,
            emailKey: user.emailKey,
            tokenHash: sha256Hex(token),
            expiresAt,
            usedAt: null,
            issuedBy: null,
            createdAt: at,
          },
          { session },
        );
        await outbox.enqueue({
          to: user.email,
          template: 'staff_password_reset',
          locale: 'en',
          payload: {
            link: `${config.publicWebBaseUrl}/reset-password#token=${encodeURIComponent(token)}`,
            expiresMinutes: minutes,
            fullName: user.fullName ?? '',
          },
          session,
        });
        await audit('auth.admin.password.reset.requested', user, { linkMinutes: minutes }, { ip, requestId }, session);
      });
    },

    /** Chooses a new password with the link. Answers { reset: true }; no session is made. */
    async reset({ resetToken, newPassword }, { ip, requestId } = {}) {
      const tokenHash = typeof resetToken === 'string' ? sha256Hex(resetToken) : null;
      const live = (t) => ({ tokenHash, purpose: STAFF_RESET, usedAt: null, expiresAt: { $gt: t } });
      // A cheap look first, so a made-up link costs one query and no password hashing.
      if (!tokenHash || !(await claims.findOne(live(clock()), { projection: { _id: 1 } }))) throw linkInvalid();
      await breachCheck.assertNotBreached(newPassword);
      const passwordHash = await hashPassword(newPassword);
      return runInTransaction(client, async (session) => {
        const t = clock();
        // Use the link up first and atomically: two requests with the same link cannot both pass.
        const used = await claims.findOneAndUpdate(live(t), { $set: { usedAt: t } }, { session, returnDocument: 'after' });
        if (!used) throw linkInvalid();
        const user = await users.findOne(
          { _id: used.userId, principalType: 'MANAGEMENT', accountStatus: 'ACTIVE', emailKey: used.emailKey },
          { session },
        );
        if (!user) throw linkInvalid();
        // The password is judged against what the account knows (name, mobile, e-mail). Throwing here ends the transaction, so the link is NOT
        // used up by a password that is refused.
        const pw = passwordPolicy.checkPassword(newPassword, {
          minLength: passwordPolicy.PASSWORD_MIN_MANAGEMENT,
          email: user.emailKey,
          mobileKey: user.mobileKey,
          fullName: user.fullName,
        });
        if (!pw.ok)
          throw new ApiError(
            422,
            'PASSWORD_REJECTED',
            'Password not accepted',
            `Choose a longer, less common password (${pw.problems.join(', ')}).`,
          );
        await users.updateOne(
          { _id: user._id },
          { $set: { passwordHash, failedLoginCount: 0, lockedUntil: null, updatedAt: t }, $inc: { authVersion: 1, version: 1 } },
          { session },
        );
        const ended = (
          await sessions.updateMany(
            { userId: user._id, revokedAt: null },
            { $set: { revokedAt: t, revokedReason: 'PASSWORD_RESET' } },
            { session },
          )
        ).modifiedCount;
        await claims.updateMany(
          { userId: user._id, purpose: STAFF_RESET, usedAt: null },
          { $set: { usedAt: t, revokedReason: 'PASSWORD_RESET' } },
          { session },
        );
        await outbox.enqueue({
          to: user.email,
          template: 'staff_password_changed',
          locale: 'en',
          payload: { fullName: user.fullName ?? '' },
          session,
        });
        await audit('auth.admin.password.reset.completed', user, { sessionsEnded: ended }, { ip, requestId }, session);
        return { reset: true };
      });
    },
  });
}
