// Marketing-assisted hand-off (PRD 7.3, D-0107): the single-use link, the customer's short session, their corrections, their email
// confirmation and their submission. The staff side (issue, state, revoke) is decided by the authorisation step before it runs; the
// customer side is decided by the session this file resolves (a `handoff` principal bound to ONE draft).
//
//  - Secrets (the link token, the session token, the email-link token) are random, shown once and stored only as SHA-256 hashes.
//  - The link is redeemed with ONE atomic conditional update, so two redemptions of the same link cannot both win.
//  - Every way a link or email link can be unusable (unknown, used, expired, revoked, replaced) answers the same 410, so the answer
//    does not say which one it was.
//  - While a link is waiting or a session is open, staff cannot change the draft (see draft-service); the customer can.
//  - Submitting sets the password the customer typed (never staff), records their consent, and moves the account to
//    PENDING_APPROVAL in one transaction with its audit event. The staff member who prepared the draft cannot approve it.
import { ObjectId } from 'mongodb';
import { ApiError, handoffRules as rules, passwordPolicy } from '@kpf/shared';
import { appendAuditEvent } from '../db/audit.js';
import { CUSTOMER_ADDRESSES, CUSTOMER_PROFILES, CONSENT_RECORDS } from '../db/customers.js';
import { ONBOARDING_HANDOFFS } from '../db/onboarding-handoffs.js';
import { runInTransaction } from '../db/transaction.js';
import { updateVersioned } from '../db/version.js';
import { hashPassword } from '../security/passwords.js';
import { randomToken, sha256Hex } from '../security/tokens.js';
import { buildConsentRecord } from './customer-records.js';
import { toOnboardingResource } from './onboarding-service.js';
import { createBreachCheck } from '../security/breach-check.js';

const HEX24 = /^[0-9a-f]{24}$/i;
const objectIdOf = (v) => (typeof v === 'string' && HEX24.test(v) ? new ObjectId(v) : null);
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const gone = () => new ApiError(410, 'HANDOFF_LINK_INVALID', 'Link not valid', 'This link has expired or has already been used.');
const sessionEnded = () =>
  new ApiError(401, 'HANDOFF_SESSION_ENDED', 'Session ended', 'This hand-off session has ended. Ask for a new link.');
const iso = (d) => (d ? d.toISOString() : undefined);
const present = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null));

