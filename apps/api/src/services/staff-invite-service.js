// Staff invitations (D-0188): create a management user without a password, send a one-time link to the address typed, and let the
// person set their own password with it.
//   POST /admin/users                          create (Super Admin: General Manager, Assistant Manager, Marketing; General Manager: the last two)
//   POST /admin/users/{id}/activation/resend   a new link for a person who has not activated (the old one stops working)
//   POST /admin/users/{id}/email               correct the e-mail of a person who has not activated; a new link goes to the new address (D-0216)
//   POST /auth/admin/activation/claim          public: the person sets the password with the e-mailed link
// Rules that hold across all three:
//  - the link goes ONLY to the registered e-mail address (PRD 7.2); no response, log line or audit event holds it, so the person who
//    created the account cannot activate it in the invitee's place;
//  - the account, its link, its audit event and the queued e-mail commit together or not at all, and the stored idempotent answer
//    holds no secret, so a replay is safe;
//  - the account stays PENDING_ACTIVATION, with no password, until the link is used; it cannot sign in;
//  - using the link is atomic and single use; a weak password is refused without using it up; no session is created: the person signs in
//    next, and Super Admin and General Manager are then taken to authenticator set-up by the normal sign-in rule (PRD 7.2).
import { ObjectId } from 'mongodb';
import { ApiError, passwordPolicy, uniquenessKeys, userAdminRules as rules } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { executeIdempotent, parseIdempotencyKey, requestHash } from '../db/idempotency.js';
import { runInTransaction } from '../db/transaction.js';
import { hashPassword } from '../security/passwords.js';
import { sha256Hex } from '../security/tokens.js';
import { STAFF_INVITE } from './staff-activation.js';
import { toManagementUserResource } from './user-admin-service.js';
import { createBreachCheck } from '../security/breach-check.js';

const OP_CREATE = 'post_admin_users';
const OP_RESEND = 'post_admin_users_id_activation_resend';
const OP_EMAIL = 'post_admin_users_id_email';

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const validation = (errors) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', { meta: { errors } });
const linkInvalid = () =>
  new ApiError(
    400,
    'ACTIVATION_LINK_INVALID',
    'Link not accepted',
    'The activation link is not valid, has expired, or was already used. Ask the person who invited you for a new one.',
  );
// Audit evidence is kept for good, so addresses go in masked: "ab***@example.in".
const maskEmail = (e) => {
  const [local = '', domain = ''] = String(e ?? '').split('@');
  return `${local.slice(0, 2)}***@${domain}`;
};
const oidOf = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);

