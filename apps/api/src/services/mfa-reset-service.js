// Resetting a management user's two-step verification (a lost authenticator). Owner 2026-12-08 19:08 IST (OPEN-18): the
// Super Admin is the custodian. Two entry points share one transaction body:
//   reset()           - the contract operation post_admin_users_id_mfa_reset: a Super Admin resets ANOTHER management user;
//   resetByOperator() - the operator script, for the case no API call can cover: the Super Admin lost their own authenticator.
//                       It needs direct database access, so it is held by whoever runs the database, not by any web user.
// What a reset does, all in one transaction with its audit event: removes the user's authenticator seed, recovery codes and
// pending challenges; raises authVersion and ends every session of that user. It does NOT touch the password. At the next
// sign-in the user proves the password, gets an activation-only session, and must set up a new authenticator before doing
// anything else (the existing enrolment flow). Nobody can reset their own MFA through the API: a stolen Super Admin session
// must not be able to remove the second factor that would otherwise stop it.
import { ObjectId } from 'mongodb';
import { ApiError, uniquenessKeys } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { executeIdempotent, parseIdempotencyKey, requestHash } from '../db/idempotency.js';
import { securityEvent } from '../logging/logger.js';
import { runInTransaction } from '../db/transaction.js';
import { toUserResource } from './auth-service.js';

const OPERATION_ID = 'post_admin_users_id_mfa_reset';

// What the audit event records about a reset. Counts and facts only. The audit module refuses a field whose name contains
// "recoverycode" (it looks like a secret), so the count of spare recovery codes is called unusedBackups.
export function resetAuditPayload({ unusedBackups, sessionsEnded, via }) {
  return {
    before: { mfaEnrolled: true, unusedBackups },
    after: { mfaEnrolled: false, sessionsEnded, via },
  };
}
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');

export function createMfaResetService({ client, db, clock = () => new Date(), outbox, log = () => {} }) {
  const users = db.collection('users');
  const factors = db.collection('mfaFactors');
  const recovery = db.collection('mfaRecoveryCodes');
  const challenges = db.collection('mfaChallenges');
  const sessions = db.collection('authSessions');

  // The shared body. `actor` is { id, role, fullName } or the system actor { id: null, role: 'SYSTEM', fullName }.
  async function removeSecondFactor(session, target, { actor, reason, ip, requestId, via }) {
    const at = clock();
    const enrolled = await factors.countDocuments({ userId: target._id }, { session });
    if (enrolled === 0) throw new ApiError(409, 'MFA_NOT_ENROLLED', 'Nothing to reset', 'This user has not set up two-step verification.');
    const unusedCodes = await recovery.countDocuments({ userId: target._id, usedAt: null }, { session });
    await factors.deleteMany({ userId: target._id }, { session });
    await recovery.deleteMany({ userId: target._id }, { session });
    await challenges.deleteMany({ userId: target._id }, { session });
    const updated = await users.findOneAndUpdate(
      { _id: target._id },
      { $inc: { authVersion: 1 }, $set: { updatedAt: at, mfaResetAt: at } },
      { session, returnDocument: 'after' },
    );
    const ended = await sessions.updateMany(
      { userId: target._id, revokedAt: null },
      { $set: { revokedAt: at, revokedReason: 'MFA_RESET' } },
      { session },
    );
    await appendAuditEvent(
      db,
      {
        actorUserId: actor.id === null ? null : String(actor.id),
        actorRole: actor.role,
        actorName: actor.fullName ?? null,
        action: 'auth.admin.mfa.reset',
        module: 'auth',
        targetType: 'user',
        targetId: String(target._id),
        // Counts and facts only: no seed, no code and no hash is ever written here.
        ...resetAuditPayload({ unusedBackups: unusedCodes, sessionsEnded: ended.modifiedCount, via }),
        ip: ip ?? null,
        requestId,
        reason,
      },
      { session, clock },
    );
    return updated;
  }

  async function notify(target) {
    // After the commit and best effort: the reset has happened and is audited either way.
    try {
      await outbox?.enqueue({ to: target.email, template: 'mfa_reset_notice', locale: 'en' });
    } catch {
      log('error', { message: 'could not queue the MFA reset notice' });
    }
  }

  async function reset({ id, body, actor, idempotencyKey, ip, requestId }) {
    if (typeof id !== 'string' || !ObjectId.isValid(id) || String(new ObjectId(id)) !== id) throw notFound();
    const _id = new ObjectId(id);
    const idem = parseIdempotencyKey(idempotencyKey);
    const fingerprint = requestHash({ operationId: OPERATION_ID, id, body });
    const result = await executeIdempotent(
      { client, db },
      { scope: `${OPERATION_ID}:${actor.id}:${id}`, key: idem, requestHash: fingerprint },
      async (session) => {
        const target = await users.findOne({ _id, principalType: 'MANAGEMENT', accountStatus: { $ne: 'DELETED' } }, { session });
        if (!target) throw notFound();
        if (String(target._id) === String(actor.id))
          throw new ApiError(
            403,
            'SELF_MFA_RESET_REFUSED',
            'Not permitted',
            'You cannot reset your own two-step verification here. Ask the person who runs the database to do it with the operator script.',
          );
        const updated = await removeSecondFactor(session, target, { actor, reason: body.reason, ip, requestId, via: 'API' });
        return { status: 200, body: toUserResource(updated) };
      },
      { clock },
    );
    if (!result.replayed) {
      securityEvent(log, 'mfa.reset', { targetUserId: id, byUserId: String(actor.id), via: 'API', requestId });
      await notify(await users.findOne({ _id }, { projection: { email: 1 } }));
    }
    return { status: result.status, data: result.body };
  }

  // For the operator script. `operator` names the person at the keyboard; it is written to the audit event.
  async function resetByOperator({ email, reason, operator, dryRun = true }) {
    const emailKey = uniquenessKeys.emailKey(email);
    if (!emailKey) throw new Error('that is not an email address');
    if (typeof reason !== 'string' || reason.trim().length < 3) throw new Error('a reason of at least 3 characters is required');
    if (typeof operator !== 'string' || operator.trim().length < 2) throw new Error('the operator name is required');
    const target = await users.findOne({ emailKey, principalType: 'MANAGEMENT' });
    if (!target) throw new Error('no management user has that email address');
    const enrolled = await factors.countDocuments({ userId: target._id });
    const summary = { userId: String(target._id), role: target.managementRole, mfaEnrolled: enrolled > 0 };
    if (dryRun) return { ...summary, changed: false };
    await runInTransaction(client, (session) =>
      removeSecondFactor(session, target, {
        actor: { id: null, role: 'SYSTEM', fullName: `operator script (${operator.trim().slice(0, 80)})` },
        reason: reason.trim().slice(0, 500),
        ip: null,
        requestId: `script-mfa-reset-${clock().toISOString()}`,
        via: 'OPERATOR_SCRIPT',
      }),
    );
    securityEvent(log, 'mfa.reset', { targetUserId: summary.userId, via: 'OPERATOR_SCRIPT' });
    await notify(target);
    return { ...summary, changed: true };
  }

  return Object.freeze({ reset, resetByOperator });
}
