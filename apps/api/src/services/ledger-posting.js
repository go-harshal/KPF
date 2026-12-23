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
  // Read, then insert: an upsert would need the right to change entries, which the application's database role does not have
  // (db/app-role.js). The unique index on these three fields still refuses a second posting.
  const entries = db.collection(LEDGER_ENTRIES);
  if (await entries.findOne({ sourceType, sourceId, entryType }, { session, projection: { _id: 1 } })) return;
  await entries.insertOne(
    {
      _id: new ObjectId(),
      sourceType,
      sourceId,
      entryType,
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
    { session },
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

/** Money given back for an order, once the provider confirms it (PRD 13.4). The receipt it returns stays as it was. */
export const postRefund = (db, session, order, { refundId, amountPaise, at }) =>
  post(db, session, order, { entryType: 'REFUND', side: 'DEBIT', amountPaise, sourceType: 'REFUND', sourceId: String(refundId), at });

/** A cash receipt taken back after approval (PRD 13.3). The receipt stays; this entry cancels it out. */
export const postCashReversal = (db, session, order, { receiptId, amountPaise, at }) =>
  post(db, session, order, {
    entryType: 'CASH_REVERSAL',
    side: 'DEBIT',
    amountPaise,
    sourceType: 'CASH_REVERSAL',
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
