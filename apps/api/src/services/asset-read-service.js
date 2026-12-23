// Reading a stored picture back (D-0134; owner ruling 2026-12-10: pictures are served from the server's own storage).
// Who may read what, with 404 for everything else (a refused read never says whether the file exists):
//  - the person who uploaded it (a customer or a management user), whatever its purpose;
//  - management with catalogue read: product pictures and banners;
//  - a photograph behind a stock adjustment: management with stock read;
//  - a ticket file: whoever may see the ticket that holds it (services/ticket-attachments.js);
//  - a customer: a picture of a published product, or the banner that is theirs to see right now.
// Only files that passed the upload checks (AVAILABLE) are served: JPEG, PNG or WebP, and a PDF when it is a ticket file. Ticket files
// have their own rule (services/ticket-attachments.js). Invoices, imports and other people's profile pictures are not served.
import { ObjectId } from 'mongodb';
import { FILE_ASSETS } from '../db/assets.js';
import { PRODUCTS } from '../db/catalogue.js';
import { StorageError } from '../uploads/storage.js';
import { mayReadAttachment } from './ticket-attachments.js';

const SERVED_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/webp']);
// A ticket file may also be a PDF; it is only ever sent to be saved, never shown inside a page.
const servable = (asset) =>
  SERVED_TYPES.includes(asset.detectedType) || (asset.purpose === 'TICKET_ATTACHMENT' && asset.detectedType === 'application/pdf');
const PUBLIC_PURPOSES = Object.freeze(['PRODUCT_IMAGE', 'AD_BANNER']);
const HEX24 = /^[a-f0-9]{24}$/;

export function createAssetReadService({ db, storage, adService }) {
  const assets = db.collection(FILE_ASSETS);
  const products = db.collection(PRODUCTS);

  async function allowed({ asset, principal, user }) {
    if (String(asset.ownerId) === String(user._id)) return true;
    if (asset.purpose === 'TICKET_ATTACHMENT') return mayReadAttachment(db, { assetId: asset._id, principal, user });
    // A photograph behind a stock adjustment: the engine has already required stock read (D-0313). Never a customer.
    if (asset.purpose === 'STOCK_EVIDENCE') return principal.kind === 'management';
    // A cash receipt photograph: its sender (above), and the staff who decide or audit cash. Never a customer.
    if (asset.purpose === 'CASH_EVIDENCE') return principal.kind === 'management' && principal.role !== 'MARKETING';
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
      if (!asset || asset.status !== 'AVAILABLE' || !asset.storageKey || !servable(asset)) return null;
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
