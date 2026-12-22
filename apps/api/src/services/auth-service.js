// Login, sessions, refresh rotation, logout and the principal that the authorisation gate sees.
// Decisions (all approved by the owner on 2026-12-08 18:25 IST as "the recommended"; D-0091):
//  - tokens are opaque random values looked up by SHA-256 hash, so a deactivation or logout takes effect on the next request
//    (the contract text says "JWT"; that wording is corrected in contract draft.9);
//  - a wrong password, an unknown account, a locked account and an account in a status with no session all give the same 401,
//    so the answer says nothing about whether the account exists or is locked;
//  - a locked account does not count further failures, so an attacker cannot extend somebody's lock;
//  - mobile refresh tokens rotate on every use; presenting the token that was just replaced revokes the whole session.
import crypto from 'node:crypto';
import { ObjectId } from 'mongodb';
import { ApiError, authz, lockout, pinAssignmentRules, uniquenessKeys } from '@kpf/shared';
import { USER_RESTRICTIONS } from '../db/user-restrictions.js';
import { hashPassword, verifyPassword, dummyVerify } from '../security/passwords.js';
import { randomToken, sha256Hex } from '../security/tokens.js';
import { appendAuditEvent } from '../db/audit.js';
import { describeError, securityEvent } from '../logging/logger.js';

const SECOND = 1000;
const CUSTOMER_LOGIN_STATUSES = Object.freeze(['PENDING_APPROVAL', 'ACTIVE', 'REJECTED', 'SUSPENDED']);

export const invalidCredentials = (detail = 'The email address or password is not correct.') =>
  new ApiError(401, 'INVALID_CREDENTIALS', 'Sign-in failed', detail);
// Customers may sign in with an email address or a mobile number (D-0100), so their wording names both; it is the same for every failure.
const invalidCustomerCredentials = () => invalidCredentials('The email address, mobile number or password is not correct.');
export const unauthenticated = () => new ApiError(401, 'UNAUTHENTICATED', 'Authentication required', 'Sign in again.');

export function maskMobile(mobile) {
  return typeof mobile === 'string' && mobile.length >= 4 ? `+91XXXXXX${mobile.slice(-4)}` : undefined;
}

export function toUserResource(user) {
  const out = {
    id: String(user._id),
    fullName: user.fullName ?? '',
    email: user.email,
    status: user.accountStatus,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString(),
  };
  const mm = maskMobile(user.mobile);
  if (mm) out.mobileMasked = mm;
  if (user.managementRole) out.managementRole = user.managementRole;
  if (user.language === 'en' || user.language === 'hi') out.preferredLanguage = user.language;
  return out;
}

