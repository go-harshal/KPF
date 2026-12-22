// Management-user administration and "who am I" (D-0110): GET /me, GET /admin/users, GET /admin/users/{id}, PATCH, deactivate,
// reactivate and delete. Create is staff-invite-service.js (D-0188).
//
//  - Delete (PRD 7.6, D-0265) is permanent and only for an account that was deactivated first: the identifying data and every sign-in
//    secret are erased and the row stays as an archival identity (status DELETED) that no staff operation can see again. Names already
//    written into audit events and business records are those records and stay.
//
//  - Only MANAGEMENT users are reached here; a customer id is a 404.
//  - The router has already applied the role matrix, including "a General Manager only acts on users below General Manager"
//    (the engine reads the target's role from `roleOf`). This service adds the rules the engine cannot see: a role change must not
//    cross the General Manager line, the one Super Admin is never changed or deactivated, nobody changes their own role or status,
//    and reporting lines follow PRD 5.3.
//  - Every change is compare-and-set on `version` (If-Match). An older row has no `version` and counts as 1.
//  - Deactivating or changing a role ends every session of that user and bumps authVersion, so the change bites at once (PRD 7.6).
import { ObjectId } from 'mongodb';
import { ApiError, onboardingRules, pinAssignmentRules, uniquenessKeys, userAdminRules as rules } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { CUSTOMER_PROFILES } from '../db/customers.js';
import { runInTransaction } from '../db/transaction.js';
import { decodeCursor, encodeCursor } from './onboarding-service.js';
import { parseLimit } from './session-service.js';

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const validation = (errors) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', { meta: { errors } });
const stale = () =>
  new ApiError(412, 'VERSION_MISMATCH', 'Version mismatch', 'The record changed since you loaded it. Reload and try again.');
const oidOf = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);
const versionOf = (u) => u.version ?? 1;

// `mfa` is { required, enrolled } and is passed only for Super Admin: whether a colleague has an authenticator is a security detail that
// only the person who administers it should see (D-0190). Everyone else gets neither field.
export function toManagementUserResource(user, { pins = [], activationExpiresAt = null, mfa = null } = {}) {
  const out = {
    id: String(user._id),
    fullName: user.fullName ?? '',
    email: user.email,
    status: user.accountStatus,
    managementRole: user.managementRole,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
    version: versionOf(user),
  };
  const masked = onboardingRules.maskMobile(user.mobile);
  if (masked) out.mobileMasked = masked;
  if (user.reportsToUserId) out.reportsToUserId = String(user.reportsToUserId);
  if (pins.length > 0) out.assignedPinCodeIds = pins.map(String);
  // Only while the person has not activated and has a live link (D-0188). An expired or replaced link shows nothing.
  if (user.accountStatus === 'PENDING_ACTIVATION' && activationExpiresAt) out.activationExpiresAt = activationExpiresAt.toISOString();
  if (mfa) {
    out.mfaRequired = mfa.required === true;
    out.mfaEnrolled = mfa.enrolled === true;
  }
  return out;
}

