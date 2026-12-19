import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ObjectId } from 'mongodb';
import { toOrderLineResource } from '../src/services/order-service.js';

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
