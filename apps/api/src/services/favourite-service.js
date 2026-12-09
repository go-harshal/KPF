// A customer's favourite products (D-0125). Customer-owned: every query is keyed on the caller's own user id, so another customer's list can
// never be read or changed. A product can be added only while it is visible to this customer: published, visible, in a published category
// and served to at least one of the account's approved types at one of its active addresses' PIN codes (the same rule the catalogue uses,
// without choosing one type and address). Anything else is a 404, as in the catalogue. Removing is idempotent (204 even when absent).
import { ObjectId } from 'mongodb';
import { ApiError } from '@kpf/shared';
import { CATEGORIES, PRODUCTS } from '../db/catalogue.js';
import { CUSTOMER_ADDRESSES, CUSTOMER_PROFILES } from '../db/customers.js';
import { FAVOURITES } from '../db/favourites.js';
import { decodeCursor, encodeCursor } from './onboarding-service.js';
import { parseLimit } from './session-service.js';

export const MAX_FAVOURITES = 200;
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const oidOf = (v) => (typeof v === 'string' && ObjectId.isValid(v) && String(new ObjectId(v)) === v ? new ObjectId(v) : null);
const toResource = (f) => ({ productId: String(f.productId), addedAt: f.addedAt.toISOString() });

export function createFavouriteService({ db, clock = () => new Date() }) {
  const col = db.collection(FAVOURITES);
  const products = db.collection(PRODUCTS);
  const categories = db.collection(CATEGORIES);
  const profiles = db.collection(CUSTOMER_PROFILES);
  const addresses = db.collection(CUSTOMER_ADDRESSES);

  async function visibleToCustomer(userId, productId) {
    const profile = await profiles.findOne({ userId }, { projection: { customerTypes: 1 } });
    const types = profile?.customerTypes ?? [];
    const pins = await addresses.distinct('pinCodeId', { customerUserId: userId, isActive: true });
    if (types.length === 0 || pins.length === 0) return false;
    const published = await categories.find({ status: 'PUBLISHED' }, { projection: { _id: 1 } }).toArray();
    const p = await products.findOne(
      {
        _id: productId,
        status: 'PUBLISHED',
        visibility: 'VISIBLE',
        categoryId: { $in: published.map((c) => c._id) },
        'serviceability.pinCodeIds': { $in: pins },
        'serviceability.customerTypes': { $in: types },
      },
      { projection: { _id: 1 } },
    );
    return p !== null;
  }

  return Object.freeze({
    async list({ user, query = {} }) {
      const limit = parseLimit(query.limit);
      const filter = { customerUserId: user._id };
      if (query.cursor !== undefined) {
        const c = decodeCursor(query.cursor);
        filter.$or = [{ addedAt: { $lt: c.t } }, { addedAt: c.t, _id: { $lt: c.i } }];
      }
      const rows = await col
        .find(filter)
        .sort({ addedAt: -1, _id: -1 })
        .limit(limit + 1)
        .toArray();
      const more = rows.length > limit;
      const shown = more ? rows.slice(0, limit) : rows;
      const last = shown[shown.length - 1];
      return { items: shown.map(toResource), nextCursor: more ? encodeCursor({ createdAt: last.addedAt, _id: last._id }) : null };
    },

    async add({ user, productId }) {
      const pid = oidOf(productId);
      if (!pid || !(await visibleToCustomer(user._id, pid))) throw notFound();
      const key = { customerUserId: user._id, productId: pid };
      const existing = await col.findOne(key);
      if (existing) return { status: 200, data: toResource(existing) };
      if ((await col.countDocuments({ customerUserId: user._id }, { limit: MAX_FAVOURITES })) >= MAX_FAVOURITES)
        throw new ApiError(409, 'FAVOURITES_LIMIT_REACHED', 'Too many favourites', `At most ${MAX_FAVOURITES} favourites can be kept.`);
      try {
        await col.insertOne({ ...key, addedAt: clock() });
      } catch (e) {
        if (e?.code !== 11000) throw e; // a simultaneous add won the race: the row exists, which is what was asked for
      }
      return { status: 200, data: toResource(await col.findOne(key)) };
    },

    async remove({ user, productId }) {
      const pid = oidOf(productId);
      if (pid) await col.deleteOne({ customerUserId: user._id, productId: pid });
      return { status: 204 };
    },
  });
}
