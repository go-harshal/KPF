import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// The project instruction file and the PRD must not contradict the owner rulings of 2026-12-08 (D-0067, D-0070, D-0073).
// The kpf-nextjs-admin skill is NOT checked here: the owner approved editing CLAUDE.md only (D-0075), so the skill is still stale (SEC-039).
const claude = fs.readFileSync('CLAUDE.md', 'utf8');
const prd = fs.readFileSync('01_source_of_truth/Kunal_Poultry_Farms_PRD_v2.0_Final.md', 'utf8');

test('CLAUDE.md states the owner ruling on base prices and counter cash', () => {
  assert.doesNotMatch(claude, /Super Admin alone edits base prices/);
  assert.match(claude, /Super Admin and General Manager create, edit and publish base prices/);
  assert.match(claude, /counter cash recorded by Super Admin needs no approval/);
});

test('the PRD no longer says only Super Admin edits or publishes base prices, and carries the amendment log', () => {
  assert.doesNotMatch(prd, /Super Admin alone creates\/modifies base prices/);
  assert.doesNotMatch(prd, /General Manager cannot create or modify base product prices/);
  assert.doesNotMatch(prd, /Only Super Admin may create\/modify base price records/);
  assert.match(prd, /## Appendix E – Owner amendment log, 8 December 2026/);
  assert.match(prd, /General Manager publishes base prices too/);
  for (let i = 1; i <= 19; i++) assert.match(prd, new RegExp(`\\| Q-${String(i).padStart(2, '0')} \\|`), `Appendix E lists Q-${i}`);
});
