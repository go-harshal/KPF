import assert from 'node:assert/strict';
import { test } from 'node:test';
import { indexProducts, productLabel, quantityText } from '../lib/product-names.js';

const index = indexProducts([
  {
    id: 'p1',
    sku: 'PRD-001',
    name: { en: 'Live bird', hi: 'जीवित मुर्गा' },
    variants: [{ id: 'v1', code: 'BRO', name: { en: 'Broiler' } }],
  },
  { id: 'p2', sku: 'PRD-002', name: { en: 'Farm eggs' } },
  { sku: 'no-id', name: { en: 'Skipped' } },
]);

test('a product is shown by name in the person language, with the other language as a fallback', () => {
  assert.deepEqual(productLabel(index, 'p1', undefined, 'en'), { name: 'Live bird', sku: 'PRD-001', known: true });
  assert.equal(productLabel(index, 'p1', undefined, 'hi').name, 'जीवित मुर्गा');
  assert.equal(productLabel(index, 'p2', undefined, 'hi').name, 'Farm eggs');
});

test('a variant is added to the name; an unknown variant keeps its id and is not invented', () => {
  assert.equal(productLabel(index, 'p1', 'v1', 'en').name, 'Live bird - Broiler');
  assert.equal(productLabel(index, 'p1', 'vX', 'en').name, 'Live bird - vX');
});

test('an id that is not in the catalogue answer is shown as the id, marked unknown', () => {
  assert.deepEqual(productLabel(index, 'zzz', undefined, 'en'), { name: 'zzz', sku: '', known: false });
  assert.equal(productLabel(undefined, 'zzz').name, 'zzz');
  assert.equal(index.size, 2);
});

test('quantities keep the exact digits the server sent', () => {
  assert.equal(quantityText('12.500'), '12.500');
  assert.equal(quantityText('1234567'), '12,34,567');
  assert.equal(quantityText('-4'), '-4');
  assert.equal(quantityText('-1200.25'), '-1,200.25');
  assert.equal(quantityText('0'), '0');
});

test('anything that is not decimal text is shown as a dash', () => {
  assert.equal(quantityText(undefined), '-');
  assert.equal(quantityText(12), '-');
  assert.equal(quantityText('1e3'), '-');
  assert.equal(quantityText(''), '-');
});
