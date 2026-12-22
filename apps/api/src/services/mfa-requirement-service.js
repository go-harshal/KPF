// Super Admin requires (or stops requiring) two-step verification of an Assistant Manager or a Marketing user (PRD 7.2: "MFA for
// Assistant Manager and Marketing Team can be enabled by Super Admin"; D-0190). Super Admin and General Manager always use it.
//
// The rule is one flag on the user, `mfaRequired`. What the flag does is already built elsewhere: at sign-in a person with the flag and
// no authenticator gets a session that can only set one up (mfa-service.loginAdmin), and the authorisation engine refuses everything
// else for a session that has not passed the second step. This service only changes the flag, and does it safely:
//   - one transaction holds the change, the ending of that person's sessions and the audit event, with the Idempotency-Key result;
//   - the person's sessions end and authVersion rises on either change, so nobody keeps a session made under the old rule;
//   - switching OFF is refused while an authenticator is set up, because the sign-in would still ask for it: the Super Admin resets it
//     first (mfa-reset-service.js), which removes it, and then switches the rule off;
//   - asking for the state the person is already in is a no-op answer: no audit event, no version change, no session ended.
// A notice goes to an ACTIVE person's address after the commit, best effort. Nothing in it is secret.
import { ObjectId } from 'mongodb';
import { ApiError, userAdminRules as rules } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { executeIdempotent, parseIdempotencyKey, requestHash } from '../db/idempotency.js';
import { securityEvent } from '../logging/logger.js';

const OPERATION_ID = 'post_admin_users_id_mfa_requirement';
const CHANGEABLE_STATUSES = ['ACTIVE', 'PENDING_ACTIVATION'];
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const validation = (path, message) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', {
    meta: { errors: [{ path, message }] },
  });
const versionOf = (u) => u.version ?? 1;

// What the audit event records. Facts only: no seed, no code and no hash.
export function requirementAuditPayload({ was, now, sessionsEnded }) {
  return { before: { mfaRequired: was }, after: { mfaRequired: now, sessionsEnded } };
}

export function createMfaRequirementService({ client, db, clock = () => new Date(), outbox, userAdmin, log = () => {} }) {
  const users = db.collection('users');
  const factors = db.collection('mfaFactors');
  const sessions = db.collection('authSessions');

  // The answer for the caller (Super Admin): the same shape as the staff list, with the two fields only Super Admin is shown. The rows the
  // shape also reads (pin assignments, authenticators, activation links) are not changed by this transaction.
  const resourceOf = async (user, actor) => (await userAdmin.present([user], { viewer: { role: actor.role } }))[0];

  async function notify(target, required) {
    // After the commit and best effort: the change has happened and is audited either way.
    if (target.accountStatus !== 'ACTIVE') return;
    try {
      await outbox?.enqueue({
        to: target.email,
        template: required ? 'mfa_requirement_on' : 'mfa_requirement_off',
        locale: 'en',
        payload: { fullName: target.fullName ?? '' },
      });
    } catch {
      log('error', { message: 'could not queue the two-step verification notice' });
    }
  }

  // POST /admin/users/{id}/mfa/requirement
  async function change({ id, body, actor, idempotencyKey, ip, requestId }) {
    if (typeof id !== 'string' || !ObjectId.isValid(id) || String(new ObjectId(id)) !== id) throw notFound();
    const _id = new ObjectId(id);
    if (typeof body?.required !== 'boolean') throw validation('required', 'MUST_BE_TRUE_OR_FALSE');
    const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
    if (reason.length < 3 || reason.length > 500) throw validation('reason', 'REASON_LENGTH');
    const idem = parseIdempotencyKey(idempotencyKey);
    const wanted = body.required;
    const fingerprint = requestHash({ operationId: OPERATION_ID, id, required: wanted, reason });
    let changedTarget = null;
    const result = await executeIdempotent(
      { client, db },
      { scope: `${OPERATION_ID}:${actor.id}:${id}`, key: idem, requestHash: fingerprint },
      async (session) => {
        const target = await users.findOne({ _id, principalType: 'MANAGEMENT', accountStatus: { $ne: 'DELETED' } }, { session });
        if (!target) throw notFound();
        if (rules.MFA_MANDATORY_ROLES.includes(target.managementRole))
          throw new ApiError(
            409,
            'MFA_ALWAYS_REQUIRED',
            'Always required',
            'Super Admin and General Manager must always use two-step verification; it cannot be switched on or off for them.',
          );
        if (!CHANGEABLE_STATUSES.includes(target.accountStatus))
          throw new ApiError(
            409,
            'ACCOUNT_NOT_IN_USE',
            'Account not in use',
            'The rule can only be changed for an active account, or one that is waiting for its owner to set a password.',
          );
        const was = target.mfaRequired === true;
        if (was === wanted) {
          changedTarget = null;
          return { status: 200, body: await resourceOf(target, actor) };
        }
        if (!wanted && (await factors.countDocuments({ userId: target._id, status: 'ACTIVE' }, { session })) > 0)
          throw new ApiError(
            409,
            'MFA_ENROLLED',
            'Authenticator is set up',
            'This person has an authenticator app set up and would still be asked for it. Reset their two-step verification first, then switch the rule off.',
          );
        const at = clock();
        const next = versionOf(target) + 1;
        const updated = await users.findOneAndUpdate(
          { _id: target._id, $or: [{ version: versionOf(target) }, ...(versionOf(target) === 1 ? [{ version: { $exists: false } }] : [])] },
          { $set: { mfaRequired: wanted, version: next, updatedAt: at }, $inc: { authVersion: 1 } },
          { session, returnDocument: 'after' },
        );
        // Inside a snapshot transaction a competing write raises a write conflict, which the driver retries; this only guards the filter.
        if (!updated)
          throw new ApiError(409, 'CHANGED_MEANWHILE', 'Changed meanwhile', 'The account changed while this was being saved. Try again.');
        const ended = await sessions.updateMany(
          { userId: target._id, revokedAt: null },
          { $set: { revokedAt: at, revokedReason: wanted ? 'MFA_REQUIRED' : 'MFA_NOT_REQUIRED' } },
          { session },
        );
        await appendAuditEvent(
          db,
          {
            actorUserId: String(actor.id),
            actorRole: actor.role,
            actorName: actor.fullName ?? null,
            action: 'auth.admin.mfa.requirement.changed',
            module: 'auth',
            targetType: 'user',
            targetId: String(target._id),
            ...requirementAuditPayload({ was, now: wanted, sessionsEnded: ended.modifiedCount }),
            ip: ip ?? null,
            requestId,
            reason,
          },
          { session, clock },
        );
        changedTarget = updated;
        return { status: 200, body: await resourceOf(updated, actor) };
      },
      { clock },
    );
    // A replayed answer changes nothing, so it sends nothing. changedTarget is set only by the run that really changed the rule.
    if (!result.replayed && changedTarget) {
      securityEvent(log, 'mfa.requirement.changed', { targetUserId: id, byUserId: String(actor.id), required: wanted, requestId });
      await notify(changedTarget, wanted);
    }
    return { status: result.status, data: result.body };
  }

  return Object.freeze({ change });
}
