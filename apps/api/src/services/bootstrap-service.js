// The one Super Admin account. Created by an operator, claimed once by the person, never with a standing password.
// Flow (CLAUDE.md: "one-time, expiring activation claim and require management MFA before privileged use"):
//  1. an operator with database access runs scripts/create-bootstrap-claim.js, which stores the HASH of a random setup token,
//     bound to the owner-named email address, with a short expiry, and prints the token once;
//  2. the operator hands the token to the Super Admin out of band;
//  3. POST /auth/admin/bootstrap/claim with the email, the token and a new password creates the account and an activation-only
//     session, which can do nothing except enrol MFA;
//  4. the unique partial index allows only one SUPER_ADMIN ever; a second claim fails even with a valid token.
import { ApiError, passwordPolicy, uniquenessKeys } from '@kpf/shared';
import { hashPassword } from '../security/passwords.js';
import { randomToken, sha256Hex } from '../security/tokens.js';
import { toUserResource } from './auth-service.js';
import { createBreachCheck } from '../security/breach-check.js';

const SECOND = 1000;
export const claimInvalid = () =>
  new ApiError(401, 'BOOTSTRAP_CLAIM_INVALID', 'Claim not accepted', 'The setup token is not valid, has expired, or was already used.');

export async function createBootstrapClaim({ db, config, email, fullName, clock = () => new Date() }) {
  const emailKey = uniquenessKeys.emailKey(email);
  if (!emailKey) throw new TypeError('a valid email address is required');
  if (typeof fullName !== 'string' || fullName.trim().length < 2) throw new TypeError('the Super Admin full name is required');
  if (await db.collection('users').findOne({ managementRole: 'SUPER_ADMIN' })) throw new Error('a Super Admin account already exists');
  const token = randomToken(32);
  const t = clock();
  await db.collection('activationClaims').insertOne({
    tokenHash: sha256Hex(token),
    emailKey,
    fullName: fullName.trim(),
    expiresAt: new Date(t.getTime() + config.sessions.bootstrapClaimSeconds * SECOND),
    usedAt: null,
    createdAt: t,
  });
  return { token, expiresAt: new Date(t.getTime() + config.sessions.bootstrapClaimSeconds * SECOND) };
}

export function createBootstrapService({ breachCheck = createBreachCheck(), db, clock = () => new Date(), auth }) {
  const claims = db.collection('activationClaims');
  const users = db.collection('users');

  async function claim({ email, setupToken, newPassword, deviceName }) {
    const t = clock();
    const emailKey = uniquenessKeys.emailKey(email);
    const checked = passwordPolicy.checkPassword(newPassword, { minLength: passwordPolicy.PASSWORD_MIN_SUPER_ADMIN, email });
    // A weak password is refused before the claim is used up, so a typing mistake does not burn the one-time token. It says
    // nothing about the token, so it gives nobody without the token any information.
    if (!checked.ok)
      throw new ApiError(
        422,
        'PASSWORD_REJECTED',
        'Password not accepted',
        `Choose a longer, less common password (${checked.problems.join(', ')}).`,
      );
    await breachCheck.assertNotBreached(newPassword);
    // One answer for every claim problem, so the response does not say which part was wrong.
    // Mark the claim used first, atomically: a second request with the same token finds nothing.
    const row = emailKey
      ? await claims.findOneAndUpdate(
          // A staff invitation or reset link (a purpose of STAFF_INVITE or STAFF_RESET) is never accepted here: this claim creates the Super Admin account.
          {
            tokenHash: sha256Hex(setupToken),
            emailKey,
            usedAt: null,
            expiresAt: { $gt: t },
            purpose: { $nin: ['STAFF_INVITE', 'STAFF_RESET'] },
          },
          { $set: { usedAt: t } },
          { returnDocument: 'after' },
        )
      : null;
    if (!row) throw claimInvalid();
    const doc = {
      principalType: 'MANAGEMENT',
      fullName: row.fullName,
      email: emailKey,
      emailKey,
      emailVerifiedAt: t,
      passwordHash: await hashPassword(newPassword),
      managementRole: 'SUPER_ADMIN',
      accountStatus: 'ACTIVE',
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: t,
      authVersion: 1,
      mfaRequired: true,
      createdAt: t,
      updatedAt: t,
    };
    try {
      const ins = await users.insertOne(doc);
      doc._id = ins.insertedId;
    } catch (err) {
      if (err?.code === 11000) {
        // The email is already in use or a Super Admin already exists; the claim stays consumed.
        throw claimInvalid();
      }
      throw err;
    }
    const created = await auth.createSession(doc, { channel: 'ADMIN_WEB', deviceName, mfaVerified: false, activationOnly: true });
    await auth.auditAuth(doc, 'auth.admin.bootstrap.claimed');
    return {
      session: auth.sessionResource(doc, created, { mfaRequired: true, activationOnly: true }),
      sessionId: created.sessionId,
      user: toUserResource(doc),
    };
  }

  return Object.freeze({ claim });
}
