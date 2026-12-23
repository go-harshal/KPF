import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canCheckPayment, canRefundPayment, checkRefund, paymentFailure, refundableLeft } from '../lib/payment-rules.js';

const payment = (status, extra = {}) => ({ id: 'pm1', status, amountPaise: 68500, ...extra });

test('only money that arrived can be refunded; only an unsettled payment is worth asking about', () => {
  assert.deepEqual(
    ['CREATED', 'AUTHORIZED', 'CAPTURED', 'REFUND_PENDING', 'PARTIALLY_REFUNDED', 'REFUNDED', 'FAILED'].map((s) =>
      canRefundPayment(payment(s)),
    ),
    [false, false, true, true, true, false, false],
  );
  assert.equal(canCheckPayment(payment('CREATED')), true);
  assert.equal(canCheckPayment(payment('REFUND_PENDING')), true);
  assert.equal(canCheckPayment(payment('CAPTURED')), false);
});

test('a refund is checked in rupees against what is left, with a reason', () => {
  const p = payment('PARTIALLY_REFUNDED', { refundedPaise: 8500 });
  assert.equal(refundableLeft(p), 60000);
  assert.deepEqual(checkRefund(p, '600', ' damaged stock ').body, { paymentId: 'pm1', amountPaise: 60000, reason: 'damaged stock' });
  assert.deepEqual(checkRefund(p, '600.01', 'damaged stock').problems, ['AMOUNT_TOO_LARGE']);
  for (const bad of ['', '0.99', 'ten', '1.234']) assert.deepEqual(checkRefund(p, bad, 'damaged stock').problems, ['AMOUNT_NOT_VALID']);
  assert.deepEqual(checkRefund(p, '1', 'no').problems, ['REASON_LENGTH']);
});

test('each failure has its own words', () => {
  assert.equal(paymentFailure({ status: 0 }), 'network');
  assert.equal(paymentFailure({ status: 503, code: 'PAYMENTS_NOT_CONFIGURED' }), 'PAYMENTS_NOT_CONFIGURED');
  assert.equal(paymentFailure({ status: 409, code: 'REFUND_TOO_LARGE' }), 'REFUND_TOO_LARGE');
  assert.equal(paymentFailure({ status: 409, code: 'VERSION_MISMATCH' }), 'changed');
  assert.equal(paymentFailure({ status: 403, code: 'STEP_UP_CANCELLED' }), 'cancelled');
  assert.equal(paymentFailure({ status: 500 }), 'failed');
});
