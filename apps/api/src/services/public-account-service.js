// The five public account routes: register, verify, resend, forgot, reset (PRD 7.4, D-0080, D-0082).
// Every one answers the same whether or not an account exists; the only failure is "link not valid" for verify and reset.
// Rules applied here:
//  - a registration with an email or main mobile already in use creates no account; the address entered gets a notice (D-0084);
//    the alternate mobile is never compared (D-0087);
//  - the registration does the same password-hashing work whether or not the account exists, to narrow the timing difference
//    (SEC-044 residual: database work still differs slightly);
//  - tokens are random, stored as hashes, single use, expiring (lifetimes are owner-accepted settings);
//  - using the verification link creates the customer profile, address and consent record and moves the account to PENDING_APPROVAL in one
//    transaction with its audit event (D-0104); the registration answers are kept on the account until then;
//  - a password reset signs the person out everywhere (authVersion rises) and clears any lockout;
//  - only CUSTOMER accounts use the reset email; management password recovery is the documented admin process, not this route.
import { ApiError, passwordPolicy, publicRoutes, uniquenessKeys } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { runInTransaction } from '../db/transaction.js';
import { hashPassword } from '../security/passwords.js';
import { randomToken, sha256Hex } from '../security/tokens.js';
import { buildCustomerRecords, insertCustomerRecords } from './customer-records.js';
import { createBreachCheck } from '../security/breach-check.js';

const MINUTE = 60 * 1000;
const RESET_STATUSES = ['PENDING_APPROVAL', 'ACTIVE', 'REJECTED', 'SUSPENDED'];
import { photoRefused } from './profile-photo.js';

export function createPublicAccountService({
  breachCheck = createBreachCheck(),
  client,
  db,
  config,
  clock = () => new Date(),
  outbox,
  auth,
  geography,
}) {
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
    link: `${config.publicWebBaseUrl}/account/${path}#token=${encodeURIComponent(token)}`,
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
    await breachCheck.assertNotBreached(body.password);
    const placeCopies = await geography.resolveServiceableAddress(body.address);
    if (placeCopies === null) throw new ApiError(422, 'PIN_NOT_SERVICEABLE', 'PIN code not served', 'We do not serve this PIN code yet.');
    // Nobody who is not signed in has uploaded a file, so any id given here belongs to someone else or to nothing (SEC-063).
    if (body.profileImageAssetId) throw photoRefused();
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
      ['businessName', 'customerTypesRequested', 'address', 'alternateMobile', 'gstin', 'additionalInformation']
        .filter((k) => body[k] !== undefined)
        .map((k) => [k, body[k]]),
    );
    // The address keeps its own copy of the PIN code and the English place names, taken now (Blueprint 5.3.4).
    profile.address = { ...body.address, ...placeCopies };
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
      // Held here until the email-verification link creates customerProfiles, customerAddresses and consentRecords (db/customers.js).
      // An account that is never verified keeps this and is removed with it by the purge job.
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

  async function verifyEmail({ token }, operationId, { requestId = 'verify-email', ip = null } = {}) {
    const t = now();
    // The link, the account change, the three customer documents and the audit event commit together or not at all. A link that
    // cannot be used (unknown, used, expired, account in another state) answers the same single refusal.
    const done = await runInTransaction(client, async (session) => {
      const tok = await verifyTokens.findOneAndUpdate(
        { tokenHash: sha256Hex(token), usedAt: null, expiresAt: { $gt: t } },
        { $set: { usedAt: t } },
        { session },
      );
      if (!tok) return false;
      const user = await users.findOne(
        { _id: tok.userId, principalType: 'CUSTOMER', accountStatus: 'PENDING_EMAIL_VERIFICATION' },
        { session },
      );
      if (!user || !user.pendingRegistration) return false;
      const reg = user.pendingRegistration;
      await insertCustomerRecords(
        db,
        session,
        buildCustomerRecords({ user, source: 'SELF_REGISTRATION', profile: reg, address: reg.address, consent: reg.consent, at: t }),
      );
      await users.updateOne(
        { _id: user._id },
        { $set: { accountStatus: 'PENDING_APPROVAL', emailVerifiedAt: t, updatedAt: t }, $unset: { pendingRegistration: '' } },
        { session },
      );
      await appendAuditEvent(
        db,
        {
          actorUserId: String(user._id),
          actorRole: 'CUSTOMER',
          actorName: user.fullName,
          action: 'onboarding.submit',
          module: 'onboarding',
          targetType: 'customer',
          targetId: String(user._id),
          before: { accountStatus: 'PENDING_EMAIL_VERIFICATION' },
          after: { accountStatus: 'PENDING_APPROVAL', source: 'SELF_REGISTRATION', requestedCustomerTypes: reg.customerTypesRequested },
          ip,
          requestId,
          reason: null,
        },
        { session, clock },
      );
      return true;
    });
    if (!done) throw linkInvalid(operationId);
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
    await breachCheck.assertNotBreached(newPassword);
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
