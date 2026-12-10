// Reading a stored picture back (D-0134; owner ruling 2026-12-10: pictures are served from the server's own storage).
// Who may read what, with 404 for everything else (a refused read never says whether the file exists):
//  - the person who uploaded it (a customer or a management user), whatever its purpose;
//  - management with catalogue read: product pictures and banners;
//  - a customer: a picture of a published product, or the banner that is theirs to see right now.
// Only pictures that passed the upload checks (AVAILABLE) and are JPEG, PNG or WebP are served; other purposes (invoices, imports,
// ticket files, profile pictures of others) are not served by this operation.
import { ObjectId } from 'mongodb';
import { FILE_ASSETS } from '../db/assets.js';
import { PRODUCTS } from '../db/catalogue.js';
import { StorageError } from '../uploads/storage.js';

const SERVED_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/webp']);
const PUBLIC_PURPOSES = Object.freeze(['PRODUCT_IMAGE', 'AD_BANNER']);
const HEX24 = /^[a-f0-9]{24}$/;

export function createAssetReadService({ db, storage, adService }) {
  const assets = db.collection(FILE_ASSETS);
  const products = db.collection(PRODUCTS);

  async function allowed({ asset, principal, user }) {
    if (String(asset.ownerId) === String(user._id)) return true;
    if (!PUBLIC_PURPOSES.includes(asset.purpose)) return false;
    if (principal.kind === 'management') return true; // the engine has already required catalogue read
    if (asset.purpose === 'PRODUCT_IMAGE')
      return (await products.countDocuments({ status: 'PUBLISHED', imageAssetIds: asset._id }, { limit: 1 })) === 1;
    const banner = await adService.activeFor({ user });
    return banner !== null && banner.imageAssetId === String(asset._id);
  }

  return Object.freeze({
    /** Returns { type, bytes, buffer } or null (the caller answers 404). */
    async read({ id, principal, user }) {
      if (typeof id !== 'string' || !HEX24.test(id)) return null;
      const asset = await assets.findOne({ _id: new ObjectId(id) });
      if (!asset || asset.status !== 'AVAILABLE' || !asset.storageKey || !SERVED_TYPES.includes(asset.detectedType)) return null;
      if (!(await allowed({ asset, principal, user }))) return null;
      try {
        const buffer = await storage.read('assets', asset.storageKey, { maxBytes: Number(asset.bytes) });
        return { type: asset.detectedType, buffer, checksum: asset.checksumSha256 };
      } catch (err) {
        if (err instanceof StorageError) return null;
        throw err;
      }
    },
  });
}
