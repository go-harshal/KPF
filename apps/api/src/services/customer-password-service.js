// A signed-in customer changes their own password (D-0210). The current password is checked first and a wrong answer counts as a failed
// sign-in (the same lockout), so a stolen session cannot be used to guess it. The new password must pass the same rules as at
// registration and reset, and must differ from the current one. Every other session of the customer ends; the one in use stays.
// An audit event records that it happened (never either password) and the customer is told by e-mail.
import { ApiError, passwordPolicy } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { hashPassword, verifyPassword } from '../security/passwords.js';
import { createBreachCheck } from '../security/breach-check.js';

const rejected = (problems) =>
  new ApiError(422, 'PASSWORD_REJECTED', 'Password not accepted', `Choose a longer, less common password (${problems.join(', ')}).`);

export function createCustomerPasswordService({
  breachCheck = createBreachCheck(),
  db,
  auth,
  outbox,
  clock = () => new Date(),
  log = () => {},
}) {
  const users = db.collection('users');
  const sessions = db.collection('authSessions');

  async function change({ user, session, body, ip, requestId }) {
    const current = typeof body?.currentPassword === 'string' ? body.currentPassword : '';
    const next = typeof body?.newPassword === 'string' ? body.newPassword : '';
    // Read again: the copy on the request may be a moment old, and the lock state matters.
    const fresh = await users.findOne({ _id: user._id, principalType: 'CUSTOMER' });
    const wrong = () => new ApiError(422, 'CURRENT_PASSWORD_WRONG', 'Current password not correct', 'The current password is not correct.');
    if (!fresh || !fresh.passwordHash) throw wrong();
    if (auth.isLocked(fresh)) throw wrong(); // a locked account answers the same as a wrong password
    if (!(await verifyPassword(fresh.passwordHash, current))) {
      await auth.recordFailure(fresh);
      throw wrong();
    }
    const check = passwordPolicy.checkPassword(next, { email: fresh.emailKey, mobileKey: fresh.mobileKey, fullName: fresh.fullName });
    if (!check.ok) throw rejected(check.problems);
    if (next === current) throw rejected(['SAME_AS_CURRENT']);
    await breachCheck.assertNotBreached(next);

    const at = clock();
    await users.updateOne(
      { _id: fresh._id },
      { $set: { passwordHash: await hashPassword(next), failedLoginCount: 0, lockedUntil: null, updatedAt: at } },
    );
    const ended = await sessions.updateMany(
      { userId: fresh._id, revokedAt: null, _id: { $ne: session._id } },
      { $set: { revokedAt: at, revokedReason: 'PASSWORD_CHANGED' } },
    );
    await appendAuditEvent(
      db,
      {
        actorUserId: String(fresh._id),
        actorRole: 'CUSTOMER',
        actorName: fresh.fullName ?? '',
        action: 'customer.password_change',
        module: 'customers',
        targetType: 'customer',
        targetId: String(fresh._id),
        before: null,
        after: { otherSessionsEnded: ended.modifiedCount },
        ip: ip ?? null,
        requestId,
        reason: null,
      },
      { clock },
    );
    try {
      await outbox?.enqueue({ to: fresh.email, template: 'password_changed', locale: fresh.language === 'hi' ? 'hi' : 'en' });
    } catch (err) {
      log('error', { message: 'could not queue the password changed e-mail', name: err?.name });
    }
  }

  return Object.freeze({ change });
}