export function createHandoffService({ breachCheck = createBreachCheck(), client, db, config, clock = () => new Date(), outbox, drafts }) {
  const users = db.collection('users');
  const profiles = db.collection(CUSTOMER_PROFILES);
  const addresses = db.collection(CUSTOMER_ADDRESSES);
  const consents = db.collection(CONSENT_RECORDS);
  const handoffs = db.collection(ONBOARDING_HANDOFFS);
  const now = () => clock();

  const customerActor = (user) => ({ id: user._id, role: 'CUSTOMER', fullName: user.fullName });
  const audit = (action, actor, userId, before, after, { ip, requestId, reason = null }) => ({
    actorUserId: String(actor.id),
    actorRole: actor.role,
    actorName: actor.fullName,
    action,
    module: 'onboarding',
    targetType: 'customer',
    targetId: String(userId),
    before,
    after,
    ip: ip ?? null,
    requestId,
    reason,
  });
  // The token is after "#" so a browser never sends it to a server: it stays out of proxy logs and Referer headers (D-0232).
  const linkTo = (path, token) => `${config.publicWebBaseUrl}/${path}#token=${encodeURIComponent(token)}`;

  // The draft as the contract's AddressInput + customer fields. A contact name or business name that is only the default (the
  // customer's own name or business name) is left out so it keeps following those when they are corrected.
  function bodyOf(user, profile, address) {
    const addr = present({
      stateId: String(address.stateId),
      districtId: String(address.districtId),
      talukaId: String(address.talukaId),
      villageCityId: String(address.villageCityId),
      pinCodeId: String(address.pinCodeId),
      addressLine1: address.addressLine1,
      addressLine2: address.addressLine2,
      landmark: address.landmark,
      businessName: address.businessName !== profile.businessName ? address.businessName : undefined,
      contactPerson: address.contactName !== profile.fullName ? address.contactName : undefined,
      contactMobile: address.contactMobile !== user.mobile ? address.contactMobile : undefined,
    });
    return present({
      fullName: profile.fullName,
      mobile: user.mobile,
      alternateMobile: profile.alternateMobile,
      email: user.email,
      businessName: profile.businessName,
      customerTypesRequested: [...profile.requestedCustomerTypes],
      address: addr,
      gstin: profile.gstin,
      profileImageAssetId: profile.profilePhotoAssetId,
      additionalInformation: profile.additionalInfo,
    });
  }

  async function draftResource(userId, handoff, session) {
    const user = await users.findOne({ _id: userId, principalType: 'CUSTOMER' }, { session });
    const profile = user ? await profiles.findOne({ userId }, { session }) : null;
    const address = profile ? await addresses.findOne({ customerUserId: userId, isDefault: true, isActive: true }, { session }) : null;
    if (!user || !profile || !address) throw sessionEnded();
    return {
      id: String(userId),
      status: 'DRAFT',
      version: profile.version,
      expiresAt: handoff.sessionExpiresAt.toISOString(),
      emailVerified: Boolean(user.emailVerifiedAt),
      ...bodyOf(user, profile, address),
    };
  }

  // One email link per address. The text is bilingual because the draft has no language until the customer submits.
  async function newEmailLink(handoffId, user, session) {
    const token = randomToken(32);
    const t = now();
    await handoffs.updateOne(
      { _id: handoffId },
      {
        $set: {
          emailVerify: { tokenHash: sha256Hex(token), expiresAt: rules.linkExpiry(t, rules.EMAIL_LINK_MINUTES), emailKey: user.emailKey },
        },
      },
      { session },
    );
    return { to: user.email, token };
  }
  const sendEmailLink = ({ to, token }) =>
    outbox.enqueue({
      to,
      template: 'handoff_verify_email',
      locale: 'en',
      payload: { link: linkTo('handoff/verify-email', token), expiresMinutes: rules.EMAIL_LINK_MINUTES },
    });

  async function stateOfDraft(draftId) {
    const userId = objectIdOf(draftId);
    const profile = userId ? await profiles.findOne({ userId }, { projection: { _id: 1 } }) : null;
    if (!profile) throw notFound();
    const doc = await handoffs.findOne({ draftUserId: userId });
    const t = now();
    return {
      draftId: String(userId),
      state: rules.stateOf(doc, t),
      ...(doc
        ? { issuedAt: iso(doc.issuedAt), expiresAt: iso(doc.expiresAt), redeemedAt: iso(doc.redeemedAt), revokedAt: iso(doc.revokedAt) }
        : {}),
    };
  }

  return Object.freeze({
    // ---- staff side -----------------------------------------------------------------------------------------------------
    stateOf: stateOfDraft,

    async issue({ draftId, body, actor, ip, requestId }) {
      const userId = objectIdOf(draftId);
      if (!userId) throw notFound();
      const checked = rules.checkIssue(body);
      if (!checked.ok)
        throw new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', {
          meta: { errors: [{ path: 'expiresInMinutes', message: checked.reason }] },
        });
      const token = randomToken(32);
      const t = now();
      const expiresAt = rules.linkExpiry(t, checked.minutes);
      try {
        await runInTransaction(client, async (session) => {
          const profile = await profiles.findOne({ userId }, { session });
          const user = profile ? await users.findOne({ _id: userId, principalType: 'CUSTOMER' }, { session }) : null;
          if (!profile || !user) throw notFound();
          if (profile.approval.status !== 'DRAFT' || user.accountStatus !== 'DRAFT')
            throw new ApiError(
              409,
              'DRAFT_NOT_EDITABLE',
              'Not a draft',
              'A hand-off can only be issued for a draft the customer has not submitted.',
            );
          const doc = await handoffs.findOne({ draftUserId: userId }, { session });
          const state = rules.stateOf(doc, t);
          if (!rules.canIssue(state))
            throw new ApiError(
              409,
              'HANDOFF_ACTIVE',
              'Hand-off already issued',
              'A hand-off is already waiting or open for this draft. Revoke it first.',
            );
          const secrets = {
            issuedBy: actor.id,
            issuedAt: t,
            expiresAt,
            tokenHash: sha256Hex(token),
            redeemedAt: null,
            sessionHash: null,
            sessionExpiresAt: null,
            revokedAt: null,
            revokedBy: null,
            revokeReason: null,
            emailVerify: null,
          };
          if (doc) await handoffs.updateOne({ _id: doc._id }, { $set: secrets, $inc: { issueCount: 1 } }, { session });
          else await handoffs.insertOne({ draftUserId: userId, submittedAt: null, issueCount: 1, ...secrets }, { session });
          await appendAuditEvent(
            db,
            audit(
              'onboarding.handoff.issue',
              actor,
              userId,
              { state },
              { state: rules.STATES.ACTIVE, expiresAt: expiresAt.toISOString() },
              { ip, requestId },
            ),
            { session, clock },
          );
        });
      } catch (err) {
        if (err?.code === 11000)
          throw new ApiError(
            409,
            'HANDOFF_ACTIVE',
            'Hand-off already issued',
            'A hand-off is already waiting or open for this draft. Revoke it first.',
          );
        throw err;
      }
      const url = linkTo('handoff', token);
      const doc = await handoffs.findOne({ draftUserId: userId }, { projection: { _id: 1 } });
      return { handoffId: String(doc._id), url, qrPayload: url, expiresAt: expiresAt.toISOString(), singleUse: true };
    },

    async revoke({ draftId, reason, actor, ip, requestId }) {
      const userId = objectIdOf(draftId);
      if (!userId) throw notFound();
      const t = now();
      await runInTransaction(client, async (session) => {
        const doc = await handoffs.findOne({ draftUserId: userId }, { session });
        const state = rules.stateOf(doc, t);
        if (!rules.canRevoke(state))
          throw new ApiError(409, 'HANDOFF_NOT_ACTIVE', 'Nothing to revoke', 'There is no waiting or open hand-off for this draft.');
        await handoffs.updateOne(
          { _id: doc._id },
          { $set: { revokedAt: t, revokedBy: actor.id, revokeReason: reason, tokenHash: null, sessionHash: null, emailVerify: null } },
          { session },
        );
        await appendAuditEvent(
          db,
          audit('onboarding.handoff.revoke', actor, userId, { state }, { state: rules.STATES.REVOKED }, { ip, requestId, reason }),
          { session, clock },
        );
      });
      return stateOfDraft(draftId);
    },

    // ---- customer side --------------------------------------------------------------------------------------------------
    // The link becomes a session. One atomic conditional update decides who wins when the link is used twice at once.
    async redeem({ token, ip, requestId }) {
      const t = now();
      const sessionToken = randomToken(32);
      const sessionExpiresAt = rules.sessionExpiry(t);
      let emailLink = null;
      const out = await runInTransaction(client, async (session) => {
        const doc = await handoffs.findOneAndUpdate(
          { tokenHash: sha256Hex(token), redeemedAt: null, revokedAt: null, submittedAt: null, expiresAt: { $gt: t } },
          { $set: { redeemedAt: t, sessionHash: sha256Hex(sessionToken), sessionExpiresAt, tokenHash: null } },
          { session, returnDocument: 'after' },
        );
        if (!doc) return null;
        const user = await users.findOne({ _id: doc.draftUserId, principalType: 'CUSTOMER', accountStatus: 'DRAFT' }, { session });
        if (!user) return null;
        if (!user.emailVerifiedAt) emailLink = await newEmailLink(doc._id, user, session);
        await appendAuditEvent(
          db,
          audit(
            'onboarding.handoff.redeem',
            customerActor(user),
            user._id,
            { state: rules.STATES.ACTIVE },
            { state: rules.STATES.REDEEMED },
            { ip, requestId },
          ),
          { session, clock },
        );
        return { handoff: doc, draft: await draftResource(doc.draftUserId, doc, session) };
      });
      if (!out) throw gone();
      if (emailLink) await sendEmailLink(emailLink);
      return { sessionToken, expiresAt: sessionExpiresAt.toISOString(), draft: out.draft };
    },

    // For the principal resolver. Answers the hand-off principal or null. The session must be the current one, unexpired, and its
    // hand-off neither revoked nor submitted.
    async resolveSession(token) {
      const t = now();
      const doc = await handoffs.findOne({
        sessionHash: sha256Hex(token),
        revokedAt: null,
        submittedAt: null,
        sessionExpiresAt: { $gt: t },
      });
      if (!doc) return null;
      return { principal: { kind: 'handoff', id: String(doc._id), draftId: String(doc.draftUserId), active: true }, session: doc };
    },

    async readDraft({ principal, handoff }) {
      return draftResource(objectIdOf(principal.draftId), handoff);
    },

    async patchDraft({ principal, handoff, body, ip, requestId }) {
      const userId = objectIdOf(principal.draftId);
      const user = await users.findOne({ _id: userId, principalType: 'CUSTOMER', accountStatus: 'DRAFT' });
      const profile = user ? await profiles.findOne({ userId }) : null;
      const address = profile ? await addresses.findOne({ customerUserId: userId, isDefault: true, isActive: true }) : null;
      if (!user || !profile || !address) throw sessionEnded();
      const { expectedVersion, ...patch } = body;
      const merged = rules.mergePatch(bodyOf(user, profile, address), patch);
      if (!merged.ok)
        throw new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', {
          meta: { errors: [{ path: 'body', message: merged.reason }] },
        });
      const result = await drafts.changeAsCustomer({
        userId,
        expected: expectedVersion,
        body: merged.body,
        auditActor: customerActor(user),
        // Checked in the same transaction as the change: a session revoked a moment ago cannot still write.
        guard: async (_p, _u, session) => {
          const live = await handoffs.findOne(
            { _id: handoff._id, revokedAt: null, submittedAt: null, sessionExpiresAt: { $gt: now() } },
            { session },
          );
          if (!live) throw sessionEnded();
        },
        ip,
        requestId,
      });
      if (result.emailChanged) {
        const fresh = await users.findOne({ _id: userId });
        await sendEmailLink(await newEmailLink(handoff._id, fresh));
      }
      return draftResource(userId, handoff);
    },

    async verifyEmail({ principal, handoff, token, ip, requestId }) {
      const userId = objectIdOf(principal.draftId);
      const t = now();
      const ok = await runInTransaction(client, async (session) => {
        const doc = await handoffs.findOne(
          { _id: handoff._id, revokedAt: null, submittedAt: null, sessionExpiresAt: { $gt: t } },
          { session },
        );
        if (!doc) throw sessionEnded();
        const user = await users.findOne({ _id: userId, principalType: 'CUSTOMER', accountStatus: 'DRAFT' }, { session });
        if (!user) throw sessionEnded();
        const link = doc.emailVerify;
        if (!link || link.tokenHash !== sha256Hex(token) || link.expiresAt <= t || link.emailKey !== user.emailKey) return false;
        await users.updateOne({ _id: userId }, { $set: { emailVerifiedAt: t, updatedAt: t } }, { session });
        await handoffs.updateOne({ _id: doc._id }, { $set: { emailVerify: null } }, { session });
        await appendAuditEvent(
          db,
          audit(
            'onboarding.handoff.email_verified',
            customerActor(user),
            userId,
            { emailVerified: false },
            { emailVerified: true },
            { ip, requestId },
          ),
          { session, clock },
        );
        return true;
      });
      if (!ok) throw new ApiError(410, 'HANDOFF_EMAIL_LINK_INVALID', 'Link not valid', 'This link has expired or has already been used.');
      return draftResource(userId, handoff);
    },

    async submit({ principal, handoff, body, ip, requestId }) {
      const userId = objectIdOf(principal.draftId);
      const first = await users.findOne({ _id: userId, principalType: 'CUSTOMER', accountStatus: 'DRAFT' });
      if (!first) throw sessionEnded();
      const mobileKey = first.mobileKey;
      const pw = passwordPolicy.checkPassword(body.password, { email: first.emailKey, mobileKey, fullName: first.fullName });
      if (!pw.ok)
        throw new ApiError(
          422,
          'PASSWORD_REJECTED',
          'Password not accepted',
          `Choose a longer, less common password (${pw.problems.join(', ')}).`,
        );
      await breachCheck.assertNotBreached(body.password);
      const passwordHash = await hashPassword(body.password); // slow on purpose: kept outside the transaction
      const t = now();
      return runInTransaction(client, async (session) => {
        const live = await handoffs.findOne(
          { _id: handoff._id, revokedAt: null, submittedAt: null, sessionExpiresAt: { $gt: t } },
          { session },
        );
        if (!live) throw sessionEnded();
        const user = await users.findOne({ _id: userId, principalType: 'CUSTOMER', accountStatus: 'DRAFT' }, { session });
        const profile = user ? await profiles.findOne({ userId }, { session }) : null;
        const address = profile ? await addresses.findOne({ customerUserId: userId, isDefault: true, isActive: true }, { session }) : null;
        if (!user || !profile || !address || profile.approval.status !== 'DRAFT') throw sessionEnded();
        if (!user.emailVerifiedAt)
          throw new ApiError(409, 'EMAIL_NOT_VERIFIED', 'Email not confirmed', 'Confirm your email address before you submit.');
        if (profile.version !== body.expectedVersion)
          throw new ApiError(
            412,
            'VERSION_MISMATCH',
            'Version mismatch',
            'Your details changed since you loaded them. Reload and try again.',
          );
        await users.updateOne(
          { _id: userId },
          { $set: { passwordHash, accountStatus: 'PENDING_APPROVAL', language: body.consent.language, updatedAt: t } },
          { session },
        );
        const submitted = await updateVersioned(
          profiles,
          { userId },
          profile.version,
          { $set: { 'approval.status': 'PENDING' } },
          { session, now: clock },
        );
        await consents.insertOne(
          buildConsentRecord({ userId, consent: { ...body.consent, acceptedAt: t }, source: 'MARKETING_HANDOFF', at: t }),
          { session },
        );
        await handoffs.updateOne(
          { _id: live._id },
          { $set: { submittedAt: t, tokenHash: null, sessionHash: null, emailVerify: null } },
          { session },
        );
        await appendAuditEvent(
          db,
          audit(
            'onboarding.handoff.submit',
            customerActor(user),
            userId,
            { accountStatus: 'DRAFT' },
            { accountStatus: 'PENDING_APPROVAL', source: 'MARKETING_HANDOFF', requestedCustomerTypes: profile.requestedCustomerTypes },
            { ip, requestId },
          ),
          { session, clock },
        );
        const newUser = { ...user, accountStatus: 'PENDING_APPROVAL' };
        return toOnboardingResource({ profile: submitted, user: newUser, addresses: [address] });
      });
    },
  });
}
