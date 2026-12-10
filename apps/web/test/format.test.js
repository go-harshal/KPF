import test from 'node:test';
import assert from 'node:assert/strict';
import { dayStart, formatCount, formatDay, formatKpi, formatPaise } from '../lib/format.js';

test('formatPaise splits rupees and paise with integers and groups the Indian way', () => {
  assert.equal(formatPaise(0), '₹0.00');
  assert.equal(formatPaise(5), '₹0.05');
  assert.equal(formatPaise(99), '₹0.99');
  assert.equal(formatPaise(12345678), '₹1,23,456.78');
  assert.equal(formatPaise(10000000), '₹1,00,000.00');
  assert.equal(formatPaise('12345678'), '₹1,23,456.78');
});

test('formatPaise is exact for amounts a floating point number would blur', () => {
  assert.equal(formatPaise('900719925474099199'), '₹9,00,71,99,25,47,40,991.99');
  assert.equal(formatPaise(-250), '-₹2.50');
});

test('formatPaise and formatCount refuse anything that is not a whole number', () => {
  for (const bad of [1.5, NaN, Infinity, '1.5', 'abc', '', null, undefined, {}, '12345678901234567890'])
    assert.equal(formatPaise(bad), '-', String(bad));
  assert.equal(formatCount(1.5), '-');
  assert.equal(formatCount(null), '-');
});

test('formatCount groups digits; formatKpi follows the declared format and does not guess an unknown one', () => {
  assert.equal(formatCount(1234567), '12,34,567');
  assert.equal(formatKpi({ format: 'NUMBER', value: 128 }), '128');
  assert.equal(formatKpi({ format: 'CURRENCY', value: 240000 }), '₹2,400.00');
  assert.equal(formatKpi({ format: 'PERCENT', value: 12.5 }), '12.5');
  assert.equal(formatKpi({ format: 'DURATION', value: undefined }), '-');
});

test('formatDay shows the same calendar day whatever the machine time zone is', () => {
  assert.match(formatDay('2026-04-01', 'en'), /1 Apr 2026/);
  assert.match(formatDay('2026-03-31', 'en'), /31 Mar 2026/);
  assert.equal(formatDay('2026-13-40x', 'en'), '');
  assert.equal(formatDay(undefined, 'en'), '');
});

test('dayStart gives the start of an India-time day, the next day with plusDays, and nothing for bad input', () => {
  assert.equal(dayStart('2026-12-10'), '2026-12-09T18:30:00.000Z');
  assert.equal(dayStart('2026-12-10', 1), '2026-12-10T18:30:00.000Z');
  assert.equal(dayStart(''), undefined);
  assert.equal(dayStart('10/12/2026'), undefined);
  assert.equal(dayStart('2026-13-40'), undefined);
});
