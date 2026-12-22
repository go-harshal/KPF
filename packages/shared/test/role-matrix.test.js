// GAP-02-01 (PRD 6.6): the outline of the role matrix, checked over every management operation that changes something. It reads the
// policy table itself, so a new grant that breaks the outline fails here. The engine can only narrow what the table gives.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OPERATIONS } from '../src/authz/operations.js';
import { POLICY } from '../src/authz/policy.js';

const writesOf = (role) =>
  Object.entries(OPERATIONS)
    .filter(([, o]) => o.kind === 'management' && o.m !== 'GET')
    .filter(([, o]) => (POLICY[o.fn]?.[role] ?? []).some((g) => g.levels.includes(o.level)))
    .map(([id, o]) => ({ id, ...o }));

test('a General Manager deletes nothing', () => {
  assert.deepEqual(
    writesOf('GENERAL_MANAGER').filter((o) => o.level === 'delete' || o.m === 'DELETE' || /_delete$|_remove$/.test(o.id)),
    [],
  );
});

test('an Assistant Manager changes tickets and nothing else', () => {
  const writes = writesOf('ASSISTANT_MANAGER');
  assert.ok(writes.length > 0);
  assert.deepEqual(
    writes.filter((o) => o.fn !== 'tickets').map((o) => o.id),
    [],
  );
});

test('Marketing publishes and approves nothing, and deletes nothing', () => {
  const writes = writesOf('MARKETING');
  assert.ok(writes.length > 0);
  assert.deepEqual(
    writes
      .filter((o) => o.approval || o.level === 'delete' || o.level === 'decide' || /publish|approve|reject/.test(o.id))
      .map((o) => o.id),
    [],
  );
});
