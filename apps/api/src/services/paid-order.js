// What happens to an order the moment it is paid, by whatever means (D-0117, D-0281): the coupons it held are used up, stock is taken
// once and the order moves to processing. If stock ran short meanwhile, it waits as a stock exception instead. Runs inside the
// caller's transaction.
import { Long } from 'mongodb';
import { COUPON_REDEMPTIONS } from '../db/coupons.js';
import { INVENTORY_BALANCES, LOCATION_CODE } from '../db/inventory.js';
import { ORDERS } from '../db/orders.js';
import { STOCK_EXCEPTIONS } from '../db/payments.js';
import { postReceipt, postSale } from './ledger-posting.js';

const L = (n) => Long.fromBigInt(BigInt(n));
const big = (v) => (typeof v === 'bigint' ? v : BigInt(Long.isLong(v) ? v.toString() : v));
const history = (status, at, note) => ({ status, at, by: null, note });

async function shortageOf(db, session, order) {
  const balances = db.collection(INVENTORY_BALANCES);
  const out = [];
  for (const l of order.lines) {
    const balance = await balances.findOne(
      { locationCode: LOCATION_CODE, productId: l.productId, variantId: l.variantId ?? null },
      { session },
    );
    const have = balance ? big(balance.onHandMicro) : 0n;
    if (have < big(l.quantityMicro))
      out.push({
        productId: l.productId,
        variantId: l.variantId ?? null,
        requiredMicro: big(l.quantityMicro),
        availableMicro: have,
        unitCode: l.unitCode,
      });
  }
  return out;
}

export async function settlePaidOrder({ db, inventory, session, order, at, requestId, note, receipt }) {
  const orders = db.collection(ORDERS);
  // Paid: the coupon uses this order was holding are now final (PRD 15.2: not given back after payment).
  await db
    .collection(COUPON_REDEMPTIONS)
    .updateMany({ orderId: order._id, status: 'HELD' }, { $set: { status: 'CONSUMED', updatedAt: at } }, { session });
  // The statement of this delivery address (PRD 14): the money now, the sale only when the stock leaves.
  await postReceipt(db, session, order, { method: receipt.method, receiptId: receipt.id, amountPaise: receipt.amountPaise, at });
  const short = await shortageOf(db, session, order);
  const status = short.length ? 'STOCK_EXCEPTION' : 'PROCESSING';
  if (!short.length)
    await inventory.deductSale(session, {
      lines: order.lines.map((l) => ({ productId: l.productId, variantId: l.variantId ?? null, quantityMicro: big(l.quantityMicro) })),
      referenceType: 'ORDER',
      referenceId: String(order._id),
      requestId: requestId ?? null,
      postedAt: at,
    });
  if (!short.length) await postSale(db, session, order, { at });
  await orders.updateOne(
    { _id: order._id, version: order.version },
    {
      $set: {
        status,
        paymentStatus: 'CAPTURED',
        updatedAt: at,
        ...(short.length ? { statusReason: 'Payment received but stock is short.' } : {}),
      },
      $unset: { cashConfirmation: '' },
      $inc: { version: 1 },
      $push: {
        statusHistory: { $each: [history(status, at, short.length ? `${note}, stock short` : `${note}, stock deducted`)], $slice: -60 },
      },
    },
    { session },
  );
  if (short.length)
    await db.collection(STOCK_EXCEPTIONS).insertMany(
      short.map((s) => ({
        orderId: order._id,
        productId: s.productId,
        variantId: s.variantId,
        requiredMicro: L(s.requiredMicro),
        availableMicro: L(s.availableMicro),
        unitCode: s.unitCode,
        status: 'OPEN',
        version: 1,
        createdAt: at,
        updatedAt: at,
      })),
      { session },
    );
  return status;
}
