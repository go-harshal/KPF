// The application's database role (SEC-039). The real refusal is checked against a secured server by tools/e2e/app-user.mjs; here
// the list itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { APPEND_ONLY, appRolePrivileges, atlasCommand } from '../src/db/app-role.js';
import { COLLECTION_SPECS } from '../src/db/indexes.js';

const privileges = appRolePrivileges('kpf');
const actionsOn = (name) => privileges.find((p) => p.resource.collection === name)?.actions;

test('every collection is listed once, and the role grants nothing database-wide but listing', () => {
  const names = privileges.map((p) => p.resource.collection);
  assert.equal(new Set(names).size, names.length);
  assert.deepEqual(names.filter(Boolean).sort(), COLLECTION_SPECS.map((s) => s.name).sort());
  assert.deepEqual(actionsOn(''), ['listCollections']);
});

test('evidence can be added to and read, never changed or removed', () => {
  for (const name of APPEND_ONLY) assert.deepEqual(actionsOn(name), ['find', 'insert'], name);
  assert.deepEqual(actionsOn('carts'), ['find', 'insert', 'update', 'remove']);
});

test('the Atlas command carries the same rights', () => {
  const command = atlasCommand('kpf');
  assert.ok(command.includes('INSERT@kpf.auditEvents'));
  assert.ok(!command.includes('UPDATE@kpf.auditEvents') && !command.includes('REMOVE@kpf.auditEvents'));
  assert.ok(command.includes('REMOVE@kpf.carts'));
});
