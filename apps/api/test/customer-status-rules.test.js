import test from 'node:test';
import assert from 'node:assert/strict';
import { orderRules } from '@kpf/shared';
import { CUSTOMER_STATUS_ACTIONS, HOLDABLE_ORDER_STATUSES, statusChangeProblem } from '../src/services/customer-status-service.js';

test('P1-505 a customer can be suspended or deactivated only from the states the PRD allows, and reactivated only from Suspended or Deactivated', () => {
  const cases = [
    ['suspend', 'ACTIVE', 'APPROVED', null],
    ['suspend', 'SUSPENDED', 'APPROVED', 'STATUS_NOT_ALLOWED'],
    ['suspend', 'PENDING_APPROVAL', 'PENDING', 'STATUS_NOT_ALLOWED'],
    ['suspend', 'DEACTIVATED', 'APPROVED', 'STATUS_NOT_ALLOWED'],
    ['deactivate', 'ACTIVE', 'APPROVED', null],
    ['deactivate', 'SUSPENDED', 'APPROVED', null],
    ['deactivate', 'DEACTIVATED', 'APPROVED', 'STATUS_NOT_ALLOWED'],
    ['deactivate', 'REJECTED', 'REJECTED', 'STATUS_NOT_ALLOWED'],
    ['reactivate', 'SUSPENDED', 'APPROVED', null],
    ['reactivate', 'DEACTIVATED', 'APPROVED', null],
    ['reactivate', 'ACTIVE', 'APPROVED', 'STATUS_NOT_ALLOWED'],
    ['reactivate', 'DEACTIVATED', 'REJECTED', 'NEVER_APPROVED'],
    ['reactivate', 'DEACTIVATED', 'PENDING', 'NEVER_APPROVED'],
    ['delete', 'ACTIVE', 'APPROVED', 'UNKNOWN_ACTION'],
  ];
  for (const [action, status, approval, expected] of cases)
    assert.equal(statusChangeProblem({ action, status, approval }), expected, `${action} ${status} ${approval}`);
  assert.deepEqual(Object.keys(CUSTOMER_STATUS_ACTIONS), ['suspend', 'deactivate', 'reactivate']);
});

test('P1-512 only orders still moving are put on hold: never finished, rejected, already held or in a stock exception', () => {
  for (const s of HOLDABLE_ORDER_STATUSES) assert.ok(orderRules.ORDER_STATUSES.includes(s), s);
  for (const s of ['COMPLETED', 'CANCELLED', 'REJECTED', 'COLLECTED', 'ON_HOLD', 'STOCK_EXCEPTION', 'PLACED'])
    assert.ok(!HOLDABLE_ORDER_STATUSES.includes(s), s);
  assert.deepEqual([...HOLDABLE_ORDER_STATUSES], ['PENDING_APPROVAL', 'CONFIRMED', 'PAYMENT_PENDING', 'PROCESSING', 'READY_FOR_PICKUP']);
});
