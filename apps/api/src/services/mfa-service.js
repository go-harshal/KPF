// Management MFA: TOTP enrolment and confirmation, recovery codes, the sign-in challenge and re-authentication (step-up).
// Decisions (owner 2026-12-08 18:25 IST, "the recommended"; D-0005, D-0021, D-0092):
//  - TOTP, 6 digits, 30 s steps, one step of drift either side; a code cannot be used twice (lastAcceptedStep, updated atomically);
//  - the seed is stored sealed (AES-256-GCM); the 10 recovery codes are shown once and stored as Argon2id hashes;
//  - Super Admin and General Manager must use MFA (PRD 7.2); a session of theirs without it can only enrol and confirm;
//  - a wrong code counts as a failed sign-in and feeds the account lockout;
//  - there is no self-service reset of MFA: a lost authenticator needs the recovery process the owner names (OPEN-18).
import crypto from 'node:crypto';
import { ObjectId } from 'mongodb';
import { ApiError, totp as totpLib } from '@kpf/shared';
import { seal, unseal } from '../security/seal.js';
import { hashPassword, verifyPassword } from '../security/passwords.js';
import { sha256Hex } from '../security/tokens.js';

const SECOND = 1000;
const ENROLMENT_SECONDS = 900;
const MAX_CHALLENGE_ATTEMPTS = 5;
const RECOVERY_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const RECOVERY_COUNT = 10;
const MFA_ROLES = ['SUPER_ADMIN', 'GENERAL_MANAGER'];

export const mfaInvalid = () => new ApiError(401, 'MFA_CODE_INVALID', 'Code not accepted', 'The code is not valid or has expired.');

export function newRecoveryCode() {
  let raw = '';
  for (const b of crypto.randomBytes(10)) raw += RECOVERY_ALPHABET[b % RECOVERY_ALPHABET.length];
  return `${raw.slice(0, 5)}-${raw.slice(5)}`;
}
const normaliseRecovery = (c) => String(c).replace(/[\s-]/g, '').toUpperCase();

