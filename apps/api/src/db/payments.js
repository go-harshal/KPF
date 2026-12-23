// Payments, provider events and stock exceptions (D-0117; Blueprint 5.3.10). A payment is only ever marked captured after the provider's own
// record agrees (server-to-server); a client return is never trusted. Provider events are stored once by their event id.
const bson = (type, extra = {}) => ({ bsonType: type, ...extra });
const nullable = (type, extra = {}) => ({ bsonType: [type, 'null'], ...extra });
const spec = (name, required, properties, indexes) =>
  Object.freeze({ name, validator: { $jsonSchema: { bsonType: 'object', required, properties } }, indexes });
const paise = () => bson(['int', 'long', 'double'], { minimum: 0 });

export const PAYMENTS = 'payments';
export const PAYMENT_EVENTS = 'paymentEvents';
export const STOCK_EXCEPTIONS = 'stockExceptions';
export const REFUNDS = 'refunds';
export const REFUND_STATUSES = Object.freeze(['PENDING', 'PROCESSED', 'FAILED']);
export const PAYMENT_STATUSES = Object.freeze([
  'CREATED',
  'PENDING',
  'AUTHORIZED',
  'CAPTURED',
  'FAILED',
  'CANCELLED',
  'REFUND_PENDING',
  'PARTIALLY_REFUNDED',
  'REFUNDED',
  'DISPUTED',
]);
// An order whose counter cash is recorded and waits for the customer to confirm it (D-0281). Not a provider payment state.
export const CASH_AWAITING = 'CASH_AWAITING_CONFIRMATION';
// Cash taken by the Marketing team (PRD 13.3): waiting for the approver, under dispute, or taken back after approval.
export const CASH_PENDING_APPROVAL = 'CASH_PENDING_APPROVAL';
export const CASH_DISPUTED = 'CASH_DISPUTED';
export const CASH_REVERSED = 'CASH_REVERSED';
// While an order is in one of these, a cash entry holds it: it is not paid online, changed, cancelled or handed over.
export const CASH_HOLDS = Object.freeze([CASH_AWAITING, CASH_PENDING_APPROVAL, CASH_DISPUTED]);

export const paymentsSpec = spec(
  PAYMENTS,
  [
    'orderId',
    'customerUserId',
    'provider',
    'providerOrderId',
    'status',
    'amountPaise',
    'currency',
    'priceHash',
    'version',
    'createdAt',
    'updatedAt',
  ],
  {
    orderId: bson('objectId'),
    customerUserId: bson('objectId'),
    provider: { enum: ['RAZORPAY'] },
    providerOrderId: bson('string'),
    providerPaymentId: nullable('string'),
    status: { enum: [...PAYMENT_STATUSES] },
    amountPaise: paise(),
    currency: { enum: ['INR'] },
    priceHash: bson('string'),
    capturedAt: nullable('date'),
    providerFeePaise: { bsonType: ['int', 'long', 'double', 'null'], minimum: 0 },
    failureCode: nullable('string'),
    // Money was received for an order that could no longer be paid (cancelled or rejected meanwhile): Super Admin refunds it.
    refundRequired: nullable('bool'),
    version: bson('int', { minimum: 1 }),
    createdAt: bson('date'),
    updatedAt: bson('date'),
  },
  [
    { key: { providerOrderId: 1 }, options: { name: 'uniq_provider_order', unique: true } },
    {
      key: { providerPaymentId: 1 },
      options: { name: 'uniq_provider_payment', unique: true, partialFilterExpression: { providerPaymentId: { $type: 'string' } } },
    },
    { key: { orderId: 1, createdAt: -1 }, options: { name: 'by_order_time' } },
    { key: { createdAt: -1, _id: -1 }, options: { name: 'by_time' } },
    { key: { status: 1, createdAt: -1 }, options: { name: 'by_status_time' } },
  ],
);

export const paymentEventsSpec = spec(
  PAYMENT_EVENTS,
  ['eventId', 'eventType', 'outcome', 'receivedAt'],
  {
    eventId: bson('string', { minLength: 1, maxLength: 200 }),
    eventType: bson('string'),
    providerOrderId: nullable('string'),
    providerPaymentId: nullable('string'),
    outcome: { enum: ['APPLIED', 'IGNORED', 'MISMATCH'] },
    receivedAt: bson('date'),
  },
  // A provider event is processed once: its id is unique, so a repeat delivery cannot post twice.
  [{ key: { eventId: 1 }, options: { name: 'uniq_event', unique: true } }],
);

export const stockExceptionsSpec = spec(
  STOCK_EXCEPTIONS,
  ['orderId', 'productId', 'variantId', 'requiredMicro', 'availableMicro', 'unitCode', 'status', 'version', 'createdAt', 'updatedAt'],
  {
    orderId: bson('objectId'),
    productId: bson('objectId'),
    variantId: nullable('objectId'),
    requiredMicro: bson('long', { minimum: 1 }),
    availableMicro: bson('long', { minimum: 0 }),
    unitCode: bson('string'),
    status: { enum: ['OPEN', 'RESOLVED'] },
    resolution: { enum: ['FULFIL_PARTIAL', 'BACKORDER', 'CANCEL_LINE', 'ADJUST_AND_FULFIL'] },
    resolvedAt: nullable('date'),
    version: bson('int', { minimum: 1 }),
    createdAt: bson('date'),
    updatedAt: bson('date'),
  },
  [
    { key: { status: 1, createdAt: -1 }, options: { name: 'by_status_time' } },
    { key: { orderId: 1 }, options: { name: 'by_order' } },
  ],
);

// Money given back through the provider (PRD 13.4, D-0334). PENDING until the provider's own record says otherwise.
export const refundsSpec = spec(
  REFUNDS,
  [
    'paymentId',
    'orderId',
    'customerUserId',
    'amountPaise',
    'currency',
    'reason',
    'status',
    'approvedBy',
    'version',
    'createdAt',
    'updatedAt',
  ],
  {
    paymentId: bson('objectId'),
    orderId: bson('objectId'),
    customerUserId: bson('objectId'),
    amountPaise: paise(),
    currency: { enum: ['INR'] },
    reason: bson('string', { minLength: 5, maxLength: 1000 }),
    status: { enum: [...REFUND_STATUSES] },
    providerRefundId: nullable('string'),
    approvedBy: bson('object'),
    processedAt: nullable('date'),
    version: bson('int', { minimum: 1 }),
    createdAt: bson('date'),
    updatedAt: bson('date'),
  },
  [
    {
      key: { providerRefundId: 1 },
      options: { name: 'uniq_provider_refund', unique: true, partialFilterExpression: { providerRefundId: { $type: 'string' } } },
    },
    { key: { paymentId: 1 }, options: { name: 'by_payment' } },
    { key: { createdAt: -1, _id: -1 }, options: { name: 'by_time' } },
  ],
);

export const PAYMENT_SPECS = Object.freeze([paymentsSpec, paymentEventsSpec, stockExceptionsSpec, refundsSpec]);
