// Writing statement entries (PRD 14; D-0285). Always inside the caller's transaction, so an entry exists exactly when the money event
// it records does. Posting the same event again changes nothing.
import { ObjectId } from 'mongodb';
import { LEDGER_ACCOUNTS, LEDGER_ENTRIES } from '../db/ledgers.js';

/** The account of one customer delivery address, created the first time it is needed. */
export async function ledgerAccountOf(db, { customerUserId, addressId, pinCodeId = null, pinCode = null, at, session }) {
  return db
    .collection(LEDGER_ACCOUNTS)
    .findOneAndUpdate(
      { customerUserId, addressId },
      { $setOnInsert: { pinCodeId, pinCode, createdAt: at } },
      { upsert: true, returnDocument: 'after', session },
    );
}

async function post(db, session, order, { entryType, side, amountPaise, sourceType, sourceId, at }) {
  const account = await ledgerAccountOf(db, {
    customerUserId: order.customerUserId,
    addressId: order.addressId,
    pinCodeId: order.pinCodeId ?? null,
    pinCode: order.pinCode ?? null,
    at,
    session,
  });
  await db.collection(LEDGER_ENTRIES).updateOne(
    { sourceType, sourceId, entryType },
    {
      $setOnInsert: {
        _id: new ObjectId(),
        accountId: account._id,
        customerUserId: account.customerUserId,
        side,
        amountPaise: Number(amountPaise),
        txnAt: at,
        referenceType: 'ORDER',
        referenceId: String(order._id),
        description: order.orderNumber ?? null,
        createdBy: null,
        createdAt: at,
      },
    },
    { upsert: true, session },
  );
}

/** Money received for an order. `receiptId` names the payment or the cash entry, so two payments give two entries. */
export const postReceipt = (db, session, order, { method, receiptId, amountPaise, at }) =>
  post(db, session, order, {
    entryType: method === 'CASH' ? 'PAYMENT_CASH' : 'PAYMENT_ONLINE',
    side: 'CREDIT',
    amountPaise,
    sourceType: 'RECEIPT',
    sourceId: String(receiptId),
    at,
  });

/** The sale of an order, when its stock leaves. */
export const postSale = (db, session, order, { at }) =>
  post(db, session, order, {
    entryType: 'SALE',
    side: 'DEBIT',
    amountPaise: order.totalPaise,
    sourceType: 'ORDER',
    sourceId: String(order._id),
    at,
  });
