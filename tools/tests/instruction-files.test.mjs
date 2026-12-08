import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// The project instruction file and the PRD must not contradict the owner rulings of 2026-12-08 (D-0067, D-0070, D-0073).
// Owner 2026-12-08 17:08 IST: "Update all the required files according to the decisions made." (D-0081). The same files are checked below.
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

const read = (p) => fs.readFileSync(p, 'utf8');

test('the payment-ledger skill states counter cash without approval and the manual bank transaction number (D-0079, D-0081)', () => {
  const skill = read('.claude/skills/kpf-payment-ledger/SKILL.md');
  assert.match(skill, /Counter cash entered by Super Admin needs no approval/);
  assert.match(skill, /bank transaction number/);
  assert.match(skill, /never describe it as verified/);
  assert.doesNotMatch(
    skill,
    /Cash request is Marketing-user initiated, invoice-bound, amount immutable, customer in-app confirmed, collector identity recorded, assigned GM\/Super Admin approval/,
  );
});

test('the nextjs-admin skill no longer says General Manager cannot modify base prices', () => {
  assert.doesNotMatch(read('.claude/skills/kpf-nextjs-admin/SKILL.md'), /GM cannot modify base prices/);
});

test('the Blueprint carries the amendment banner and none of the superseded base-price, audit-log or SMS rules (D-0081)', () => {
  const bp = read('02_architecture_and_data/Kunal_Poultry_Farms_Technical_Architecture_and_Implementation_Blueprint_v1.0.md');
  assert.match(bp, /\*\*Amended 8 December 2026 \(owner\)\.\*\*/);
  for (const stale of [
    /Super Admin alone changes base prices/,
    /GM no base-price edit access/,
    /Only SA can create\/edit base price/,
    /GM cannot modify base prices;/,
    /Audit log \(Super Admin only\)/,
    /Pricing matrix \(Super Admin only\)/,
    /\| SA only; audit access itself logged \|/,
    /DLT-registered SMS Provider/,
  ])
    assert.doesNotMatch(bp, stale, String(stale));
  assert.match(bp, /bank-transaction-number/);
});

test('OpenAPI v1.0 is marked superseded and no longer states that only Super Admin manages base prices (D-0081)', () => {
  const y = read('03_api_contract/KPF_OpenAPI_3.1.1_Complete_Contract_v1.0.yaml');
  assert.match(y, /SUPERSEDED BY v1\.1 \(draft\)/);
  assert.doesNotMatch(y, /Super Admin only; no GM base-price modification/);
  assert.doesNotMatch(y, /only Super Admin manages base prices/);
  // the v1.1 description must not inherit the v1.0 banner
  assert.doesNotMatch(read('03_api_contract/KPF_OpenAPI_3.1.1_Complete_Contract_v1.1.yaml'), /SUPERSEDED BY v1\.1/);
});

test('the design screens no longer say base price is Super Admin only or that only Super Admin searches the audit log (D-0081)', () => {
  for (const f of [
    '04_design_reference/admin_web_screens/A10_price_matrix_editor.svg',
    '04_design_reference/admin_web_screens/A23_audit_viewer.svg',
    '04_design_reference/admin_web_screens/A17_payments_and_cash_approvals.svg',
    '04_design_reference/admin_web_screens/A06_geography_master.svg',
    '04_design_reference/overview/KPF_Admin_All_Screens_Overview.svg',
  ]) {
    const t = read(f);
    assert.doesNotMatch(t, /Base price is managed only by Super Admin/, f);
    assert.doesNotMatch(t, /Super Admin can search and export\./, f);
    assert.doesNotMatch(t, /Approver cannot edit amount or approve own request\./, f);
    assert.doesNotMatch(t, /PIN code\. Super Admin only\./, f);
  }
  assert.match(read('04_design_reference/DESIGN_DELTAS_2026-12-08.md'), /Not redrawn/);
});
