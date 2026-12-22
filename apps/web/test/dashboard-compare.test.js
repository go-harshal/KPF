import test from 'node:test';
import assert from 'node:assert/strict';
import { changeText } from '../lib/dashboard-compare.js';
import { messages } from '../lib/i18n.js';

test('a change is said in words: percent for counts, points for percentages, nothing invented from zero (D-0301)', () => {
  const t = messages.en;
  const say = (value, previous, format = 'NUMBER') => changeText({ value, previous, format }, t);
  assert.equal(say(15, 10), 'up 50%');
  assert.equal(say(5, 10), 'down 50%');
  assert.equal(say(10, 10), 'no change');
  assert.equal(say(3, 0), 'up');
  assert.equal(say(40, 55, 'PERCENT'), 'down 15 points');
  for (const k of [
    'dash_compare',
    'dash_comparedWith',
    'dash_sameElapsed',
    'dash_before',
    'dash_same',
    'dash_up',
    'dash_down',
    'dash_points',
  ])
    assert.ok(messages.hi[k], k);
});
