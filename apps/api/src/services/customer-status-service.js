// Customer account status (D-0207; PRD 7.4, 7.6): suspend, deactivate and reactivate a customer.
//  - Suspended: signed out everywhere and no catalogue, cart or orders; sign-in, grievance and privacy requests stay (the engine's
//    SUSPENDED states already say that). Deactivated: no access at all.
//  - A reason is required and goes only to the audit log; the customer is e-mailed that the status changed, never the reason.
//  - The change is made against the version the person saw (the customer profile's version), in one transaction with the audit event.
//  - Every access token issued before the change stops working (authVersion), and every session is ended.
//  - Open orders are NOT cancelled or touched here: the PRD does not say what should happen to them (recorded as an open question).
import { ObjectId } from 'mongodb';
import { ApiError } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { CUSTOMER_PROFILES } from '../db/customers.js';
import { runInTransaction } from '../db/transaction.js';
import { updateVersioned } from '../db/version.js';

export const CUSTOMER_STATUS_ACTIONS = Object.freeze({
  suspend: { from: ['ACTIVE'], to: 'SUSPENDED', audit: 'customer.suspend', template: 'account_suspended' },
  deactivate: { from: ['ACTIVE', 'SUSPENDED'], to: 'DEACTIVATED', audit: 'customer.deactivate', template: 'account_deactivated' },
  reactivate: { from: ['SUSPENDED', 'DEACTIVATED'], to: 'ACTIVE', audit: 'customer.reactivate', template: 'account_reactivated' },
});

/** The rule on its own, so it can be tested: null when the change is allowed, otherwise the reason it is not. */
export function statusChangeProblem({ action, status, approval }) {
  const rule = CUSTOMER_STATUS_ACTIONS[action];
  if (!rule) return 'UNKNOWN_ACTION';
  if (!rule.from.includes(status)) return 'STATUS_NOT_ALLOWED';
  if (action === 'reactivate' && approval !== 'APPROVED') return 'NEVER_APPROVED';
  return null;
}

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const invalid = (path, message) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'A value in the request is not valid.', {
    meta: { errors: [{ path, message }] },
  });

export function createCustomerStatusService({ client, db, clock = () => new Date(), outbox, log = () => {}, onboarding }) {
  const users = db.collection('users');
  const profiles = db.collection(CUSTOMER_PROFILES);
  const sessions = db.collection('authSessions');

  async function change({ action, id, body, actor, ip, requestId }) {
    const rule = CUSTOMER_STATUS_ACTIONS[action];
    if (!rule) throw new TypeError(`not a customer status action: ${String(action)}`);
    const userId = typeof id === 'string' && ObjectId.isValid(id) && String(new ObjectId(id)) === id ? new ObjectId(id) : null;
    if (!userId) throw notFound();
    const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
    if (reason.length < 3 || reason.length > 500) throw invalid('reason', 'LENGTH_3_TO_500');
    if (!Number.isInteger(body?.expectedVersion) || body.expectedVersion < 1) throw invalid('expectedVersion', 'VERSION_NOT_VALID');

    const target = await runInTransaction(client, async (session) => {
      const profile = await profiles.findOne({ userId }, { session });
      const user = profile ? await users.findOne({ _id: userId, principalType: 'CUSTOMER' }, { session }) : null;
      if (!profile || !user || profile.approval?.status === 'DRAFT') throw notFound();
      if (body.expectedVersion !== profile.version)
        throw new ApiError(412, 'VERSION_MISMATCH', 'Version mismatch', 'The customer changed since you loaded it. Reload and try again.');
      const problem = statusChangeProblem({ action, status: user.accountStatus, approval: profile.approval?.status });
      if (problem)
        throw new ApiError(
          409,
          problem,
          'Not allowed',
          problem === 'NEVER_APPROVED'
            ? 'This customer was never approved, so the account cannot be made active this way.'
            : 'The customer is not in a state this change applies to.',
        );
      const at = clock();
      const set = { accountStatus: rule.to, updatedAt: at };
      if (rule.to === 'DEACTIVATED') Object.assign(set, { deactivatedAt: at, deactivationReason: reason });
      if (rule.to === 'ACTIVE') Object.assign(set, { deactivatedAt: null, deactivationReason: null });
      const moved = await users.updateOne(
        { _id: userId, accountStatus: user.accountStatus },
        { $set: set, $inc: { authVersion: 1 } },
        { session },
      );
      if (moved.matchedCount !== 1)
        throw new ApiError(409, 'STATUS_NOT_ALLOWED', 'Not allowed', 'The account changed state during this change.');
      const updated = await updateVersioned(profiles, { userId }, profile.version, { $set: {} }, { session, now: clock });
      const ended =
        rule.to === 'ACTIVE'
          ? 0
          : (
              await sessions.updateMany(
                { userId, revokedAt: null },
                { $set: { revokedAt: at, revokedReason: `CUSTOMER_${rule.to}` } },
                { session },
              )
            ).modifiedCount;
      await appendAuditEvent(
        db,
        {
          actorUserId: String(actor.id),
          actorRole: actor.role,
          actorName: actor.fullName,
          action: rule.audit,
          module: 'customers',
          targetType: 'customer',
          targetId: id,
          before: { accountStatus: user.accountStatus, version: profile.version },
          after: { accountStatus: rule.to, version: updated.version, sessionsEnded: ended },
          ip: ip ?? null,
          requestId,
          reason,
        },
        { session, clock },
      );
      return { email: user.email, language: user.language };
    });

    // After the commit, best effort: the e-mail says the status changed, never why.
    try {
      await outbox?.enqueue({ to: target.email, template: rule.template, locale: target.language === 'hi' ? 'hi' : 'en' });
    } catch {
      log('error', { message: 'could not queue the customer status e-mail' });
    }
    const data = await onboarding.customerAfterEdit(userId);
    return { status: 200, data, version: data.version };
  }

  return Object.freeze({
    suspend: (args) => change({ ...args, action: 'suspend' }),
    deactivate: (args) => change({ ...args, action: 'deactivate' }),
    reactivate: (args) => change({ ...args, action: 'reactivate' }),
  });
}
