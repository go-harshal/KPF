// A profile photograph may only be named by someone who uploaded it (PRD 21.2, object-level access; SEC-063, D-0303): an id from
// somewhere else is never stored, because deleting the account later removes the file the profile names.
import { ObjectId } from 'mongodb';
import { ApiError } from '@kpf/shared';
import { FILE_ASSETS } from '../db/assets.js';

export const photoRefused = () =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The photograph is not available.', {
    meta: { errors: [{ path: 'profileImageAssetId', message: 'ASSET_NOT_USABLE' }] },
  });

/** Refuses unless `id` is a checked profile picture uploaded by one of `owners`. */
export async function assertOwnPhoto(db, id, owners, session) {
  const found =
    /^[a-f0-9]{24}$/i.test(id) &&
    (await db.collection(FILE_ASSETS).countDocuments(
      {
        _id: new ObjectId(id),
        ownerId: { $in: owners.map((o) => new ObjectId(String(o))) },
        purpose: 'PROFILE_IMAGE',
        status: 'AVAILABLE',
      },
      { limit: 1, session },
    )) === 1;
  if (!found) throw photoRefused();
}