export function createAuthService({ db, config, clock = () => new Date(), log = () => {} }) {
  const users = db.collection('users');
  const sessions = db.collection('authSessions');
  const pinAssignmentsCol = db.collection('marketingPinAssignments');
  const s = config.sessions;
  const now = () => clock();
  const plus = (date, seconds) => new Date(date.getTime() + seconds * SECOND);

  async function recordFailure(user) {
    const after = await users.findOneAndUpdate(
      { _id: user._id },
      { $inc: { failedLoginCount: 1 }, $set: { updatedAt: now() } },
      { returnDocument: 'after' },
    );
    const secs = lockout.lockSeconds(after.failedLoginCount);
    if (secs > 0) {
      await users.updateOne({ _id: user._id }, { $set: { lockedUntil: plus(now(), secs) } });
      securityEvent(log, 'auth.account_locked', { userId: String(user._id), lockSeconds: secs, failedCount: after.failedLoginCount });
    }
  }

  const clearFailures = (user) =>
    users.updateOne({ _id: user._id }, { $set: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: now(), updatedAt: now() } });

  const isLocked = (user) => user.lockedUntil instanceof Date && user.lockedUntil.getTime() > now().getTime();

  // Create a session row. ADMIN_WEB: one opaque token that slides with use (idle window) up to the absolute limit.
  // MOBILE: short access token plus a rotating refresh token.
  async function createSession(user, { channel, deviceName, mfaVerified = false, activationOnly = false }) {
    const t = now();
    const mgmt = user.principalType === 'MANAGEMENT';
    const idle = mgmt ? s.managementIdleSeconds : s.customerIdleSeconds;
    const absolute = mgmt ? s.managementAbsoluteSeconds : s.customerAbsoluteSeconds;
    const absoluteExpiresAt = plus(t, absolute);
    const idleExpiresAt = new Date(Math.min(plus(t, idle).getTime(), absoluteExpiresAt.getTime()));
    const accessToken = randomToken();
    const refreshToken = channel === 'MOBILE' ? randomToken(48) : null;
    const accessExpiresAt = channel === 'ADMIN_WEB' ? idleExpiresAt : plus(t, s.accessTokenSeconds);
    const doc = {
      _id: new ObjectId(),
      userId: user._id,
      principalType: user.principalType,
      channel,
      accessHash: sha256Hex(accessToken),
      accessExpiresAt,
      refreshHash: refreshToken ? sha256Hex(refreshToken) : null,
      previousRefreshHash: null,
      familyId: crypto.randomUUID(),
      authVersion: user.authVersion,
      deviceName: deviceName ?? null,
      createdAt: t,
      lastSeenAt: t,
      idleExpiresAt,
      absoluteExpiresAt,
      mfaVerifiedAt: mfaVerified ? t : null,
      recentAuthAt: t,
      activationOnly,
      revokedAt: null,
      revokedReason: null,
      purgeAt: plus(absoluteExpiresAt, 30 * 86400),
    };
    await sessions.insertOne(doc);
    return {
      sessionId: String(doc._id),
      accessToken,
      refreshToken,
      expiresInSeconds: Math.floor((accessExpiresAt.getTime() - t.getTime()) / SECOND),
    };
  }

  function sessionResource(user, created, extra = {}) {
    const r = {
      user: toUserResource(user),
      accessToken: created.accessToken,
      tokenType: 'Bearer',
      expiresInSeconds: created.expiresInSeconds,
      ...extra,
    };
    if (created.refreshToken) r.refreshToken = created.refreshToken;
    return r;
  }

  // ---- customer ----------------------------------------------------------------------------------------------
  // One field, "identifier": an email address or an Indian mobile number (D-0100). Whatever is wrong with it (not an email, not a
  // mobile number, no such account, wrong password, locked, a status with no session) the answer and the work done are the same.
  async function loginCustomer({ identifier, password, deviceName }) {
    const lookup = uniquenessKeys.loginLookup(identifier);
    const user = lookup ? await users.findOne({ [lookup.field]: lookup.key, principalType: 'CUSTOMER' }) : null;
    if (!user || !user.passwordHash) {
      await dummyVerify(password);
      throw invalidCustomerCredentials();
    }
    if (isLocked(user)) {
      await dummyVerify(password);
      throw invalidCustomerCredentials();
    }
    if (!(await verifyPassword(user.passwordHash, password))) {
      await recordFailure(user);
      throw invalidCustomerCredentials();
    }
    // The password was right, so this person may be told the account was deactivated (the app shows it as a popup, D-0208). Anyone
    // without the password still gets the same plain failure, so this does not reveal who has an account.
    if (user.accountStatus === 'DEACTIVATED')
      throw new ApiError(
        403,
        'ACCOUNT_DEACTIVATED',
        'Account deactivated',
        'This account has been deactivated and cannot be used to sign in.',
      );
    if (!CUSTOMER_LOGIN_STATUSES.includes(user.accountStatus)) throw invalidCustomerCredentials();
    await clearFailures(user);
    const created = await createSession(user, { channel: 'MOBILE', deviceName });
    return sessionResource(user, created);
  }

  async function refresh({ refreshToken }) {
    const hash = sha256Hex(refreshToken);
    const t = now();
    const row = await sessions.findOne({ refreshHash: hash });
    if (!row) {
      // A token that was already replaced: treat as theft and end the whole session.
      const reused = await sessions.findOne({ previousRefreshHash: hash });
      if (reused && !reused.revokedAt)
        await sessions.updateOne({ _id: reused._id, revokedAt: null }, { $set: { revokedAt: t, revokedReason: 'REFRESH_REUSE' } });
      throw unauthenticated();
    }
    if (row.revokedAt || row.idleExpiresAt <= t || row.absoluteExpiresAt <= t) throw unauthenticated();
    const user = await users.findOne({ _id: row.userId });
    if (!user || user.authVersion !== row.authVersion || !CUSTOMER_LOGIN_STATUSES.includes(user.accountStatus)) {
      await sessions.updateOne({ _id: row._id, revokedAt: null }, { $set: { revokedAt: t, revokedReason: 'ACCOUNT_STATE' } });
      throw unauthenticated();
    }
    const accessToken = randomToken();
    const newRefresh = randomToken(48);
    const idleExpiresAt = new Date(Math.min(plus(t, s.customerIdleSeconds).getTime(), row.absoluteExpiresAt.getTime()));
    // Conditional on the old hash: two simultaneous refreshes cannot both win.
    const res = await sessions.updateOne(
      { _id: row._id, refreshHash: hash, revokedAt: null },
      {
        $set: {
          accessHash: sha256Hex(accessToken),
          accessExpiresAt: plus(t, s.accessTokenSeconds),
          refreshHash: sha256Hex(newRefresh),
          previousRefreshHash: hash,
          idleExpiresAt,
          lastSeenAt: t,
        },
      },
    );
    if (res.modifiedCount !== 1) throw unauthenticated();
    return sessionResource(user, { accessToken, refreshToken: newRefresh, expiresInSeconds: s.accessTokenSeconds });
  }

  // ---- management --------------------------------------------------------------------------------------------
  // Password check shared by sign-in and the first step of the MFA flow. Returns the user or throws the one generic 401.
  async function checkManagementPassword({ email, password }) {
    const emailKey = uniquenessKeys.emailKey(email);
    const user = emailKey ? await users.findOne({ emailKey, principalType: 'MANAGEMENT' }) : null;
    if (!user || !user.passwordHash) {
      await dummyVerify(password);
      throw invalidCredentials();
    }
    if (isLocked(user)) {
      await dummyVerify(password);
      throw invalidCredentials();
    }
    if (!(await verifyPassword(user.passwordHash, password))) {
      await recordFailure(user);
      await auditAuth(user, 'auth.admin.login.failed');
      throw invalidCredentials();
    }
    if (user.accountStatus !== 'ACTIVE') throw invalidCredentials();
    return user;
  }

  async function auditAuth(user, action, extra = {}) {
    try {
      await appendAuditEvent(
        db,
        {
          actorUserId: String(user._id),
          actorRole: user.managementRole ?? (user.principalType === 'CUSTOMER' ? 'CUSTOMER' : 'UNKNOWN'),
          actorName: user.fullName ?? null,
          action,
          module: 'auth',
          targetType: 'user',
          targetId: String(user._id),
          requestId: extra.requestId ?? 'n/a',
          ip: extra.ip ?? null,
          after: extra.after ?? null,
        },
        { clock },
      );
    } catch (err) {
      log('error', { event: 'audit.failed', action, ...describeError(err) });
    }
  }

  // ---- resolving a bearer token or admin cookie into a principal ---------------------------------------------
  async function resolveAccess(token) {
    const t = now();
    const row = await sessions.findOne({ accessHash: sha256Hex(token) });
    if (!row || row.revokedAt || row.accessExpiresAt <= t || row.idleExpiresAt <= t || row.absoluteExpiresAt <= t) return null;
    const user = await users.findOne({ _id: row.userId });
    if (!user || user.authVersion !== row.authVersion || ['DEACTIVATED', 'DELETED'].includes(user.accountStatus)) return null;
    if (row.channel === 'ADMIN_WEB' && t.getTime() - row.lastSeenAt.getTime() > 60 * SECOND) {
      const idleExpiresAt = new Date(Math.min(plus(t, s.managementIdleSeconds).getTime(), row.absoluteExpiresAt.getTime()));
      await sessions.updateOne({ _id: row._id }, { $set: { lastSeenAt: t, idleExpiresAt, accessExpiresAt: idleExpiresAt } });
      row.idleExpiresAt = idleExpiresAt;
    }
    const principal = principalFor(row, user);
    // Restrictions placed on this staff member apply at once, so they are read on every request (D-0268).
    if (principal.kind === 'management' && principal.role !== 'SUPER_ADMIN') {
      const restricted = await db.collection(USER_RESTRICTIONS).findOne({ _id: user._id });
      principal.denies = authz.deniesFor(restricted?.restrictions);
    }
    // A Marketing user's scope is their PIN assignment as it stands NOW (read on every request, so a change applies at once).
    if (principal.kind === 'management' && principal.role === 'MARKETING') {
      const assignment = await pinAssignmentsCol.findOne({ marketingUserId: user._id });
      principal.assignedPins = pinAssignmentRules.effectivePins(assignment, t);
    }
    return { session: row, user, principal };
  }

  function principalFor(row, user) {
    if (user.principalType === 'CUSTOMER') return { kind: 'customer', id: String(user._id), status: user.accountStatus };
    return {
      kind: 'management',
      id: String(user._id),
      role: user.managementRole,
      status: user.accountStatus === 'ACTIVE' ? 'active' : 'inactive',
      mfaRequired: user.mfaRequired === true,
      mfaVerified: row.mfaVerifiedAt instanceof Date,
      recentAuthAt: row.recentAuthAt.getTime(),
      // Extra per-user grants are not built (D-0268): nobody has more than their role. Restrictions are added by resolveAccess.
      grants: [],
      denies: [],
    };
  }

  async function revoke(sessionId, reason) {
    await sessions.updateOne({ _id: sessionId, revokedAt: null }, { $set: { revokedAt: now(), revokedReason: reason } });
  }
  async function revokeAll(userId, reason) {
    const r = await sessions.updateMany({ userId, revokedAt: null }, { $set: { revokedAt: now(), revokedReason: reason } });
    return r.modifiedCount;
  }
  // Raising authVersion kills every existing session at its next use (password reset, deactivation, role change).
  async function bumpAuthVersion(userId) {
    await users.updateOne({ _id: userId }, { $inc: { authVersion: 1 }, $set: { updatedAt: now() } });
    await revokeAll(userId, 'AUTH_VERSION');
  }

  return Object.freeze({
    loginCustomer,
    refresh,
    checkManagementPassword,
    createSession,
    sessionResource,
    resolveAccess,
    principalFor,
    revoke,
    revokeAll,
    bumpAuthVersion,
    clearFailures,
    recordFailure,
    isLocked,
    auditAuth,
    hashPassword,
  });
}
