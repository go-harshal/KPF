import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { OUTPUT, render } from '../docs/data-model.mjs';

test('the data model document matches the collections the database is set up with', async () => {
  assert.equal(await readFile(OUTPUT, 'utf8'), render(), 'run: npm run docs:data-model');
});
