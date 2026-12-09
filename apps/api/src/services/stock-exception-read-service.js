// Stock exceptions: list and read (D-0123; PRD 12.3 step 4, Blueprint 5.3.10). Read only. An exception is opened by the verified-payment
// webhook when the stock for a paid order is short (services/payment-service.js) and is closed when staff move the order back to
// PROCESSING after the stock is restored. RESOLVE is not built: see D-0123.
import { ObjectId } from 'mongodb';
import { ApiError } from '@kpf/shared';
import { STOCK_EXCEPTIONS } from '../db/payments.js';
import { decodeCursor, encodeCursor } from './onboarding-service.js';
import { microToText } from './inventory-service.js';
import { parseLimit } from './session-service.js';

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Not found', 'The record was not found.');
const validation = (path, message) =>
  new ApiError(422, 'VALIDATION_ERROR', 'Validation failed', 'The request does not match the contract.', {
    meta: { errors: [{ path, message }] },
  });
const iso = (d) => (d ? new Date(d).toISOString() : undefined);

export const toStockExceptionResource = (e) => ({
  id: String(e._id),
  orderId: String(e.orderId),
  productId: String(e.productId),
  ...(e.variantId ? { variantId: String(e.variantId) } : {}),
  requiredQuantity: microToText(e.requiredMicro),
  availableQuantity: microToText(e.availableMicro),
  unitCode: e.unitCode,
  status: e.status,
  ...(e.resolution ? { resolution: e.resolution } : {}),
  createdAt: iso(e.createdAt),
  ...(e.resolvedAt ? { resolvedAt: iso(e.resolvedAt) } : {}),
  version: e.version,
});

export function createStockExceptionReadService({ db }) {
  const exceptions = db.collection(STOCK_EXCEPTIONS);
  return Object.freeze({
    async list({ query }) {
      const limit = parseLimit(query.limit);
      const filter = {};
      if (query.status !== undefined) {
        if (!['OPEN', 'RESOLVED'].includes(query.status)) throw validation('status', 'STATUS_NOT_VALID');
        filter.status = query.status;
      }
      if (query.cursor !== undefined) {
        const c = decodeCursor(query.cursor);
        filter.$and = [{ $or: [{ createdAt: { $lt: c.t } }, { createdAt: c.t, _id: { $lt: c.i } }] }];
      }
      const rows = await exceptions
        .find(filter)
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit + 1)
        .toArray();
      const page = rows.slice(0, limit);
      return { items: page.map(toStockExceptionResource), nextCursor: rows.length > limit ? encodeCursor(page[page.length - 1]) : null };
    },
    async get({ id }) {
      const _id = typeof id === 'string' && ObjectId.isValid(id) && String(new ObjectId(id)) === id ? new ObjectId(id) : null;
      if (!_id) throw notFound();
      const row = await exceptions.findOne({ _id });
      if (!row) throw notFound();
      return { status: 200, data: toStockExceptionResource(row), version: row.version };
    },
  });
}
