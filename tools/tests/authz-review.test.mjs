import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { build, OPEN_QUESTIONS } from '../authz/generate-review.mjs';

test('docs/AUTHZ_POLICY_REVIEW.md is current (regenerate with: node tools/authz/generate-review.mjs --write)', () => {
  assert.equal(fs.readFileSync('docs/AUTHZ_POLICY_REVIEW.md', 'utf8'), build());
});

test('the frozen draft.1 role baseline covers every operation and open questions are uniquely numbered', () => {
  const base = JSON.parse(fs.readFileSync('docs/generated/contract-roles-v1.1.0-draft.1.json', 'utf8'));
  assert.equal(Object.keys(base.roles).length, 234);
  const ids = OPEN_QUESTIONS.map((q) => q[0]);
  assert.equal(new Set(ids).size, ids.length);
  for (const [, title, text] of OPEN_QUESTIONS) assert.ok(title.length > 3 && text.length > 40);
});
