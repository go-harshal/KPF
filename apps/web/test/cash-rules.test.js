import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CASH_AWAITING,
  bankBody,
  canRecordCash,
  cashBody,
  cashFailure,
  collectBody,
  decisionRequest,
  entryActions,
  withdrawBody,
} from '../lib/cash-rules.js';
import { orderActions } from '../lib/order-actions.js';

const order = { id: 'o1', status: 'PAYMENT_PENDING', totalPaise: 68500 };

test('cash is offered only to someone who may, for an unpaid order that waits for payment', () => {
  assert.equal(canRecordCash(order, { canCash: true }), true);
  assert.equal(canRecordCash({ ...order, paymentStatus: 'FAILED' }, { canCash: true }), true);
  assert.equal(canRecordCash(order, { canCash: false }), false);
  for (const paymentStatus of ['CAPTURED', CASH_AWAITING, 'CAPTURED_REFUND_REQUIRED'])
    assert.equal(canRecordCash({ ...order, paymentStatus }, { canCash: true }), false, paymentStatus);
  for (const status of ['PENDING_APPROVAL', 'CONFIRMED', 'PROCESSING', 'CANCELLED'])
    assert.equal(canRecordCash({ ...order, status }, { canCash: true }), false, status);
  assert.equal(canRecordCash(null, { canCash: true }), false);
});

test('the amount sent is the order total, the time is now, and a receipt number is required', () => {
  const now = new Date('2026-12-22T10:00:00Z');
  assert.deepEqual(cashBody(order, { receipt: ' CB-1 ', note: '' }, now).body, {
    orderId: 'o1',
    amountPaise: 68500,
    currency: 'INR',
    receiptReference: 'CB-1',
    collectedAt: '2026-12-22T10:00:00.000Z',
  });
  assert.equal(cashBody(order, { receipt: 'CB-1', note: ' paid by son ' }, now).body.note, 'paid by son');
  assert.equal('receiptReference' in cashBody(order, { receipt: '  ' }, now).body, false); // the server decides if one is needed
  assert.equal(cashBody(order, { receipt: 'x'.repeat(61) }, now).problem, 'receipt');
  assert.equal(cashBody(order, { receipt: 'x', note: 'n'.repeat(501) }, now).problem, 'note');
});

test('a withdrawal needs a reason and a bank number has a length', () => {
  assert.equal(withdrawBody('ab').problem, 'reason');
  assert.deepEqual(withdrawBody(' wrong order ').body, { reason: 'wrong order' });
  assert.equal(bankBody('123', 2).problem, 'bank');
  assert.deepEqual(bankBody(' UTR123 ', 2).body, { bankTransactionNumber: 'UTR123', expectedVersion: 2 });
});

test('each failure has its own message', () => {
  assert.equal(cashFailure({ status: 403, code: 'STEP_UP_CANCELLED' }), 'cancelled');
  assert.equal(cashFailure({ status: 409, code: 'COUNTER_CASH_OFF' }), 'off');
  assert.equal(cashFailure({ status: 409, code: 'INSUFFICIENT_STOCK' }), 'stock');
  assert.equal(cashFailure({ status: 409, code: 'CASH_NOT_AWAITING' }), 'changed');
  assert.equal(cashFailure({ status: 403 }), 'denied');
  assert.equal(cashFailure({ status: 422 }), 'invalid');
  assert.equal(cashFailure({ status: 500 }), 'failed');
});

test('collected cash names the invoice; decisions carry what the server needs', () => {
  const o = { id: 'o1', totalPaise: 5000, invoiceId: 'i1' };
  const made = collectBody(o, { receipt: 'MK-1', note: '', evidence: ['a1'], location: { latitude: 22.9, longitude: 76 } }).body;
  assert.deepEqual([made.invoiceId, made.amountPaise, made.evidenceAssetIds], ['i1', 5000, ['a1']]);
  assert.equal('receiptReference' in collectBody(o, { receipt: ' ' }).body, false);
  const row = { status: 'PENDING_APPROVAL', version: 3, approvalMode: 'APPROVER_REQUIRED' };
  assert.deepEqual(decisionRequest('approve', row), { body: { decision: 'APPROVE' }, ifMatch: '"3"' });
  assert.deepEqual(decisionRequest('reject', row, { text: ' not in ' }).body, { decision: 'REJECT', reason: 'not in' });
  assert.deepEqual(decisionRequest('reverse', row, { text: 'fake' }).body, { reason: 'fake', expectedVersion: 3 });
  assert.equal(decisionRequest('dispute', row, { text: 'no' }).problem, 'reason');
  assert.equal('receiptReference' in decisionRequest('correct', row, { text: 'fixed', receipt: '' }).body, false);
});

test('each role is offered only its own steps on an entry', () => {
  const gm = { canDecide: true };
  const sa = { canDecide: true, canCorrect: true, canWithdraw: true, canBank: true };
  assert.deepEqual(entryActions({ status: 'PENDING_APPROVAL' }, gm), ['approve', 'reject', 'dispute']);
  assert.deepEqual(entryActions({ status: 'DISPUTED' }, sa), ['reject', 'correct']);
  assert.deepEqual(entryActions({ status: 'APPROVED', approvalMode: 'WAIVED_SUPER_ADMIN_COUNTER' }, sa), ['reverse', 'bank']);
  assert.deepEqual(entryActions({ status: 'PENDING_CUSTOMER_CONFIRMATION' }, sa), ['withdraw']);
  assert.deepEqual(entryActions({ status: 'PENDING_APPROVAL' }, {}), []);
});

test('an open or reversed cash entry and an issued invoice limit what staff can do with the order', () => {
  const can = (order) => orderActions(order, { canWrite: true });
  assert.deepEqual(can({ status: 'PAYMENT_PENDING', paymentStatus: 'CASH_PENDING_APPROVAL' }), []);
  assert.deepEqual(can({ status: 'ON_HOLD', paymentStatus: 'CASH_REVERSED' }), ['cancel']);
  assert.deepEqual(can({ status: 'PAYMENT_PENDING', invoiceId: 'i1' }), ['cancel']);
  assert.deepEqual(can({ status: 'COLLECTED', paymentStatus: 'CASH_DISPUTED' }), ['complete']);
});
