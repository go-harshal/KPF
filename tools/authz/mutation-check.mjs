// Mutation check for the authorisation engine: deliberately break one rule at a time and confirm the tests fail.
//   node tools/authz/mutation-check.mjs
// Exit 0 only if every mutant is killed. The engine file is restored afterwards (also on error).
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const FILE = 'packages/shared/src/authz/engine.js';
const TESTS = ['packages/shared/test/authz-engine.test.js'];
const MUTANTS = [
  ['self-approval check removed', 'if (r.createdBy === p.id || r.requestedBy === p.id) {', 'if (false) {'],
  ['Marketing intersection becomes union', 'rec.onboardedBy === p.id && rec.pins.some', 'rec.onboardedBy === p.id || rec.pins.some'],
  ['customer ownership check removed', 'if (ctx.resource.ownerId !== p.id) return', 'if (false) return'],
  ['step-up window ignored', 'if (!Number.isFinite(age) || age < 0 || age > windowSeconds * 1000) {', 'if (false) {'],
  ['step-up accepts timestamps from the future', 'age < 0 || age >', 'age >'],
  ['mandatory MFA ignored', 'p.mfaVerified !== true && op.preMfa !== true', 'false'],
  ['non-grantable rule ignored', '!rule.onlyRoles.includes(targetRole)', 'false'],
  ['explicit deny ignored', 'return p.deniesEffective.some(', 'return false && p.deniesEffective.some('],
  ['customer status gate removed', 'if (!CUSTOMER_STATUS_ACCESS[p.status].includes(op.gate))', 'if (false)'],
  ['inactive management account allowed', "if (p.status !== 'active')", 'if (false)'],
  ['deprecated operation allowed', "if (op.kind === 'deprecated') return", 'if (false) return'],
  ['conditions not evaluated', 'const failed = conds.find((c) => !c.check(p, ctx));', 'const failed = undefined;'],
  ['hand-off draft binding removed', 'ctx.resource.draftId !== p.draftId', 'false'],
  ['OWN_CREATED scope always true', 'isStr(rec.createdBy) && rec.createdBy === p.id', 'true'],
  ['customer upload purposes unchecked', '!op.purposes.includes(ctx.purpose)', 'false'],
  ['canGrant allows escalation beyond own rights', 'if (!held ||', 'if (false ||'],
  ['canGrant allows granting to self', 'if (target.id === ap.id)', 'if (false)'],
  ['level algebra accepts any level', 'granted === wanted ||', 'true ||'],
  ['principal kind not checked', '!allowedKinds.includes(p.kind)', 'false'],
  ['Marketing list filter drops the PIN predicate', 'pins: [...(Array.isArray(p.assignedPins) ? p.assignedPins : [])]', 'pins: []'],
  [
    'offer condition accepts any creator (Q-15)',
    'check: (p, ctx) => ADMIN_OFFER_ROLES.includes(ctx.resource?.createdByRole),',
    'check: () => true,',
  ],
  [
    'offer condition drops Super Admin offers (Q-15)',
    "const ADMIN_OFFER_ROLES = Object.freeze(['SUPER_ADMIN', 'GENERAL_MANAGER']);",
    "const ADMIN_OFFER_ROLES = Object.freeze(['GENERAL_MANAGER']);",
  ],
  ['rights gate opened to Deactivated customers (Q-07)', 'DEACTIVATED: Object.freeze([]),', "DEACTIVATED: Object.freeze(['rights']),"],
  [
    'rights gate removed from Pending customers (Q-07)',
    "PENDING_APPROVAL: Object.freeze(['profile', 'session', 'rights']),",
    "PENDING_APPROVAL: Object.freeze(['profile', 'session']),",
  ],
  [
    'critical tier uses the standard window',
    "tier === 'critical' ? criticalStepUpMaxAgeSeconds : stepUpMaxAgeSeconds",
    'stepUpMaxAgeSeconds',
  ],
  [
    'permission changes (ctx.sensitive) no longer critical',
    "ctx.sensitive === true || (op.stepUp === 'critical' && forManagement)",
    "op.stepUp === 'critical' && forManagement",
  ],
  ['critical operations skip step-up', "ctx.sensitive === true || (op.stepUp === 'critical' && forManagement)", 'ctx.sensitive === true'],
  ['standard step-up operations skip step-up', ': op.stepUp === true && forManagement', ': false && forManagement'],
  ['counter-cash approval waiver given to every role', 'op.approvalWaivedFor.includes(mp.role)', 'true'],
  ['management preview filter dropped', 'if (decision.allow && op.preview) {', 'if (false) {'],
  [
    'base-price preview returns more than base prices',
    "{ kind: 'basePricePreview', baseOnly: true }",
    "{ kind: 'basePricePreview', baseOnly: false }",
  ],
  [
    'upload completion not limited to the uploader',
    'if (own) return wrap(own);\n      const purpose = ctx.resource.purpose;',
    'const purpose = ctx.resource.purpose;',
  ],
  [
    'upload completion ignores the role upload right',
    "fns.find((f) => !explicitlyDenied(mp, f, 'create') && candidateGrants(mp, f, 'create').length > 0)",
    'fns.find(() => true)',
  ],
  [
    'management calls to a customer operation without a definition allowed',
    "if (!isObj(op.management)) return wrap(deny(DENY.WRONG_PRINCIPAL, 'A management session cannot call this operation.'));",
    '',
  ],
  [
    'Draft accounts given customer access (OPEN-8)',
    'DRAFT: Object.freeze([]),',
    "DRAFT: Object.freeze(['profile', 'session', 'rights', 'active']),",
  ],
  [
    'Pending-email accounts given customer access (OPEN-8)',
    'PENDING_EMAIL_VERIFICATION: Object.freeze([]),',
    "PENDING_EMAIL_VERIFICATION: Object.freeze(['profile', 'session', 'rights', 'active']),",
  ],
  [
    'approval ops no longer need the record',
    "const needsRecord = conds.length > 0 || gr.scope !== 'ALL' || isApproval;",
    "const needsRecord = conds.length > 0 || gr.scope !== 'ALL';",
  ],
];

const original = fs.readFileSync(FILE, 'utf8');
let survived = 0;
const rows = [];
try {
  for (const [name, from, to] of MUTANTS) {
    if (!original.includes(from)) throw new Error(`mutation target not found (engine changed?): ${name}`);
    fs.writeFileSync(FILE, original.replace(from, to));
    const r = spawnSync(process.execPath, ['--test', ...TESTS], { encoding: 'utf8' });
    const killed = r.status !== 0;
    if (!killed) survived++;
    rows.push(`${killed ? 'KILLED  ' : 'SURVIVED'}  ${name}`);
  }
} finally {
  fs.writeFileSync(FILE, original);
}
console.log(rows.join('\n'));
console.log(`\n${MUTANTS.length - survived}/${MUTANTS.length} mutants killed, ${survived} survived`);
const clean = spawnSync(process.execPath, ['--test', ...TESTS], { encoding: 'utf8' });
console.log(`unmutated engine: tests ${clean.status === 0 ? 'pass' : 'FAIL'}`);
process.exit(survived === 0 && clean.status === 0 ? 0 : 1);