export function createMfaService({ db, config, clock = () => new Date(), auth }) {
  const users = db.collection('users');
  const factors = db.collection('mfaFactors');
  const recovery = db.collection('mfaRecoveryCodes');
  const challenges = db.collection('mfaChallenges');
  const sessions = db.collection('authSessions');
  const now = () => clock();
  const plus = (d, sec) => new Date(d.getTime() + sec * SECOND);
  const mfaNeeded = (user) => user.mfaRequired === true || MFA_ROLES.includes(user.managementRole);
  const seedAad = (userId) => `mfa:${userId}`;

  async function enrol(user) {
    const active = await factors.findOne({ userId: user._id, status: 'ACTIVE' });
    if (active)
      throw new ApiError(
        409,
        'MFA_ALREADY_ENROLLED',
        'Already enrolled',
        'MFA is already set up. Ask for a reset through the documented recovery process.',
      );
    const secret = totpLib.generateSecret();
    const t = now();
    // One pending factor per user: a repeated enrolment replaces the unconfirmed seed.
    const doc = await factors.findOneAndUpdate(
      { userId: user._id },
      {
        $set: {
          type: 'TOTP',
          status: 'PENDING',
          secretSealed: seal(config.mfaEncryptionKey, secret, seedAad(user._id)),
          lastAcceptedStep: -1,
          createdAt: t,
          confirmedAt: null,
        },
      },
      { upsert: true, returnDocument: 'after' },
    );
    return {
      challengeId: String(doc._id),
      methods: ['TOTP'],
      expiresAt: plus(t, ENROLMENT_SECONDS).toISOString(),
      provisioning: { secret, otpauthUri: totpLib.otpauthUri({ secret, account: user.email, issuer: config.mfaIssuer }) },
    };
  }

  async function confirm(user, session, { challengeId, code }) {
    const t = now();
    let id;
    try {
      id = new ObjectId(challengeId);
    } catch {
      throw mfaInvalid();
    }
    const factor = await factors.findOne({ _id: id, userId: user._id, status: 'PENDING' });
    if (!factor || factor.createdAt.getTime() + ENROLMENT_SECONDS * SECOND < t.getTime()) throw mfaInvalid();
    const secret = unseal(config.mfaEncryptionKey, factor.secretSealed, seedAad(user._id));
    const v = totpLib.verifyTotp(secret, code, { nowMs: t.getTime(), lastAcceptedStep: -1 });
    if (!v.ok) {
      await auth.recordFailure(user);
      throw mfaInvalid();
    }
    const res = await factors.updateOne(
      { _id: id, status: 'PENDING' },
      { $set: { status: 'ACTIVE', confirmedAt: t, lastAcceptedStep: v.step } },
    );
    if (res.modifiedCount !== 1) throw mfaInvalid();
    const codes = Array.from({ length: RECOVERY_COUNT }, newRecoveryCode);
    await recovery.deleteMany({ userId: user._id });
    await recovery.insertMany(
      await Promise.all(
        codes.map(async (c) => ({ userId: user._id, codeHash: await hashPassword(normaliseRecovery(c)), usedAt: null, createdAt: t })),
      ),
    );
    await sessions.updateOne({ _id: session._id }, { $set: { mfaVerifiedAt: t, recentAuthAt: t, activationOnly: false } });
    await auth.clearFailures(user);
    await auth.auditAuth(user, 'auth.admin.mfa.enrolled');
    // Shown once. Only hashes are kept.
    return { challengeId: String(id), methods: ['TOTP'], expiresAt: t.toISOString(), recoveryCodes: codes };
  }

  // True when `code` is a valid TOTP or an unused recovery code for this user. A TOTP step is accepted once.
  async function verifyForUser(user, code) {
    if (typeof code !== 'string') return false;
    const factor = await factors.findOne({ userId: user._id, status: 'ACTIVE' });
    if (!factor) return false;
    if (/^[0-9]{6}$/.test(code)) {
      const secret = unseal(config.mfaEncryptionKey, factor.secretSealed, seedAad(user._id));
      const v = totpLib.verifyTotp(secret, code, { nowMs: now().getTime(), lastAcceptedStep: factor.lastAcceptedStep });
      if (!v.ok) return false;
      // Conditional on the step still being newer than the stored one: two requests with the same code cannot both pass.
      const res = await factors.updateOne({ _id: factor._id, lastAcceptedStep: { $lt: v.step } }, { $set: { lastAcceptedStep: v.step } });
      return res.modifiedCount === 1;
    }
    const wanted = normaliseRecovery(code);
    if (!/^[A-Z2-9]{10}$/.test(wanted)) return false;
    for (const row of await recovery.find({ userId: user._id, usedAt: null }).toArray()) {
      if (await verifyPassword(row.codeHash, wanted)) {
        const res = await recovery.updateOne({ _id: row._id, usedAt: null }, { $set: { usedAt: now() } });
        if (res.modifiedCount === 1) await auth.auditAuth(user, 'auth.admin.recovery_code.used');
        return res.modifiedCount === 1;
      }
    }
    return false;
  }

  async function loginAdmin({ email, password, deviceName, totpCode }, meta = {}) {
    const user = await auth.checkManagementPassword({ email, password });
    const factor = await factors.findOne({ userId: user._id, status: 'ACTIVE' });
    if (factor) {
      if (totpCode === undefined) {
        const t = now();
        const ins = await challenges.insertOne({
          userId: user._id,
          deviceName: deviceName ?? null,
          expiresAt: plus(t, config.sessions.mfaChallengeSeconds),
          attempts: 0,
          usedAt: null,
          createdAt: t,
        });
        return {
          resultType: 'MFA_CHALLENGE',
          challenge: {
            challengeId: String(ins.insertedId),
            methods: ['TOTP'],
            expiresAt: plus(t, config.sessions.mfaChallengeSeconds).toISOString(),
          },
        };
      }
      if (!(await verifyForUser(user, totpCode))) {
        await auth.recordFailure(user);
        await auth.auditAuth(user, 'auth.admin.login.failed', meta);
        throw mfaInvalid();
      }
      return finishLogin(user, deviceName, meta);
    }
    await auth.clearFailures(user);
    if (mfaNeeded(user)) {
      // Not enrolled yet: a session that can do nothing but enrol and confirm.
      const created = await auth.createSession(user, { channel: 'ADMIN_WEB', deviceName, mfaVerified: false, activationOnly: true });
      await auth.auditAuth(user, 'auth.admin.login.activation_only', meta);
      return {
        resultType: 'AUTHENTICATED',
        session: auth.sessionResource(user, created, { mfaRequired: true, activationOnly: true }),
        sessionId: created.sessionId,
      };
    }
    const created = await auth.createSession(user, { channel: 'ADMIN_WEB', deviceName, mfaVerified: false, activationOnly: false });
    await auth.auditAuth(user, 'auth.admin.login', meta);
    return { resultType: 'AUTHENTICATED', session: auth.sessionResource(user, created), sessionId: created.sessionId };
  }

  async function finishLogin(user, deviceName, meta) {
    await auth.clearFailures(user);
    const created = await auth.createSession(user, { channel: 'ADMIN_WEB', deviceName, mfaVerified: true });
    await auth.auditAuth(user, 'auth.admin.login', meta);
    return { resultType: 'AUTHENTICATED', session: auth.sessionResource(user, created), sessionId: created.sessionId };
  }

  // No session yet: finish a sign-in that stopped at MFA_CHALLENGE.
  async function completeChallenge({ challengeId, code }, meta = {}) {
    let id;
    try {
      id = new ObjectId(challengeId);
    } catch {
      throw mfaInvalid();
    }
    const t = now();
    // Count the attempt first and atomically, so parallel guesses cannot exceed the limit.
    const ch = await challenges.findOneAndUpdate(
      { _id: id, usedAt: null, expiresAt: { $gt: t }, attempts: { $lt: MAX_CHALLENGE_ATTEMPTS } },
      { $inc: { attempts: 1 } },
      { returnDocument: 'after' },
    );
    if (!ch) throw mfaInvalid();
    const user = await users.findOne({ _id: ch.userId });
    if (!user || user.accountStatus !== 'ACTIVE' || auth.isLocked(user)) throw mfaInvalid();
    if (!(await verifyForUser(user, code))) {
      await auth.recordFailure(user);
      await auth.auditAuth(user, 'auth.admin.login.failed', meta);
      throw mfaInvalid();
    }
    const used = await challenges.updateOne({ _id: id, usedAt: null }, { $set: { usedAt: now() } });
    if (used.modifiedCount !== 1) throw mfaInvalid();
    return finishLogin(user, ch.deviceName, meta);
  }

  // A signed-in session proves itself again: refreshes recentAuthAt (the re-authentication window of PRD 7.2).
  async function stepUp(user, session, { code }, meta = {}) {
    if (!(await verifyForUser(user, code))) {
      await auth.recordFailure(user);
      await auth.auditAuth(user, 'auth.admin.stepup.failed', meta);
      throw mfaInvalid();
    }
    const t = now();
    await sessions.updateOne({ _id: session._id, revokedAt: null }, { $set: { recentAuthAt: t, mfaVerifiedAt: t } });
    await auth.auditAuth(user, 'auth.admin.stepup', meta);
    return { challengeId: String(session._id), methods: ['TOTP'], expiresAt: t.toISOString() };
  }

  return Object.freeze({ enrol, confirm, verifyForUser, loginAdmin, completeChallenge, stepUp, mfaNeeded, sha256Hex });
}
