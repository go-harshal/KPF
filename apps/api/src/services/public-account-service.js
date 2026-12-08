// The five public account routes: register, verify, resend, forgot, reset (PRD 7.4, D-0080, D-0082).
// Every one answers the same whether or not an account exists; the only failure is "link not valid" for verify and reset.
// Rules applied here:
//  - a registration with an email or main mobile already in use creates no account; the address entered gets a notice (D-0084);
//    the alternate mobile is never compared (D-0087);
//  - the registration does the same password-hashing work whether or not the account exists, to narrow the timing difference
//    (SEC-044 residual: database work still differs slightly);
//  - tokens are random, stored as hashes, single use, expiring (lifetimes are owner-accepted settings);
//  - a password reset signs the person out everywhere (authVersion rises) and clears any lockout;
//  - only CUSTOMER accounts use the reset email; management password recovery is the documented admin process, not this route.
import { ApiError, passwordPolicy, publicRoutes, uniquenessKeys } from '@kpf/shared';
import { hashPassword } from '../security/passwords.js';
import { randomToken, sha256Hex } from '../security/tokens.js';

const MINUTE = 60 * 1000;
const RESET_STATUSES = ['PENDING_APPROVAL', 'ACTIVE', 'REJECTED', 'SUSPENDED'];

export function createPublicAccountService({ db, config, clock = () => new Date(), outbox, auth, geography }) {
  const users = db.collection('users');
  const verifyTokens = db.collection('emailVerificationTokens');
  const resetTokens = db.collection('passwordResetTokens');
  const now = () => clock();

  async function issueToken(coll, userId, ttlMinutes) {
    const token = randomToken(32);
    const t = now();
    const expiresAt = new Date(t.getTime() + ttlMinutes * MINUTE);
    await coll.insertOne({
      userId,
      tokenHash: sha256Hex(token),
      expiresAt,
      usedAt: null,
      createdAt: t,
      purgeAt: new Date(expiresAt.getTime() + 7 * 86400000),
    });
    return token;
  }
  // Render-time text depends on the locale, so the stored payload keeps the number and the worker formats it.
  const linkPayload = (path, token, minutes) => ({
    link: `${config.publicWebBaseUrl}/${path}?token=${encodeURIComponent(token)}`,
    expiresMinutes: minutes,
  });

  async function register(body) {
    const emailKey = uniquenessKeys.emailKey(body.email);
    const mobileKey = uniquenessKeys.mobileKey(body.mobile);
    if (!emailKey || !mobileKey)
      throw new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The email address or mobile number is not valid.');
    const pw = passwordPolicy.checkPassword(body.password, { email: emailKey, mobileKey, fullName: body.fullName });
    if (!pw.ok)
      throw new ApiError(
        422,
        'PASSWORD_REJECTED',
        'Password not accepted',
        `Choose a longer, less common password (${pw.problems.join(', ')}).`,
      );
    if (!(await geography.isServiceablePin(body.address.pinCodeId)))
      throw new ApiError(422, 'PIN_NOT_SERVICEABLE', 'PIN code not served', 'We do not serve this PIN code yet.');
    const language = body.consent.language;
    const passwordHash = await hashPassword(body.password); // same work on both paths below
    const existing = await users.findOne({ $or: [{ emailKey }, { mobileKey }] }, { projection: { _id: 1 } });
    if (existing) {
      await outbox.enqueue({ to: body.email.trim(), template: 'details_in_use', locale: language });
      return;
    }
    const t = now();
    // Only the contract's profile fields are kept, by name. The password and the contact details used for sign-in are stored separately.
    const profile = Object.fromEntries(
      ['businessName', 'customerTypesRequested', 'address', 'alternateMobile', 'gstin', 'profileImageAssetId', 'additionalInformation']
        .filter((k) => body[k] !== undefined)
        .map((k) => [k, body[k]]),
    );
    const { consent, fullName } = body;
    const doc = {
      principalType: 'CUSTOMER',
      fullName,
      email: body.email.trim(),
      emailKey,
      emailVerifiedAt: null,
      mobile: uniquenessKeys.mobileStorage(body.mobile),
      mobileKey,
      passwordHash,
      managementRole: null,
      accountStatus: 'PENDING_EMAIL_VERIFICATION',
      failedLoginCount: 0,
      lockedUntil: null,
      lastLoginAt: null,
      authVersion: 1,
      mfaRequired: false,
      language,
      // Held here until the approval workflow creates customerProfiles, customerAddresses and consentRecords (Phase 4). Removed with the account by the purge job.
      pendingRegistration: { ...profile, consent: { ...consent, acceptedAt: t } },
      createdAt: t,
      updatedAt: t,
    };
    let inserted;
    try {
      inserted = await users.insertOne(doc);
    } catch (err) {
      if (err?.code === 11000) {
        // Two registrations raced and the unique index decided: the loser is treated as "already registered".
        await outbox.enqueue({ to: body.email.trim(), template: 'details_in_use', locale: language });
        return;
      }
      throw err;
    }
    const token = await issueToken(verifyTokens, inserted.insertedId, config.emailVerificationTtlMinutes);
    await outbox.enqueue({
      to: doc.email,
      template: 'verify_email',
      locale: language,
      payload: linkPayload('verify-email', token, config.emailVerificationTtlMinutes),
    });
  }

  async function verifyEmail({ token }, operationId) {
    const t = now();
    const tok = await verifyTokens.findOneAndUpdate(
      { tokenHash: sha256Hex(token), usedAt: null, expiresAt: { $gt: t } },
      { $set: { usedAt: t } },
    );
    if (!tok) throw linkInvalid(operationId);
    const user = await users.findOneAndUpdate(
      { _id: tok.userId, principalType: 'CUSTOMER', accountStatus: 'PENDING_EMAIL_VERIFICATION' },
      { $set: { accountStatus: 'PENDING_APPROVAL', emailVerifiedAt: t, updatedAt: t } },
    );
    if (!user) throw linkInvalid(operationId);
  }

  async function resend({ email }) {
    const emailKey = uniquenessKeys.emailKey(email);
    const user = emailKey
      ? await users.findOne({ emailKey, principalType: 'CUSTOMER', accountStatus: 'PENDING_EMAIL_VERIFICATION' })
      : null;
    if (!user) return;
    const t = now();
    await verifyTokens.updateMany({ userId: user._id, usedAt: null }, { $set: { usedAt: t } }); // older links stop working
    const token = await issueToken(verifyTokens, user._id, config.emailVerificationTtlMinutes);
    await outbox.enqueue({
      to: user.email,
      template: 'verify_email',
      locale: user.language,
      payload: linkPayload('verify-email', token, config.emailVerificationTtlMinutes),
    });
  }

  async function forgot({ email }) {
    const emailKey = uniquenessKeys.emailKey(email);
    const user = emailKey ? await users.findOne({ emailKey, principalType: 'CUSTOMER', accountStatus: { $in: RESET_STATUSES } }) : null;
    if (!user) return;
    const t = now();
    await resetTokens.updateMany({ userId: user._id, usedAt: null }, { $set: { usedAt: t } });
    const token = await issueToken(resetTokens, user._id, config.passwordResetTtlMinutes);
    await outbox.enqueue({
      to: user.email,
      template: 'password_reset',
      locale: user.language,
      payload: linkPayload('reset-password', token, config.passwordResetTtlMinutes),
    });
  }

  async function reset({ token, newPassword }, operationId) {
    // A weak password is refused before the link is used up; it says nothing about the link.
    const pw = passwordPolicy.checkPassword(newPassword);
    if (!pw.ok)
      throw new ApiError(
        422,
        'PASSWORD_REJECTED',
        'Password not accepted',
        `Choose a longer, less common password (${pw.problems.join(', ')}).`,
      );
    const t = now();
    const tok = await resetTokens.findOneAndUpdate(
      { tokenHash: sha256Hex(token), usedAt: null, expiresAt: { $gt: t } },
      { $set: { usedAt: t } },
    );
    if (!tok) throw linkInvalid(operationId);
    const user = await users.findOne({ _id: tok.userId, principalType: 'CUSTOMER', accountStatus: { $in: RESET_STATUSES } });
    if (!user) throw linkInvalid(operationId);
    const again = passwordPolicy.checkPassword(newPassword, { email: user.emailKey, mobileKey: user.mobileKey, fullName: user.fullName });
    if (!again.ok) {
      // Give the link back: the person has not changed anything yet.
      await resetTokens.updateOne({ _id: tok._id }, { $set: { usedAt: null } });
      throw new ApiError(
        422,
        'PASSWORD_REJECTED',
        'Password not accepted',
        `Choose a longer, less common password (${again.problems.join(', ')}).`,
      );
    }
    await users.updateOne(
      { _id: user._id },
      { $set: { passwordHash: await hashPassword(newPassword), failedLoginCount: 0, lockedUntil: null, updatedAt: t } },
    );
    await resetTokens.updateMany({ userId: user._id, usedAt: null }, { $set: { usedAt: t } });
    await auth.bumpAuthVersion(user._id); // signs the person out of every device
  }

  return Object.freeze({ register, verifyEmail, resend, forgot, reset });
}

function linkInvalid(operationId) {
  const f = publicRoutes.publicFailure(operationId);
  return new ApiError(f.status, f.code, f.title);
}
