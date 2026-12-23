// Transaction statements (PRD 14; D-0285): one account per customer delivery address, and entries that are only ever added. A
// correction is a new entry; nothing is edited or removed. A balance is always the sum of the entries, never a stored figure.
const bson = (type, extra = {}) => ({ bsonType: type, ...extra });

export const LEDGER_ACCOUNTS = 'ledgerAccounts';
export const LEDGER_ENTRIES = 'ledgerEntries';
export const ENTRY_TYPES = Object.freeze([
  'OPENING_BALANCE',
  'SALE',
  'PAYMENT_CASH',
  'PAYMENT_ONLINE',
  'REFUND',
  'ADJUSTMENT',
  'CASH_REVERSAL',
]);
export const SIDES = Object.freeze(['DEBIT', 'CREDIT']);

export const ledgerAccountsSpec = Object.freeze({
  name: LEDGER_ACCOUNTS,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['customerUserId', 'addressId', 'createdAt'],
      properties: {
        customerUserId: bson('objectId'),
        addressId: bson('objectId'),
        pinCodeId: { bsonType: ['objectId', 'null'] },
        pinCode: { bsonType: ['string', 'null'] },
        createdAt: bson('date'),
      },
    },
  },
  indexes: [
    { key: { customerUserId: 1, addressId: 1 }, options: { name: 'uniq_customer_address', unique: true } },
    { key: { createdAt: -1, _id: -1 }, options: { name: 'by_time' } },
  ],
});

export const ledgerEntriesSpec = Object.freeze({
  name: LEDGER_ENTRIES,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['accountId', 'customerUserId', 'entryType', 'side', 'amountPaise', 'txnAt', 'sourceType', 'sourceId', 'createdAt'],
      properties: {
        accountId: bson('objectId'),
        customerUserId: bson('objectId'),
        entryType: { enum: [...ENTRY_TYPES] },
        side: { enum: [...SIDES] },
        amountPaise: bson(['int', 'long', 'double'], { minimum: 0 }),
        txnAt: bson('date'),
        // What caused the entry. Together with the entry type it is unique, so the same event can never be posted twice.
        sourceType: bson('string'),
        sourceId: bson('string'),
        referenceType: { bsonType: ['string', 'null'] },
        referenceId: { bsonType: ['string', 'null'] },
        description: { bsonType: ['string', 'null'], maxLength: 500 },
        createdBy: {
          oneOf: [
            { bsonType: 'null' },
            { bsonType: 'object', required: ['id', 'fullName'], properties: { id: bson('string'), fullName: bson('string') } },
          ],
        },
        createdAt: bson('date'),
      },
    },
  },
  indexes: [
    { key: { accountId: 1, txnAt: -1, _id: -1 }, options: { name: 'by_account_time' } },
    { key: { customerUserId: 1 }, options: { name: 'by_customer' } },
    { key: { referenceId: 1 }, options: { name: 'by_reference' } },
    { key: { entryType: 1, txnAt: -1 }, options: { name: 'by_type_time' } },
    { key: { sourceType: 1, sourceId: 1, entryType: 1 }, options: { name: 'uniq_source', unique: true } },
  ],
});

export const LEDGER_SPECS = Object.freeze([ledgerAccountsSpec, ledgerEntriesSpec]);
