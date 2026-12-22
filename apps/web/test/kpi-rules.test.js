import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_CARDS, add, currentIds, kpiFailure, move, preferencesBody, remove, sameList, hiddenFrom } from '../lib/kpi-rules.js';

test('the current choice is the cards on the dashboard, in order', () => {
  assert.deepEqual(currentIds([{ id: 'a' }, { id: 'b' }]), ['a', 'b']);
  assert.deepEqual(currentIds(undefined), []);
});

test('moving a card swaps it with its neighbour and stops at the ends', () => {
  assert.deepEqual(move(['a', 'b', 'c'], 1, -1), ['b', 'a', 'c']);
  assert.deepEqual(move(['a', 'b', 'c'], 1, 1), ['a', 'c', 'b']);
  const same = ['a', 'b'];
  assert.equal(move(same, 0, -1), same);
  assert.equal(move(same, 1, 1), same);
  assert.equal(move(same, 5, 1), same);
  assert.deepEqual(same, ['a', 'b']); // never changed in place
});

test('adding puts a card last; repeats, unknown cards and a full list are refused quietly', () => {
  const cat = [{ id: 'a' }, { id: 'b' }];
  assert.deepEqual(add(['a'], 'b', cat), ['a', 'b']);
  assert.deepEqual(add(['a'], 'a', cat), ['a']);
  assert.deepEqual(add(['a'], 'zzz', cat), ['a']);
  const full = Array.from({ length: MAX_CARDS }, (_, i) => `k${i}`);
  assert.equal(add(full, 'b', [...cat]), full);
  assert.deepEqual(remove(['a', 'b'], 'a'), ['b']);
  assert.ok(sameList(['a', 'b'], ['a', 'b']) && !sameList(['a', 'b'], ['b', 'a']) && !sameList(['a'], ['a', 'b']));
});

test('the body carries the chosen cards and their positions', () => {
  assert.deepEqual(preferencesBody(['x', 'y']), {
    selectedKpiIds: ['x', 'y'],
    layout: [
      { kpiId: 'x', position: 0 },
      { kpiId: 'y', position: 1 },
    ],
  });
  assert.deepEqual(preferencesBody([]), { selectedKpiIds: [], layout: [] });
});

test('answers map to a text key', () => {
  assert.equal(kpiFailure(412), 'changed');
  assert.equal(kpiFailure(403), 'denied');
  assert.equal(kpiFailure(401), 'signedOut');
  assert.equal(kpiFailure(422), 'invalid');
  assert.equal(kpiFailure(0), 'network');
  assert.equal(kpiFailure(500), 'failed');
});

test('the saved setting lists, per role, only the figures whose box is not ticked', () => {
  const catalogue = [
    { id: 'a', roles: ['SUPER_ADMIN', 'GENERAL_MANAGER', 'MARKETING'] },
    { id: 'b', roles: ['SUPER_ADMIN', 'GENERAL_MANAGER'] },
  ];
  assert.deepEqual(
    hiddenFrom(catalogue, () => true),
    { hidden: {} },
  );
  assert.deepEqual(
    hiddenFrom(catalogue, (role, id) => !(role === 'MARKETING' || id === 'b')),
    { hidden: { GENERAL_MANAGER: ['b'], MARKETING: ['a'] } },
    'a figure a role never had is not listed for it',
  );
});
