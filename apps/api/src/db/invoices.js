// Issued invoices. A row is written once and never changed: it holds everything printed, as it was on the day of issue.
const bson = (type, extra = {}) => ({ bsonType: type, ...extra });
const nullable = (type, extra = {}) => ({ bsonType: [type, 'null'], ...extra });

export const INVOICES = 'invoices';

export const invoicesSpec = Object.freeze({
  name: INVOICES,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'invoiceNumber',
        'financialYear',
        'sequence',
        'kind',
        'orderId',
        'orderNumber',
        'customerUserId',
        'supplier',
        'recipient',
        'lines',
        'totals',
        'issuedAt',
      ],
      properties: {
        invoiceNumber: bson('string', { maxLength: 16 }),
        financialYear: bson('string'),
        sequence: bson(['int', 'long'], { minimum: 1 }),
        kind: { enum: ['TAX_INVOICE', 'BILL_OF_SUPPLY', 'INVOICE'] },
        orderId: bson('objectId'),
        orderNumber: bson('string'),
        customerUserId: bson('objectId'),
        addressId: nullable('objectId'),
        supplier: bson('object'),
        recipient: bson('object'),
        lines: bson('array', { items: bson('object') }),
        totals: bson('object'),
        issuedAt: bson('date'),
      },
    },
  },
  indexes: [
    { key: { orderId: 1 }, options: { name: 'one_per_order', unique: true } },
    { key: { invoiceNumber: 1 }, options: { name: 'number', unique: true } },
    { key: { customerUserId: 1, issuedAt: -1 }, options: { name: 'customer_time' } },
  ],
});

// Credit notes against issued invoices (D-0353): one per refund, written once like the invoices.
export const CREDIT_NOTES = 'creditNotes';

export const creditNotesSpec = Object.freeze({
  name: CREDIT_NOTES,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: [
        'creditNoteNumber',
        'financialYear',
        'sequence',
        'invoiceId',
        'invoiceNumber',
        'refundId',
        'orderId',
        'customerUserId',
        'supplier',
        'recipient',
        'lines',
        'totals',
        'issuedAt',
      ],
      properties: {
        creditNoteNumber: bson('string', { maxLength: 16 }),
        financialYear: bson('string'),
        sequence: bson(['int', 'long'], { minimum: 1 }),
        invoiceId: bson('objectId'),
        invoiceNumber: bson('string'),
        refundId: bson('objectId'),
        orderId: bson('objectId'),
        customerUserId: bson('objectId'),
        supplier: bson('object'),
        recipient: bson('object'),
        lines: bson('array', { items: bson('object') }),
        totals: bson('object'),
        issuedAt: bson('date'),
      },
    },
  },
  indexes: [
    { key: { refundId: 1 }, options: { name: 'one_per_refund', unique: true } },
    { key: { creditNoteNumber: 1 }, options: { name: 'number', unique: true } },
    { key: { invoiceId: 1, issuedAt: 1 }, options: { name: 'by_invoice' } },
  ],
});