export function createStaffInviteService({ breachCheck = createBreachCheck(), client, db, activation, clock = () => new Date() }) {
  const users = db.collection('users');
  const claims = db.collection('activationClaims');

  const audit = (action, actor, target, before, after, { ip, requestId }, session) =>
    appendAuditEvent(
      db,
      {
        actorUserId: String(actor.id),
        actorRole: actor.role,
        actorName: actor.fullName,
        action,
        module: 'users',
        targetType: 'user',
        targetId: String(target._id),
        before,
        after,
        ip: ip ?? null,
        requestId,
        reason: null,
      },
      { session, clock },
    );

  return Object.freeze({
    // POST /admin/users
    async create({ body, idempotencyKey, actor, ip, requestId }) {
      const idem = parseIdempotencyKey(idempotencyKey);
      const checked = rules.checkUserCreate(body, { actorRole: actor.role });
      if (!checked.ok) {
        if (checked.forbidden)
          throw new ApiError(403, 'ROLE_NOT_PERMITTED', 'Not permitted', 'You cannot create a person with that role.', {
            meta: { reason: checked.reason },
          });
        throw validation([{ path: checked.field, message: checked.reason }]);
      }
      const v = checked.value;
      const result = await executeIdempotent(
        { client, db },
        { scope: `${OP_CREATE}:${actor.id}`, key: idem, requestHash: requestHash({ operationId: OP_CREATE, body }) },
        async (session) => {
          let boss = null;
          if (v.reportsToUserId !== null) {
            const bossId = oidOf(v.reportsToUserId);
            boss = bossId ? await users.findOne({ _id: bossId, principalType: 'MANAGEMENT' }, { session }) : null;
            if (!boss || boss.accountStatus !== 'ACTIVE') throw validation([{ path: 'reportsToUserId', message: 'MANAGER_NOT_FOUND' }]);
            const problem = rules.reportsToProblem(v.role, boss.managementRole);
            if (problem) throw validation([{ path: 'reportsToUserId', message: problem }]);
          }
          const at = clock();
          const doc = {
            principalType: 'MANAGEMENT',
            fullName: v.fullName,
            email: v.email,
            emailKey: v.emailKey,
            emailVerifiedAt: null,
            mobile: v.mobile,
            mobileKey: v.mobileKey,
            passwordHash: null,
            managementRole: v.role,
            accountStatus: 'PENDING_ACTIVATION',
            failedLoginCount: 0,
            lockedUntil: null,
            lastLoginAt: null,
            authVersion: 1,
            mfaRequired: false,
            reportsToUserId: boss ? boss._id : null,
            activatedAt: null,
            version: 1,
            createdAt: at,
            updatedAt: at,
          };
          try {
            doc._id = (await users.insertOne(doc, { session })).insertedId;
          } catch (err) {
            if (err?.code === 11000)
              throw new ApiError(
                409,
                'USER_DETAILS_IN_USE',
                'Details already in use',
                'That email address or mobile number already belongs to another account.',
              );
            throw err;
          }
          const { expiresAt } = await activation.issue(doc, { issuedBy: actor.id, session });
          await audit(
            'user.create',
            actor,
            doc,
            null,
            {
              status: 'PENDING_ACTIVATION',
              role: v.role,
              reportsToUserId: boss ? String(boss._id) : null,
              activationExpiresAt: expiresAt.toISOString(),
            },
            { ip, requestId },
            session,
          );
          return { status: 201, body: toManagementUserResource(doc, { activationExpiresAt: expiresAt }) };
        },
        { clock },
      );
      return { status: result.status, data: result.body, replayed: result.replayed };
    },

    // POST /admin/users/{id}/activation/resend
    async resend({ id, idempotencyKey, actor, ip, requestId }) {
      const idem = parseIdempotencyKey(idempotencyKey);
      const _id = oidOf(id);
      if (!_id) throw notFound();
      const result = await executeIdempotent(
        { client, db },
        { scope: `${OP_RESEND}:${actor.id}:${id}`, key: idem, requestHash: requestHash({ operationId: OP_RESEND, id }) },
        async (session) => {
          const target = await users.findOne({ _id, principalType: 'MANAGEMENT' }, { session });
          if (!target) throw notFound();
          if (target.accountStatus !== 'PENDING_ACTIVATION')
            throw new ApiError(
              409,
              'NOT_PENDING_ACTIVATION',
              'Already set up',
              'This person has already activated the account, or the account is not waiting for activation.',
            );
          const { expiresAt } = await activation.issue(target, { issuedBy: actor.id, session });
          await audit(
            'user.activation.resend',
            actor,
            target,
            { status: 'PENDING_ACTIVATION' },
            { status: 'PENDING_ACTIVATION', activationExpiresAt: expiresAt.toISOString() },
            { ip, requestId },
            session,
          );
          return { status: 200, body: toManagementUserResource(target, { activationExpiresAt: expiresAt }) };
        },
        { clock },
      );
      return { status: result.status, data: result.body, replayed: result.replayed };
    },

    // POST /admin/users/{id}/email. Only while the account waits for its first activation: the link is the proof the address is the person's.
    async changeEmail({ id, body, idempotencyKey, actor, ip, requestId }) {
      const idem = parseIdempotencyKey(idempotencyKey);
      const _id = oidOf(id);
      if (!_id) throw notFound();
      const checked = rules.checkEmailChange(body);
      if (!checked.ok) throw validation([{ path: checked.field, message: checked.reason }]);
      const next = checked.value;
      const result = await executeIdempotent(
        { client, db },
        {
          scope: `${OP_EMAIL}:${actor.id}:${id}`,
          key: idem,
          requestHash: requestHash({ operationId: OP_EMAIL, id, body: { email: next.emailKey } }),
        },
        async (session) => {
          const target = await users.findOne({ _id, principalType: 'MANAGEMENT' }, { session });
          if (!target) throw notFound();
          if (target.accountStatus !== 'PENDING_ACTIVATION')
            throw new ApiError(
              409,
              'NOT_PENDING_ACTIVATION',
              'Already set up',
              'This person has already activated the account, or the account is not waiting for activation.',
            );
          if (target.emailKey === next.emailKey) throw validation([{ path: 'email', message: 'EMAIL_UNCHANGED' }]);
          const at = clock();
          let updated;
          try {
            updated = await users.findOneAndUpdate(
              { _id, accountStatus: 'PENDING_ACTIVATION' },
              { $set: { email: next.email, emailKey: next.emailKey, updatedAt: at }, $inc: { version: 1 } },
              { session, returnDocument: 'after' },
            );
          } catch (err) {
            if (err?.code === 11000)
              throw new ApiError(
                409,
                'USER_DETAILS_IN_USE',
                'Details already in use',
                'That email address or mobile number already belongs to another account.',
              );
            throw err;
          }
          if (!updated)
            throw new ApiError(409, 'NOT_PENDING_ACTIVATION', 'Already set up', 'The account is no longer waiting for activation.');
          // issue() ends the older link and queues the e-mail to the address now held, in this same transaction.
          const { expiresAt } = await activation.issue(updated, { issuedBy: actor.id, session });
          await audit(
            'user.email.change',
            actor,
            target,
            { emailMasked: maskEmail(target.email) },
            { emailMasked: maskEmail(updated.email), activationExpiresAt: expiresAt.toISOString() },
            { ip, requestId },
            session,
          );
          return { status: 200, body: toManagementUserResource(updated, { activationExpiresAt: expiresAt }) };
        },
        { clock },
      );
      return { status: result.status, data: result.body, replayed: result.replayed };
    },

    // POST /auth/admin/activation/claim (public). Answers { activated: true, mfaSetupRequired }; no session is created.
    async claim({ email, activationToken, newPassword }, { ip, requestId } = {}) {
      const key = uniquenessKeys.emailKey(email);
      const tokenHash = typeof activationToken === 'string' ? sha256Hex(activationToken) : null;
      const live = (t) => ({ tokenHash, emailKey: key, purpose: STAFF_INVITE, usedAt: null, expiresAt: { $gt: t } });
      // A cheap look first, so a made-up link costs one query and no password hashing.
      if (!key || !tokenHash || !(await claims.findOne(live(clock()), { projection: { _id: 1 } }))) throw linkInvalid();
      await breachCheck.assertNotBreached(newPassword);
      const passwordHash = await hashPassword(newPassword);
      return runInTransaction(client, async (session) => {
        const t = clock();
        // Use the link up first and atomically: two requests with the same link cannot both pass.
        const used = await claims.findOneAndUpdate(live(t), { $set: { usedAt: t } }, { session, returnDocument: 'after' });
        if (!used) throw linkInvalid();
        const user = await users.findOne(
          { _id: used.userId, principalType: 'MANAGEMENT', accountStatus: 'PENDING_ACTIVATION', emailKey: key },
          { session },
        );
        if (!user) throw linkInvalid();
        // The password is judged against what the account knows (name, mobile). Throwing here ends the transaction, so the link is NOT
        // used up by a password that is refused.
        const pw = passwordPolicy.checkPassword(newPassword, {
          minLength: passwordPolicy.PASSWORD_MIN_MANAGEMENT,
          email: key,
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
        const updated = await users.findOneAndUpdate(
          { _id: user._id, accountStatus: 'PENDING_ACTIVATION' },
          {
            $set: {
              passwordHash,
              accountStatus: 'ACTIVE',
              emailVerifiedAt: t,
              activatedAt: t,
              failedLoginCount: 0,
              lockedUntil: null,
              updatedAt: t,
            },
            $inc: { authVersion: 1, version: 1 },
          },
          { session, returnDocument: 'after' },
        );
        if (!updated) throw linkInvalid();
        await appendAuditEvent(
          db,
          {
            actorUserId: String(user._id),
            actorRole: user.managementRole,
            actorName: user.fullName,
            action: 'auth.admin.activation.claimed',
            module: 'auth',
            targetType: 'user',
            targetId: String(user._id),
            before: { status: 'PENDING_ACTIVATION' },
            after: { status: 'ACTIVE' },
            ip: ip ?? null,
            requestId: requestId ?? 'n/a',
            reason: null,
          },
          { session, clock },
        );
        return { activated: true, mfaSetupRequired: rules.mfaSetupRequired(updated.managementRole, updated.mfaRequired) };
      });
    },
  });
}
