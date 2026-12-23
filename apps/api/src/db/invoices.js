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
