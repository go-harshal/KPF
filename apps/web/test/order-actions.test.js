import assert from 'node:assert/strict';
import test from 'node:test';
import { actionPath, checkEdit, failureKey, isUnpaid, orderActions, startQuantities, transitionBody } from '../lib/order-actions.js';

const order = (status, extra = {}) => ({
  id: 'o1',
  status,
  version: 4,
  paymentStatus: 'PENDING',
  lines: [
    { productId: 'p1', quantity: '2', unitCode: 'KG' },
    { productId: 'p2', variantId: 'v1', quantity: '10', unitCode: 'BIRD' },
  ],
  ...extra,
});

test('which actions an order offers, by state; nobody without write sees any', () => {
  const w = { canWrite: true };
  assert.deepEqual(orderActions(order('PENDING_APPROVAL'), w), ['cancel']);
  assert.deepEqual(orderActions(order('CONFIRMED'), w), ['edit', 'reprice', 'cancel']);
  assert.deepEqual(orderActions(order('PAYMENT_PENDING'), w), ['edit', 'reprice', 'cancel']);
  assert.deepEqual(orderActions(order('PROCESSING'), w), ['ready_for_pickup', 'hold']);
  assert.deepEqual(orderActions(order('READY_FOR_PICKUP'), w), ['collected', 'hold']);
  assert.deepEqual(orderActions(order('COLLECTED'), w), ['complete']);
  assert.deepEqual(orderActions(order('ON_HOLD'), w), ['processing']);
  assert.deepEqual(orderActions(order('STOCK_EXCEPTION'), w), ['processing']);
  for (const s of ['COMPLETED', 'REJECTED', 'CANCELLED', 'PLACED']) assert.deepEqual(orderActions(order(s), w), []);
  assert.deepEqual(orderActions(order('PROCESSING'), { canWrite: false }), []);
  assert.deepEqual(orderActions(null, w), []);
});

test('a paid, confirmed order offers neither edit nor cancel here (it needs the refund path)', () => {
  assert.equal(isUnpaid(order('CONFIRMED', { paymentStatus: 'CAPTURED' })), false);
  assert.deepEqual(orderActions(order('CONFIRMED', { paymentStatus: 'CAPTURED' }), { canWrite: true }), []);
  assert.equal(isUnpaid(order('CONFIRMED', { paymentStatus: undefined })), true);
});

test('status steps: hold and cancel need a reason; the others take an optional note', () => {
  assert.deepEqual(transitionBody('hold', order('PROCESSING'), ' Waiting for the van '), {
    body: { expectedVersion: 4, reason: 'Waiting for the van' },
    problem: null,
  });
  assert.equal(transitionBody('cancel', order('CONFIRMED'), 'ab').problem, 'REASON_LENGTH');
  assert.equal(transitionBody('cancel', order('CONFIRMED'), '').problem, 'REASON_LENGTH');
  assert.deepEqual(transitionBody('complete', order('COLLECTED'), '  '), { body: { expectedVersion: 4 }, problem: null });
  assert.deepEqual(transitionBody('ready_for_pickup', order('PROCESSING'), 'Bay 2').body, { expectedVersion: 4, notes: 'Bay 2' });
  assert.equal(transitionBody('collected', order('READY_FOR_PICKUP'), 'x'.repeat(501)).problem, 'NOTE_LENGTH');
  assert.equal(transitionBody('reprice', order('CONFIRMED'), 'x').problem, 'REASON_LENGTH');
  assert.deepEqual(transitionBody('reprice', order('CONFIRMED'), 'Price list changed').body, {
    expectedVersion: 4,
    reason: 'Price list changed',
  });
  assert.equal(actionPath('ready_for_pickup'), 'ready-for-pickup');
  assert.equal(actionPath('hold'), 'hold');
});

test('a quantity edit sends only the lines that changed, named by product or product:variant', () => {
  const o = order('CONFIRMED');
  assert.deepEqual(startQuantities(o), { p1: '2', 'p2:v1': '10' });
  const ok = checkEdit(o, { p1: '2', 'p2:v1': '8' }, ' Customer asked for fewer ');
  assert.deepEqual(ok.body, { expectedVersion: 4, reason: 'Customer asked for fewer', lines: [{ orderLineId: 'p2:v1', quantity: '8' }] });
  assert.deepEqual(checkEdit(o, { p1: '2.0', 'p2:v1': '10' }, 'abc').problems, [{ code: 'NOTHING_CHANGED', line: 0 }]);
  assert.deepEqual(checkEdit(o, { p1: '0', 'p2:v1': '10' }, 'abc').problems, [{ code: 'QUANTITY_NOT_VALID', line: 1 }]);
  assert.deepEqual(checkEdit(o, { p1: '1e2', 'p2:v1': '-3' }, 'ab').problems, [
    { code: 'QUANTITY_NOT_VALID', line: 1 },
    { code: 'QUANTITY_NOT_VALID', line: 2 },
    { code: 'REASON_LENGTH', line: 0 },
  ]);
});

test('failures map to a stable text key', () => {
  assert.equal(failureKey(412, ''), 'stale');
  assert.equal(failureKey(404, ''), 'gone');
  assert.equal(failureKey(403, 'SELF_APPROVAL'), 'SELF_APPROVAL');
  assert.equal(failureKey(403, 'FORBIDDEN'), 'denied');
  assert.equal(failureKey(409, 'PAID_ORDER_NEEDS_REFUND'), 'PAID_ORDER_NEEDS_REFUND');
  assert.equal(failureKey(409, 'WHATEVER'), 'conflict');
  assert.equal(failureKey(422, ''), 'invalid');
  assert.equal(failureKey(500, ''), 'failed');
});
