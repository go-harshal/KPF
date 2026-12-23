import assert from 'node:assert/strict';
import test from 'node:test';
import {
  actionPath,
  checkActual,
  checkEdit,
  checkPartial,
  unitChoices,
  failureKey,
  isUnpaid,
  canSchedule,
  collectionDay,
  orderActions,
  startQuantities,
  transitionBody,
} from '../lib/order-actions.js';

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
  assert.deepEqual(orderActions(order('CONFIRMED'), w), ['edit', 'partial', 'reprice', 'cancel']);
  assert.deepEqual(orderActions(order('PAYMENT_PENDING'), w), ['edit', 'partial', 'reprice', 'cancel']);
  const weigher = { ...w, canWeigh: true }; // only the Super Admin records a measured quantity (PRD 10.4)
  assert.deepEqual(orderActions(order('CONFIRMED'), weigher), ['edit', 'partial', 'actual', 'reprice', 'cancel']);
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
  assert.equal(failureKey(409, 'ORDER_REFUNDED'), 'ORDER_REFUNDED');
  assert.equal(failureKey(409, 'WHATEVER'), 'conflict');
  assert.equal(failureKey(422, ''), 'invalid');
  assert.equal(failureKey(500, ''), 'failed');
});

test('actual quantity: one line per unit; a shared unit is refused before sending', () => {
  const o = order('CONFIRMED');
  assert.deepEqual(unitChoices(o), [
    { unitCode: 'KG', usable: true },
    { unitCode: 'BIRD', usable: true },
  ]);
  assert.deepEqual(checkActual(o, 'KG', ' 12.35 ', ' scale 2 ').body, {
    measuredQuantity: '12.35',
    unitCode: 'KG',
    measurementSource: 'MANUAL',
    reason: 'scale 2',
  });
  assert.deepEqual(checkActual(o, 'KG', '12', '').body, { measuredQuantity: '12', unitCode: 'KG', measurementSource: 'MANUAL' });
  assert.deepEqual(checkActual(o, '', '12', '').problems, [{ code: 'UNIT_REQUIRED', line: 0 }]);
  assert.deepEqual(checkActual(o, 'KG', '0', '').problems, [{ code: 'QUANTITY_NOT_VALID', line: 0 }]);
  assert.deepEqual(
    checkActual(o, 'KG', 'abc', 'x'.repeat(501)).problems.map((p) => p.code),
    ['QUANTITY_NOT_VALID', 'REASON_LENGTH_MAX'],
  );
  const shared = { ...o, lines: [...o.lines, { productId: 'p3', quantity: '1', unitCode: 'KG' }] };
  assert.equal(unitChoices(shared)[0].usable, false);
  assert.equal(checkActual(shared, 'KG', '3', '').problems[0].code, 'MORE_THAN_ONE_LINE_WITH_THIS_UNIT');
});

test('partial fulfilment: only lower quantities, never zero, with a consent reference', () => {
  const o = order('CONFIRMED');
  const ok = checkPartial(o, { p1: '2', 'p2:v1': '6' }, ' Phone call 12 Dec, Ravi ');
  assert.deepEqual(ok.body, {
    lines: [{ orderLineId: 'p2:v1', fulfilledQuantity: '6', unitCode: 'BIRD' }],
    customerConsentReference: 'Phone call 12 Dec, Ravi',
  });
  assert.deepEqual(checkPartial(o, { p1: '3', 'p2:v1': '10' }, 'r').problems, [{ code: 'MUST_BE_LOWER', line: 1 }]);
  assert.deepEqual(checkPartial(o, { p1: '0', 'p2:v1': '10' }, 'r').problems, [{ code: 'QUANTITY_NOT_VALID', line: 1 }]);
  assert.deepEqual(checkPartial(o, { p1: '2', 'p2:v1': '10' }, 'r').problems, [{ code: 'NOTHING_CHANGED', line: 0 }]);
  assert.deepEqual(checkPartial(o, { p1: '1', 'p2:v1': '10' }, '  ').problems, [{ code: 'CONSENT_REFERENCE_LENGTH', line: 0 }]);
  assert.equal(checkPartial(o, { p1: '1', 'p2:v1': '10' }, 'x'.repeat(201)).problems[0].code, 'CONSENT_REFERENCE_LENGTH');
});

test('a collection date can be set on an approved order that is not yet collected, by someone who may write orders', () => {
  for (const s of ['CONFIRMED', 'PAYMENT_PENDING', 'PROCESSING', 'ON_HOLD', 'STOCK_EXCEPTION', 'READY_FOR_PICKUP'])
    assert.equal(canSchedule(order(s), true), true, s);
  for (const s of ['PENDING_APPROVAL', 'COLLECTED', 'COMPLETED', 'REJECTED', 'CANCELLED'])
    assert.equal(canSchedule(order(s), true), false, s);
  assert.equal(canSchedule(order('CONFIRMED'), false), false);
  assert.match(collectionDay('2027-01-05', 'en'), /5 Jan 2027/);
});

test('an order whose money has all gone back can only be cancelled; a collected one is still completed', () => {
  for (const status of ['PROCESSING', 'STOCK_EXCEPTION', 'ON_HOLD', 'READY_FOR_PICKUP'])
    assert.deepEqual(orderActions({ ...order(status), paymentStatus: 'REFUNDED' }, { canWrite: true }), ['cancel']);
  assert.deepEqual(orderActions({ ...order('COLLECTED'), paymentStatus: 'REFUNDED' }, { canWrite: true }), ['complete']);
  assert.deepEqual(orderActions({ ...order('PROCESSING'), paymentStatus: 'PARTIALLY_REFUNDED' }, { canWrite: true }), [
    'ready_for_pickup',
    'hold',
  ]);
});
