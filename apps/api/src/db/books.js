// The business's own transaction statements (PRD 14.1; D-0290): cash, bank, expense, supplier and Razorpay clearing. Separate from the customer
// statements (db/ledgers.js). Entries are only ever added; a mistake is put right with another entry. A balance is always the sum
// of the entries. Counter cash is not copied here: the cash statement reads it from the customer statements, so it cannot be
// entered twice or drift. The Razorpay statement likewise reads online payments, their fees and refunds.
const bson = (type, extra = {}) => ({ bsonType: type, ...extra });

export const BOOK_ACCOUNTS = 'bookAccounts';
export const BOOK_ENTRIES = 'bookEntries';
export const BOOK_KINDS = Object.freeze(['CASH', 'BANK', 'EXPENSE', 'SUPPLIER', 'GATEWAY']);
/** There is one cash statement; its fixed name key makes a second one impossible. */
export const CASH_NAME_KEY = 'cash';
/** Likewise one Razorpay clearing statement: money Razorpay holds for the farm. */
export const GATEWAY_NAME_KEY = 'razorpay';

const who = bson('object', { required: ['id', 'fullName'], properties: { id: bson('string'), fullName: bson('string') } });

export const bookAccountsSpec = Object.freeze({
  name: BOOK_ACCOUNTS,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['kind', 'name', 'nameKey', 'createdAt'],
      properties: {
        kind: { enum: [...BOOK_KINDS] },
        name: bson('string', { minLength: 1, maxLength: 80 }),
        nameKey: bson('string', { minLength: 1, maxLength: 80 }),
        createdBy: { oneOf: [{ bsonType: 'null' }, who] },
        createdAt: bson('date'),
      },
    },
  },
  indexes: [{ key: { kind: 1, nameKey: 1 }, options: { name: 'uniq_kind_name', unique: true } }],
});

export const bookEntriesSpec = Object.freeze({
  name: BOOK_ENTRIES,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['accountId', 'entryType', 'side', 'amountPaise', 'txnAt', 'description', 'createdBy', 'createdAt'],
      properties: {
        accountId: bson('objectId'),
        entryType: { enum: ['OPENING_BALANCE', 'ENTRY'] },
        side: { enum: ['DEBIT', 'CREDIT'] },
        amountPaise: bson(['int', 'long', 'double'], { minimum: 0 }),
        txnAt: bson('date'),
        description: bson('string', { minLength: 1, maxLength: 500 }),
        createdBy: who,
        createdAt: bson('date'),
      },
    },
  },
  indexes: [
    { key: { accountId: 1, txnAt: -1, _id: -1 }, options: { name: 'by_account_time' } },
    {
      key: { accountId: 1 },
      options: { name: 'uniq_opening', unique: true, partialFilterExpression: { entryType: 'OPENING_BALANCE' } },
    },
  ],
});

export const BOOK_SPECS = Object.freeze([bookAccountsSpec, bookEntriesSpec]);
