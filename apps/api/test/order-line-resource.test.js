import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ObjectId } from 'mongodb';
import { toOrderLineResource, toOrderResource } from '../src/services/order-service.js';

// One stored order line, as the order service writes it (quantity in micro-units, an option name kept with the line).
const stored = (over = {}) => ({
  productId: new ObjectId(),
  productName: { en: 'Live bird', hi: 'जीवित मुर्गा' },
  variantId: new ObjectId(),
  variantName: { en: 'Large', hi: 'बड़ा' },
  quantityMicro: 2_500_000,
  unitCode: 'BIRD',
  unitPricePaise: 25050,
  lineTotalPaise: 62625,
  discountPaise: 0,
  gstRateBps: 500,
  priceRuleId: 'r1',
  priceRuleVersion: 3,
  ...over,
});

test('an order line says which option was chosen, in both languages (D-0191)', () => {
  const line = toOrderLineResource(stored());
  assert.deepEqual(line.variantName, { en: 'Large', hi: 'बड़ा' });
  assert.equal(line.quantity, '2.5');
  assert.equal(typeof line.variantId, 'string');
});

test('a line with no option has neither an option id nor an option name', () => {
  const line = toOrderLineResource(stored({ variantId: null, variantName: null }));
  assert.equal('variantId' in line, false);
  assert.equal('variantName' in line, false);
});

test('an order shows the buyer GSTIN only when one was given (D-0192)', () => {
  const base = {
    _id: new ObjectId(),
    orderNumber: 'KPF-ORD-00000001',
    status: 'PENDING_APPROVAL',
    customerUserId: new ObjectId(),
    addressId: new ObjectId(),
    pinCode: '455001',
    selectedCustomerType: 'TRADER',
    lines: [stored()],
    subtotalPaise: 62625,
    discountPaise: 0,
    gstIncludedPaise: 2982,
    totalPaise: 62625,
    createdAt: new Date(),
    updatedAt: new Date(),
    version: 1,
  };
  assert.equal(toOrderResource({ ...base, buyerGstin: '27AAPFU0939F1ZV' }).buyerGstin, '27AAPFU0939F1ZV');
  assert.equal('buyerGstin' in toOrderResource({ ...base, buyerGstin: null }), false);
  assert.equal('buyerGstin' in toOrderResource(base), false);
});
