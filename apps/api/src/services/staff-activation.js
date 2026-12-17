// The one place that issues a staff activation link (D-0188).
//
//  - The token is random, shown to nobody and kept only as a SHA-256 hash; the clear value goes into the e-mail payload alone, which
//    the worker removes once the message is sent.
//  - A person has at most one live link: issuing a new one ends the older one in the same transaction.
//  - The e-mail is queued inside the caller's transaction, so an invitation is never lost for a change that committed and never sent
//    for one that rolled back.
//  - The token sits after the "#" in the link, which a browser never sends to a server, so it stays out of access logs and Referer headers.
import { ObjectId } from 'mongodb';
import { userAdminRules as rules } from '@kpf/shared';
import { randomToken, sha256Hex } from '../security/tokens.js';

export const STAFF_INVITE = 'STAFF_INVITE';
// A staff password-reset link (D-0189) lives in the same collection; only its purpose differs.
export const STAFF_RESET = 'STAFF_RESET';

// The collection's validator wants an ObjectId (or null) in `issuedBy`; the signed-in person's id may arrive as either form.
const asObjectId = (v) => (v instanceof ObjectId ? v : typeof v === 'string' && ObjectId.isValid(v) ? new ObjectId(v) : null);

export function createActivationIssuer({ db, config, outbox, clock = () => new Date() }) {
  const claims = db.collection('activationClaims');

  return Object.freeze({
    /** Ends this person's unused links, stores a new one and queues the e-mail. Must run inside `session`. Answers { expiresAt }. */
    async issue(user, { issuedBy = null, session }) {
      const at = clock();
      const token = randomToken(32);
      const expiresAt = rules.activationExpiry(at);
      await claims.updateMany(
        { userId: user._id, purpose: STAFF_INVITE, usedAt: null },
        { $set: { usedAt: at, revokedReason: 'REPLACED' } },
        { session },
      );
      await claims.insertOne(
        {
          purpose: STAFF_INVITE,
          userId: user._id,
          emailKey: user.emailKey,
          tokenHash: sha256Hex(token),
          expiresAt,
          usedAt: null,
          issuedBy: asObjectId(issuedBy),
          createdAt: at,
        },
        { session },
      );
      await outbox.enqueue({
        to: user.email,
        template: 'staff_invite',
        locale: 'en',
        payload: {
          link: `${config.publicWebBaseUrl}/activate#token=${encodeURIComponent(token)}`,
          expiresMinutes: rules.STAFF_ACTIVATION_MINUTES,
          fullName: user.fullName ?? '',
        },
        session,
      });
      return { expiresAt };
    },

    /** Ends this person's unused invitation and reset links (for example when the account is deactivated). */
    async revokeLive(userId, reason, { session }) {
      await claims.updateMany(
        { userId, purpose: { $in: [STAFF_INVITE, STAFF_RESET] }, usedAt: null },
        { $set: { usedAt: clock(), revokedReason: reason } },
        { session },
      );
    },

    /** When each person's live, unexpired link ends: a Map of user id (text) to a Date. Only people with such a link are in it. */
    async liveExpiries(userIds) {
      if (userIds.length === 0) return new Map();
      const rows = await claims
        .find(
          { userId: { $in: userIds }, purpose: STAFF_INVITE, usedAt: null, expiresAt: { $gt: clock() } },
          { projection: { userId: 1, expiresAt: 1 } },
        )
        .toArray();
      return new Map(rows.map((r) => [String(r.userId), r.expiresAt]));
    },
  });
}
