// Files on support tickets (PRD 18.1, 18.2; D-0261). A file is uploaded first through the private upload pipeline (purpose
// TICKET_ATTACHMENT) and then named when the ticket or message is written. Only the person writing can name their own file.
import { ObjectId } from 'mongodb';
import { ApiError } from '@kpf/shared';
import { FILE_ASSETS } from '../db/assets.js';
import { TICKETS, TICKET_MESSAGES } from '../db/tickets.js';

export const MAX_ATTACHMENTS = 5;
const HEX24 = /^[a-f0-9]{24}$/;

const invalid = (message) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', {
    meta: { errors: [{ path: 'attachmentAssetIds', message }] },
  });

/** The ids to store, or [] when none were named. Every file must be the caller's own, checked and ready. */
export async function claimAttachments(db, ids, ownerId, session) {
  if (ids === undefined) return [];
  if (ids.length > MAX_ATTACHMENTS) throw invalid('TOO_MANY_FILES');
  if (ids.some((id) => !HEX24.test(id)) || new Set(ids).size !== ids.length) throw invalid('FILE_NOT_AVAILABLE');
  if (ids.length === 0) return [];
  const wanted = ids.map((id) => new ObjectId(id));
  const found = await db
    .collection(FILE_ASSETS)
    .countDocuments({ _id: { $in: wanted }, ownerId, purpose: 'TICKET_ATTACHMENT', status: 'AVAILABLE' }, { session });
  if (found !== wanted.length) throw invalid('FILE_NOT_AVAILABLE');
  return wanted;
}

// The ids of the tickets a file is on: named when the ticket was opened, or on one of its messages.
async function ticketsWith(db, assetId) {
  const onMessages = await db
    .collection(TICKET_MESSAGES)
    .find({ attachmentAssetIds: assetId }, { projection: { ticketId: 1 } })
    .limit(100)
    .toArray();
  return { $or: [{ attachmentAssetIds: assetId }, { _id: { $in: onMessages.map((m) => m.ticketId) } }] };
}

/**
 * May this person, who did not upload the file, read it? A customer: only on a ticket they opened themselves (never a staff ticket,
 * which is internal). Staff who read all tickets: any ticket. Marketing: only on a ticket it opened.
 */
export async function mayReadAttachment(db, { assetId, principal, user }) {
  const where = await ticketsWith(db, assetId);
  if (principal.kind !== 'management') Object.assign(where, { customerUserId: user._id, createdByType: 'CUSTOMER' });
  else if (principal.role === 'MARKETING') Object.assign(where, { createdById: String(user._id) });
  return (await db.collection(TICKETS).countDocuments(where, { limit: 1 })) === 1;
}
