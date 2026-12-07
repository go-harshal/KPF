import test from 'node:test';
import assert from 'node:assert/strict';
import { problem, formatPaise, toPaise } from '../src/index.js';

test('formatPaise is exact', () => {
  assert.equal(formatPaise(0), '0.00');
  assert.equal(formatPaise(5), '0.05');
  assert.equal(formatPaise(12345), '123.45');
});
test('toPaise rejects floats, negatives and unsafe integers', () => {
  for (const v of [1.5, -1, Number.MAX_SAFE_INTEGER + 1, NaN, '5']) assert.throws(() => toPaise(v), RangeError);
});
test('problem body has the required contract fields', () => {
  const p = problem({ status: 404, code: 'NOT_FOUND', title: 'Not found', requestId: 'r1' });
  for (const k of ['type', 'title', 'status', 'code', 'requestId']) assert.ok(k in p);
  assert.ok(!('detail' in p));
});