export function createUserAdminService({ client, db, clock = () => new Date(), activation = null }) {
  const users = db.collection('users');
  const sessions = db.collection('authSessions');
  const assignments = db.collection('marketingPinAssignments');
  const profiles = db.collection(CUSTOMER_PROFILES);
  const factors = db.collection('mfaFactors');

  async function pinsFor(rows) {
    const marketing = rows.filter((u) => u.managementRole === 'MARKETING').map((u) => u._id);
    if (marketing.length === 0) return new Map();
    const found = await assignments.find({ marketingUserId: { $in: marketing } }).toArray();
    const at = clock();
    return new Map(found.map((a) => [String(a.marketingUserId), pinAssignmentRules.effectivePins(a, at)]));
  }
  // Who has an authenticator set up, for Super Admin's view only (D-0190). One query for the whole page.
  async function enrolledAmong(rows) {
    if (rows.length === 0) return new Set();
    const found = await factors
      .find({ userId: { $in: rows.map((u) => u._id) }, status: 'ACTIVE' }, { projection: { userId: 1 } })
      .toArray();
    return new Set(found.map((f) => String(f.userId)));
  }
  const mfaOf = (u, enrolled) => ({
    required: rules.mfaSetupRequired(u.managementRole, u.mfaRequired === true),
    enrolled: enrolled.has(String(u._id)),
  });
  // `viewer` is the person asking ({ role }). Only Super Admin is shown the two-step verification fields.
  const resourcesFor = async (rows, { viewer = null } = {}) => {
    const pins = await pinsFor(rows);
    const waiting = rows.filter((u) => u.accountStatus === 'PENDING_ACTIVATION').map((u) => u._id);
    const links = activation && waiting.length > 0 ? await activation.liveExpiries(waiting) : new Map();
    const enrolled = viewer?.role === 'SUPER_ADMIN' ? await enrolledAmong(rows) : null;
    return rows.map((u) =>
      toManagementUserResource(u, {
        pins: pins.get(String(u._id)) ?? [],
        activationExpiresAt: links.get(String(u._id)) ?? null,
        mfa: enrolled ? mfaOf(u, enrolled) : null,
      }),
    );
  };
  const managementUser = async (id, session) => {
    const _id = oidOf(id);
    return _id ? users.findOne({ _id, principalType: 'MANAGEMENT', accountStatus: { $ne: 'DELETED' } }, { session }) : null;
  };

  // Compare-and-set on the version, treating a missing version as 1. Writes the next version explicitly.
  async function casUpdate(target, expected, set, { session, at }) {
    if (versionOf(target) !== expected) throw stale();
    const filter = { _id: target._id, $or: [{ version: expected }, ...(expected === 1 ? [{ version: { $exists: false } }] : [])] };
    const updated = await users.findOneAndUpdate(
      filter,
      { $set: { ...set, version: expected + 1, updatedAt: at } },
      { session, returnDocument: 'after' },
    );
    if (!updated) throw stale();
    return updated;
  }
  const endSessions = (userId, reason, at, session) =>
    sessions.updateMany({ userId, revokedAt: null }, { $set: { revokedAt: at, revokedReason: reason } }, { session });

  const audit = (action, actor, target, before, after, reason, { ip, requestId }, session) =>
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
        reason: reason ?? null,
      },
      { session, clock },
    );

  async function statusChange({ action, id, body, expected, actor, ip, requestId }) {
    return runInTransaction(client, async (session) => {
      const target = await managementUser(id, session);
      if (!target) throw notFound();
      if (body.expectedVersion !== undefined && body.expectedVersion !== expected)
        throw validation([{ path: 'expectedVersion', message: 'DIFFERS_FROM_IF_MATCH' }]);
      const problem = rules.statusChangeProblem({
        action,
        targetRole: target.managementRole,
        targetStatus: target.accountStatus,
        isSelf: String(target._id) === String(actor.id),
      });
      if (problem) {
        const code =
          problem === 'SELF_ACTION'
            ? 'SELF_ACTION_REFUSED'
            : problem === 'SUPER_ADMIN_ROLE_IS_FIXED'
              ? 'SUPER_ADMIN_PROTECTED'
              : 'STATUS_NOT_ALLOWED';
        throw new ApiError(409, code, 'Not allowed', 'This account cannot be changed that way.');
      }
      const at = clock();
      const deactivating = action === 'deactivate';
      // An account that never set a password cannot simply become ACTIVE: it goes back to waiting for activation, with a new link (D-0188).
      const neverActivated = !deactivating && !target.passwordHash;
      const updated = await casUpdate(
        target,
        expected,
        deactivating
          ? { accountStatus: 'DEACTIVATED', deactivatedAt: at, deactivationReason: body.reason }
          : { accountStatus: neverActivated ? 'PENDING_ACTIVATION' : 'ACTIVE', deactivatedAt: null, deactivationReason: null },
        { session, at },
      );
      let activationExpiresAt = null;
      if (deactivating && activation) await activation.revokeLive(target._id, 'USER_DEACTIVATED', { session });
      if (neverActivated) {
        if (!activation) throw new ApiError(409, 'STATUS_NOT_ALLOWED', 'Not allowed', 'This account cannot be changed that way.');
        activationExpiresAt = (await activation.issue(updated, { issuedBy: actor.id, session })).expiresAt;
      }
      // authVersion makes every access token issued before this moment stop working.
      await users.updateOne({ _id: target._id }, { $inc: { authVersion: 1 } }, { session });
      const ended = deactivating ? (await endSessions(target._id, 'USER_DEACTIVATED', at, session)).modifiedCount : 0;
      await audit(
        deactivating ? 'user.deactivate' : 'user.reactivate',
        actor,
        target,
        { status: target.accountStatus },
        { status: updated.accountStatus, sessionsEnded: ended },
        body.reason,
        { ip, requestId },
        session,
      );
      const enrolled = actor.role === 'SUPER_ADMIN' ? await enrolledAmong([updated]) : null;
      return {
        status: 200,
        data: toManagementUserResource(updated, {
          pins: (await pinsFor([updated])).get(String(updated._id)) ?? [],
          activationExpiresAt,
          mfa: enrolled ? mfaOf(updated, enrolled) : null,
        }),
        version: versionOf(updated),
      };
    });
  }

  return Object.freeze({
    // The answer shape for rows another service has just changed (the two-step verification switch). `viewer` is { role }.
    present: (rows, options) => resourcesFor(rows, options),

    // The engine's check for a General Manager: the role of the account the path names. null when there is no such management user.
    async roleOf(id) {
      const u = await managementUser(id);
      return u ? { id: String(u._id), role: u.managementRole } : null;
    },

    // GET /me
    async me({ user }) {
      const language = user.language === 'en' || user.language === 'hi' ? { preferredLanguage: user.language } : {};
      if (user.principalType === 'MANAGEMENT') {
        // The portal shows its menu and buttons by these; the API enforces them whatever the portal does (D-0268).
        const row = await db.collection('userPermissionOverrides').findOne({ _id: user._id });
        const restrictions = user.managementRole === 'SUPER_ADMIN' ? [] : (row?.restrictions ?? []);
        const limited = restrictions.length ? { restrictions: restrictions.map((r) => ({ area: r.area, access: r.access })) } : {};
        return { status: 200, data: { ...(await resourcesFor([user]))[0], ...language, ...limited } };
      }
      const profile = await profiles.findOne({ userId: user._id });
      const data = {
        id: String(user._id),
        fullName: profile?.fullName ?? user.fullName ?? '',
        email: user.email,
        status: user.accountStatus,
        customerTypes: [...(profile?.customerTypes ?? [])],
        createdAt: user.createdAt.toISOString(),
        updatedAt: user.updatedAt.toISOString(),
      };
      const masked = onboardingRules.maskMobile(user.mobile);
      if (masked) data.mobileMasked = masked;
      return { status: 200, data: { ...data, ...language } };
    },

    // PUT /me/language (D-0249). A preference of the person's own: no audit event, and the account's version stays as it is.
    async setLanguage({ user, language }) {
      await users.updateOne({ _id: user._id }, { $set: { language } });
      return { status: 200, data: { language } };
    },

    // GET /admin/users?role=&status=&pinCodeId=&limit=&cursor=
    async list({ query = {}, viewer = null }) {
      const limit = parseLimit(query.limit);
      const filter = { principalType: 'MANAGEMENT', accountStatus: { $ne: 'DELETED' } };
      if (query.role !== undefined) {
        if (!rules.MANAGEMENT_ROLES.includes(query.role)) throw validation([{ path: 'role', message: 'ROLE_NOT_VALID' }]);
        filter.managementRole = query.role;
      }
      if (query.status !== undefined) {
        if (typeof query.status !== 'string' || !/^[A-Z_]{3,30}$/.test(query.status))
          throw validation([{ path: 'status', message: 'STATUS_NOT_VALID' }]);
        filter.accountStatus = query.status;
      }
      if (query.pinCodeId !== undefined) {
        const pin = oidOf(query.pinCodeId);
        if (!pin) throw validation([{ path: 'pinCodeId', message: 'ID_NOT_VALID' }]);
        const found = await assignments.find({ pinCodeIds: pin, active: true }, { projection: { marketingUserId: 1 } }).toArray();
        filter._id = { $in: found.map((a) => a.marketingUserId) };
      }
      if (query.cursor !== undefined) {
        const c = decodeCursor(query.cursor);
        filter.$and = [{ $or: [{ createdAt: { $gt: c.t } }, { createdAt: c.t, _id: { $gt: c.i } }] }];
      }
      const rows = await users
        .find(filter)
        .sort({ createdAt: 1, _id: 1 })
        .limit(limit + 1)
        .toArray();
      const more = rows.length > limit;
      const page = more ? rows.slice(0, limit) : rows;
      return { items: await resourcesFor(page, { viewer }), nextCursor: more ? encodeCursor(page[page.length - 1]) : null };
    },

    async get({ id, viewer = null }) {
      const u = await managementUser(id);
      if (!u) throw notFound();
      return { status: 200, data: (await resourcesFor([u], { viewer }))[0], version: versionOf(u) };
    },

    async patch({ id, body, expected, actor, ip, requestId }) {
      const checked = rules.checkUserPatch(body);
      if (!checked.ok) throw validation([{ path: checked.field, message: checked.reason }]);
      if (checked.expectedVersion !== null && checked.expectedVersion !== expected)
        throw validation([{ path: 'expectedVersion', message: 'DIFFERS_FROM_IF_MATCH' }]);
      const change = checked.value;
      let mobileStored;
      if (change.mobile !== undefined) {
        mobileStored = uniquenessKeys.mobileStorage(change.mobile);
        if (mobileStored === null) throw validation([{ path: 'mobile', message: 'NOT_AN_INDIAN_MOBILE' }]);
      }
      return runInTransaction(client, async (session) => {
        const target = await managementUser(id, session);
        if (!target) throw notFound();
        const isSelf = String(target._id) === String(actor.id);
        const set = {};
        const before = {};
        const after = {};
        const role = change.role ?? target.managementRole;
        if (change.role !== undefined && change.role !== target.managementRole) {
          if (isSelf) throw new ApiError(409, 'SELF_ACTION_REFUSED', 'Not allowed', 'You cannot change your own role.');
          const problem = rules.roleChangeProblem(actor.role, target.managementRole, change.role);
          if (problem)
            throw new ApiError(403, 'ROLE_CHANGE_REFUSED', 'Not permitted', 'That role change is not permitted.', {
              meta: { reason: problem },
            });
          set.managementRole = change.role;
          before.role = target.managementRole;
          after.role = change.role;
        }
        if (change.fullName !== undefined && change.fullName !== target.fullName) {
          set.fullName = change.fullName;
          before.fullName = target.fullName ?? null;
          after.fullName = change.fullName;
        }
        if (mobileStored !== undefined && mobileStored !== target.mobile) {
          set.mobile = mobileStored;
          set.mobileKey = uniquenessKeys.mobileKey(mobileStored);
          before.mobileMasked = onboardingRules.maskMobile(target.mobile);
          after.mobileMasked = onboardingRules.maskMobile(mobileStored);
        }
        // The reporting line is checked against the role the user will have AFTER this change.
        let reports = target.reportsToUserId ?? null;
        if (change.reportsToUserId !== undefined || set.managementRole !== undefined) {
          if (change.reportsToUserId !== undefined) {
            if (change.reportsToUserId === null) reports = null;
            else {
              const boss = await managementUser(change.reportsToUserId, session);
              if (!boss || boss.accountStatus !== 'ACTIVE') throw validation([{ path: 'reportsToUserId', message: 'MANAGER_NOT_FOUND' }]);
              if (String(boss._id) === String(target._id)) throw validation([{ path: 'reportsToUserId', message: 'NOT_SELF' }]);
              const p = rules.reportsToProblem(role, boss.managementRole);
              if (p) throw validation([{ path: 'reportsToUserId', message: p }]);
              reports = boss._id;
            }
          } else if (reports) {
            // A role change must not leave a reporting line the new role does not allow.
            const boss = await users.findOne({ _id: reports }, { session, projection: { managementRole: 1 } });
            if (rules.reportsToProblem(role, boss?.managementRole ?? null)) reports = null;
          }
          if (String(reports ?? '') !== String(target.reportsToUserId ?? '')) {
            set.reportsToUserId = reports;
            before.reportsToUserId = target.reportsToUserId ? String(target.reportsToUserId) : null;
            after.reportsToUserId = reports ? String(reports) : null;
          }
        }
        if (Object.keys(set).length === 0)
          return { status: 200, data: (await resourcesFor([target], { viewer: actor }))[0], version: versionOf(target) };
        const at = clock();
        let updated;
        try {
          updated = await casUpdate(target, expected, set, { session, at });
        } catch (err) {
          if (err?.code === 11000)
            throw new ApiError(409, 'USER_DETAILS_IN_USE', 'Details already in use', 'Those details already belong to another account.');
          throw err;
        }
        if (set.managementRole !== undefined) {
          await users.updateOne({ _id: target._id }, { $inc: { authVersion: 1 } }, { session });
          after.sessionsEnded = (await endSessions(target._id, 'ROLE_CHANGED', at, session)).modifiedCount;
        }
        await audit('user.update', actor, target, before, after, null, { ip, requestId }, session);
        return { status: 200, data: (await resourcesFor([updated], { viewer: actor }))[0], version: versionOf(updated) };
      });
    },

    // POST /admin/users/{id}/delete
    async erase({ id, body, actor, ip, requestId }) {
      return runInTransaction(client, async (session) => {
        const target = await managementUser(id, session);
        if (!target) throw notFound();
        const problem = rules.deletionProblem({
          targetRole: target.managementRole,
          targetStatus: target.accountStatus,
          isSelf: String(target._id) === String(actor.id),
        });
        if (problem) {
          const [code, detail] = {
            SELF_ACTION: ['SELF_ACTION_REFUSED', 'You cannot delete your own account.'],
            SUPER_ADMIN_ROLE_IS_FIXED: ['SUPER_ADMIN_PROTECTED', 'The Super Admin account cannot be deleted.'],
            NOT_DEACTIVATED: ['STATUS_NOT_ALLOWED', 'Deactivate the account first.'],
          }[problem];
          throw new ApiError(409, code, 'Not allowed', detail);
        }
        const at = clock();
        const userId = target._id;
        const gone = await users.updateOne(
          { _id: userId, accountStatus: 'DEACTIVATED' },
          {
            $set: {
              accountStatus: 'DELETED',
              fullName: rules.DELETED_STAFF_NAME,
              passwordHash: null,
              reportsToUserId: null,
              deactivationReason: null,
              deletedAt: at,
              version: versionOf(target) + 1,
              updatedAt: at,
            },
            $unset: { email: '', emailKey: '', mobile: '', mobileKey: '', language: '', pendingRegistration: '' },
            $inc: { authVersion: 1 },
          },
          { session },
        );
        if (gone.modifiedCount !== 1) throw stale();
        for (const name of [
          'authSessions',
          'mfaFactors',
          'mfaRecoveryCodes',
          'mfaChallenges',
          'activationClaims',
          'emailVerificationTokens',
          'passwordResetTokens',
          'dashboardPreferences',
        ])
          await db.collection(name).deleteMany({ userId }, { session });
        await db.collection('notifications').deleteMany({ staffUserId: userId }, { session });
        await db.collection('userPermissionOverrides').deleteOne({ _id: userId }, { session });
        // Queued or kept e-mail addressed to the person, so the address does not linger until the queue's own clean-up.
        if (target.email) await db.collection('emailOutbox').deleteMany({ to: target.email }, { session });
        await assignments.updateOne(
          { marketingUserId: userId, active: true },
          { $set: { active: false, updatedAt: at }, $inc: { version: 1 } },
          { session },
        );
        const reports = await users.updateMany(
          { principalType: 'MANAGEMENT', reportsToUserId: userId },
          [{ $set: { reportsToUserId: null, version: { $add: [{ $ifNull: ['$version', 1] }, 1] }, updatedAt: at } }],
          { session },
        );
        // The audit event deliberately holds no name, address or number: it must not keep what was just erased.
        await audit(
          'user.delete',
          actor,
          target,
          { status: target.accountStatus, role: target.managementRole },
          { status: 'DELETED', reportingLinesCleared: reports.modifiedCount },
          body.reason,
          { ip, requestId },
          session,
        );
        return { status: 200, data: { id: String(userId), deletedAt: at.toISOString() } };
      });
    },

    deactivate: (args) => statusChange({ ...args, action: 'deactivate' }),
    reactivate: (args) => statusChange({ ...args, action: 'reactivate' }),
  });
}
