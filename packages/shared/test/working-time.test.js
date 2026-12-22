import { test } from 'node:test';
import assert from 'node:assert/strict';
import { workingTime as w } from '../src/index.js';

// India time written with its offset; 2027-01-04 is a Monday.
const at = (text) => new Date(`${text}+05:30`);
const office = { days: ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'], from: '10:00', to: '18:00' };
const due = (start, hours, calendar, closed) => w.addHours(at(start), hours, calendar, closed)?.toISOString();
const same = (text) => at(text).toISOString();

test('without working hours every hour counts', () => {
  assert.equal(due('2027-01-04T22:00:00', 5, null), same('2027-01-05T03:00:00'));
});

test('with working hours only those count, from the next opening when started outside them', () => {
  assert.equal(due('2027-01-04T11:00:00', 2, office), same('2027-01-04T13:00:00'));
  assert.equal(due('2027-01-04T16:00:00', 4, office), same('2027-01-05T12:00:00'), 'two hours today, two tomorrow');
  assert.equal(due('2027-01-04T06:00:00', 1, office), same('2027-01-04T11:00:00'), 'before opening');
  assert.equal(due('2027-01-04T20:00:00', 1, office), same('2027-01-05T11:00:00'), 'after closing');
  assert.equal(due('2027-01-04T10:00:00', 8, office), same('2027-01-04T18:00:00'), 'exactly a day ends at closing');
});

test('days that are not worked and closed dates are skipped', () => {
  assert.equal(due('2027-01-09T17:00:00', 2, office), same('2027-01-11T11:00:00'), 'Sunday is not worked');
  assert.equal(due('2027-01-04T17:00:00', 2, office, ['2027-01-05', '2027-01-06']), same('2027-01-07T11:00:00'));
});

test('a calendar that never opens gives no due time', () => {
  const closed = [];
  for (let d = Date.parse('2027-01-01'); closed.length < 3700; d += 86_400_000) closed.push(new Date(d).toISOString().slice(0, 10));
  assert.equal(w.addHours(at('2027-01-04T10:00:00'), 1, office, closed), null);
});
