// Mutation check for the authorisation engine: deliberately break one rule at a time and confirm the tests fail.
//   node tools/authz/mutation-check.mjs
// Exit 0 only if every mutant is killed. The engine file is restored afterwards (also on error).
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

const FILE = 'packages/shared/src/authz/engine.js';
const TESTS = ['packages/shared/test/authz-engine.test.js'];
// Mutants default to engine.js and the engine tests. A fourth element [file, tests] points a mutant at another source file.
const POLICY_FILE = 'packages/shared/src/authz/policy.js';
const OPS_FILE = 'packages/shared/src/authz/operations.js';
const PUBLIC_FILE = 'packages/shared/src/security/public-route-policy.js';
const PUBLIC_TESTS = ['packages/shared/test/public-route-policy.test.js'];
const UNIQ_FILE = 'packages/shared/src/security/uniqueness-keys.js';
const UNIQ_TESTS = ['packages/shared/test/uniqueness-keys.test.js'];
const LOCK_FILE = 'packages/shared/src/security/lockout.js';
const TOTP_FILE = 'packages/shared/src/security/totp.js';
const PW_FILE = 'packages/shared/src/security/password-policy.js';
const AUTH_TESTS = ['packages/shared/test/auth-policies.test.js', 'packages/shared/test/totp.test.js'];
const ROUTER_FILE = 'apps/api/src/http/operation-router.js';
const ROUTER_TESTS = ['apps/api/test/operation-router.test.js'];
const REDACT_FILE = 'apps/api/src/logging/redact.js';
const LOGGER_FILE = 'apps/api/src/logging/logger.js';
const ACCESS_LOG_FILE = 'apps/api/src/logging/access-log.js';
const LOG_TESTS = ['apps/api/test/logging.test.js'];
const STORAGE_FILE = 'apps/api/src/uploads/storage.js';
const INSPECT_FILE = 'apps/api/src/uploads/inspect.js';
const SCANNER_FILE = 'apps/api/src/uploads/scanner.js';
const ASSET_SERVICE_FILE = 'apps/api/src/services/asset-service.js';
const UPLOAD_POLICY_FILE = 'packages/shared/src/security/upload-policy.js';
const JOBS_FILE = 'apps/api/src/worker/jobs.js';
const UPLOAD_TESTS = ['apps/api/test/uploads.test.js'];
const UPLOAD_POLICY_TESTS = ['packages/shared/test/upload-policy.test.js', 'apps/api/test/uploads.test.js'];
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
  // counter cash bank transaction number (owner 2026-12-08, OPEN-13)
  [
    'General Manager given the right to enter the bank transaction number',
    '  cashBankReference: {\n    SUPER_ADMIN: [',
    "  cashBankReference: {\n    GENERAL_MANAGER: [g(['write'], 'ALL', OWN, 'mutant')],\n    SUPER_ADMIN: [",
    POLICY_FILE,
  ],
  [
    'bank transaction number rule removed from the non-grantable list',
    "    fn: 'cashBankReference',\n    levels: ['create', 'write', 'decide', 'override'],",
    "    fn: 'cashBankReference-mutant',\n    levels: ['create', 'write', 'decide', 'override'],",
    POLICY_FILE,
  ],
  // MFA reset (owner 2026-12-08 19:08 IST, OPEN-18)
  [
    'General Manager given the right to reset a management user MFA',
    '  managementMfaReset: {\n    SUPER_ADMIN: [',
    "  managementMfaReset: {\n    GENERAL_MANAGER: [g(['write'], 'ALL', OWN, 'mutant')],\n    SUPER_ADMIN: [",
    POLICY_FILE,
  ],
  [
    'MFA reset rule removed from the non-grantable list',
    "    fn: 'managementMfaReset',\n    levels: ['create', 'write', 'decide', 'override'],",
    "    fn: 'managementMfaReset-mutant',\n    levels: ['create', 'write', 'decide', 'override'],",
    POLICY_FILE,
  ],
  [
    'MFA reset needs no critical re-authentication',
    "    stepUp: 'critical', // removing a second factor",
    "    // stepUp: 'critical', // removing a second factor",
    OPS_FILE,
  ],
  [
    'bank transaction number needs no re-authentication',
    '    stepUp: true, // standard window; my choice',
    '    // stepUp: true, // standard window; my choice',
    OPS_FILE,
  ],
  // public account routes (PRD 7.4, D-0080)
  [
    'verify route may answer 404',
    "post_auth_email_verify: Object.freeze({\n    limits: Object.freeze([Object.freeze({ key: 'ip', max: 10, windowSeconds: HOUR })]),\n    cooldownSeconds: 0,\n    successStatus: 200,\n    statuses: Object.freeze([200, 400,",
    "post_auth_email_verify: Object.freeze({\n    limits: Object.freeze([Object.freeze({ key: 'ip', max: 10, windowSeconds: HOUR })]),\n    cooldownSeconds: 0,\n    successStatus: 200,\n    statuses: Object.freeze([200, 404, 400,",
    PUBLIC_FILE,
    PUBLIC_TESTS,
  ],
  [
    'success answer carries the account state',
    'return { requestId, message: routeOf(operationId).message };',
    "return { requestId, message: routeOf(operationId).message, status: 'EXISTS' };",
    PUBLIC_FILE,
    PUBLIC_TESTS,
  ],
  [
    'email budget ignored by the limiter',
    'if (w.count >= l.max) retryAfter',
    "if (l.key !== 'email' && w.count >= l.max) retryAfter",
    PUBLIC_FILE,
    PUBLIC_TESTS,
  ],
  ['cooldown ignored by the limiter', 'if (last && now < last.at + r.cooldownSeconds)', 'if (false && last)', PUBLIC_FILE, PUBLIC_TESTS],
  [
    'refused attempts are counted',
    'if (retryAfter > 0) return { allowed: false, retryAfterSeconds: retryAfter };',
    'if (retryAfter > 0) { for (const [k, w] of touched) store.set(k, { start: w.start, count: w.count + 1 }); return { allowed: false, retryAfterSeconds: retryAfter }; }',
    PUBLIC_FILE,
    PUBLIC_TESTS,
  ],
  [
    'purge default changed from the owner number',
    "default: 30,\n    min: 1,\n    max: 365,\n    source: 'owner'",
    "default: 90,\n    min: 1,\n    max: 365,\n    source: 'owner'",
    PUBLIC_FILE,
    PUBLIC_TESTS,
  ],
  // no repeat bank number, no duplicate mobile (owner 2026-12-08 17:46 IST)
  ['bank number key is case sensitive', 'raw.toUpperCase().replace', 'raw.replace', UNIQ_FILE, UNIQ_TESTS],
  ['bank number key keeps separators', "replace(/[^A-Z0-9]/g, '')", "replace(/[ ]/g, '')", UNIQ_FILE, UNIQ_TESTS],
  ['bank number key accepts fewer than 4 letters or digits', 'key.length >= 4 ? key : null', 'key', UNIQ_FILE, UNIQ_TESTS],
  ['mobile key keeps the +91 prefix', 'return m ? m[1] : null;', 'return m ? raw : null;', UNIQ_FILE, UNIQ_TESTS],
  ['mobile key accepts spaces', '/^(?:\\+91)?([0-9]{10})$/', '/^(?:\\+91)?([0-9 ]{10})$/', UNIQ_FILE, UNIQ_TESTS],
  ['sign-in lookup does not trim', 'const text = raw.trim();', 'const text = raw;', UNIQ_FILE, UNIQ_TESTS],
  ['sign-in lookup reads an email as a mobile number', "if (text.includes('@')) {", 'if (false) {', UNIQ_FILE, UNIQ_TESTS],
  [
    'sign-in lookup sends a mobile number to the email index',
    "return key === null ? null : { field: 'mobileKey', key };",
    "return key === null ? null : { field: 'emailKey', key };",
    UNIQ_FILE,
    UNIQ_TESTS,
  ],
  ['mobile key accepts a bare 91 prefix', '/^(?:\\+91)?([0-9]{10})$/', '/^(?:\\+?91)?([0-9]{10})$/', UNIQ_FILE, UNIQ_TESTS],
  ['mobile key accepts other lengths', '/^(?:\\+91)?([0-9]{10})$/', '/^(?:\\+91)?([0-9]{7,15})$/', UNIQ_FILE, UNIQ_TESTS],
  ['mobile pattern accepts other lengths', "'^(\\\\+91)?[0-9]{10}$'", "'^(\\\\+91)?[0-9]{7,15}$'", UNIQ_FILE, UNIQ_TESTS],
  // sign-in policies and the HTTP gate (owner 2026-12-08 18:25 IST, "the recommended")
  ['lockout never locks', 'if (failedCount < policy.threshold) return 0;', 'return 0;', LOCK_FILE, AUTH_TESTS],
  ['lockout threshold raised', 'threshold: 5,', 'threshold: 50,', LOCK_FILE, AUTH_TESTS],
  ['lockout does not double', 'policy.baseSeconds * 2 ** Math.min(doublings, 30)', 'policy.baseSeconds', LOCK_FILE, AUTH_TESTS],
  ['lockout has no cap', ', policy.maxSeconds);', ', Infinity);', LOCK_FILE, AUTH_TESTS],
  ['TOTP code can be used twice', 'same && s > lastAcceptedStep &&', 'same &&', TOTP_FILE, AUTH_TESTS],
  ['TOTP accepts an older step than the last used', 's > lastAcceptedStep', 's >= lastAcceptedStep', TOTP_FILE, AUTH_TESTS],
  ['TOTP window widened', 'window = 1,', 'window = 10,', TOTP_FILE, AUTH_TESTS],
  ['TOTP accepts any code', "if (typeof code !== 'string' ||", 'if (false ||', TOTP_FILE, AUTH_TESTS],
  ['password minimum lowered', 'export const PASSWORD_MIN = 12;', 'export const PASSWORD_MIN = 8;', PW_FILE, AUTH_TESTS],
  [
    'Super Admin password minimum lowered',
    'export const PASSWORD_MIN_SUPER_ADMIN = 14;',
    'export const PASSWORD_MIN_SUPER_ADMIN = 12;',
    PW_FILE,
    AUTH_TESTS,
  ],
  ['common-password list ignored', 'if (COMMON.has(squashed) || COMMON.has(stem))', 'if (false)', PW_FILE, AUTH_TESTS],
  ['password may contain the email name', 'if (local.length >= 4 && lower.includes(local))', 'if (false)', PW_FILE, AUTH_TESTS],
  ['CSRF check skipped', 'if (resolved.csrfOk === false)', 'if (false)', ROUTER_FILE, ROUTER_TESTS],
  ['denied request still reaches the handler', 'if (!decision.allow) {', 'if (false) {', ROUTER_FILE, ROUTER_TESTS],
  ['body not validated', 'if (rule?.hasBody && BODY_METHODS.has(op.m)) {', 'if (false) {', ROUTER_FILE, ROUTER_TESTS],
  ['rate limit not applied', 'if (!r.allowed)', 'if (false)', ROUTER_FILE, ROUTER_TESTS],
  ['log keeps the value of a secret-named field', 'if (looksLikeSecretName(key)) {', 'if (false) {', REDACT_FILE, LOG_TESTS],
  ['log keeps email addresses', 'out = out.replace(EMAIL, (_m, first, domain) => `${first}***@${domain}`);', '', REDACT_FILE, LOG_TESTS],
  ['log keeps mobile numbers', 'out = out.replace(MOBILE, (_m, _head, tail) => `XXXXXX${tail}`);', '', REDACT_FILE, LOG_TESTS],
  ['log keeps token-shaped strings', "out = out.replace(OPAQUE, (m) => (UUID.test(m) ? m : '[token]'));", '', REDACT_FILE, LOG_TESTS],
  [
    'caller can forge the time, level or service of a log line',
    'if (!RESERVED.has(k)) body[k] = v;',
    'body[k] = v;',
    LOGGER_FILE,
    LOG_TESTS,
  ],
  [
    'database error message is logged',
    "if (!database && typeof err?.message === 'string')",
    "if (typeof err?.message === 'string')",
    LOGGER_FILE,
    LOG_TESTS,
  ],
  [
    'refusals are not tagged as security events',
    'const REFUSALS = new Set([401, 403, 423, 429]);',
    'const REFUSALS = new Set([]);',
    ACCESS_LOG_FILE,
    LOG_TESTS,
  ],
  // private upload pipeline (D-0102)
  [
    'management upload owner check removed',
    '      const own = ownership(mp, { owned: true }, ctx);\n      if (own) return wrap(own);\n      const purpose = ctx.resource.purpose;',
    '      const purpose = ctx.resource.purpose;',
  ],
  [
    'upload bytes operation loses the upload-owner rule for management users',
    "    management: { uploadOwner: true }, // the bytes of an upload: only whoever started it, same rule as completing it (D-0102)\n    gate: 'active',",
    "    gate: 'active',",
    OPS_FILE,
  ],
  ['storage accepts any key text', 'const KEY = /^[a-f0-9]{32}$/;', 'const KEY = /^.+$/;', STORAGE_FILE, UPLOAD_TESTS],
  [
    'body is not stopped at the byte cap',
    "if (bytes > maxBytes) return cb(new StorageError('TOO_LARGE'));",
    '',
    STORAGE_FILE,
    UPLOAD_TESTS,
  ],
  [
    'a stored file can be overwritten',
    'await fsp.link(tmpPath, target);',
    'await fsp.copyFile(tmpPath, target);',
    STORAGE_FILE,
    UPLOAD_TESTS,
  ],
  [
    'quarantined file is readable by other accounts',
    "fs.createWriteStream(tmpPath, { flags: 'wx', mode: 0o600 })",
    "fs.createWriteStream(tmpPath, { flags: 'wx', mode: 0o666 })",
    STORAGE_FILE,
    UPLOAD_TESTS,
  ],
  [
    'picture is stored as received instead of re-encoded',
    'output: data, width: info.width',
    'output: buffer, width: info.width',
    INSPECT_FILE,
    UPLOAD_TESTS,
  ],
  // Not a mutant on purpose: removing the first-bytes check of a picture (`sniffed !== type`) changes nothing a caller can see,
  // because the decoder's own format check (`meta.format !== SHARP_FORMAT[type]`) refuses the same files with the same reason.
  // Two independent checks for one rule is deliberate; each alone is enough, so neither can be a surviving-mutant test.
  ['animated picture accepted', "if ((meta.pages ?? 1) > 1) return fail('NOT_A_VALID_FILE'); // animated", '', INSPECT_FILE, UPLOAD_TESTS],
  ['PDF with a script accepted', "if (PDF_ACTIVE.test(text)) return fail('ACTIVE_CONTENT');", '', INSPECT_FILE, UPLOAD_TESTS],
  [
    'PDF name escapes not decoded before the script check',
    "const text = buffer.toString('latin1').replace(/#([0-9A-Fa-f]{2})/g, (_m, h) => String.fromCharCode(parseInt(h, 16)));",
    "const text = buffer.toString('latin1');",
    INSPECT_FILE,
    UPLOAD_TESTS,
  ],
  ['truncated PDF accepted', "if (!tail.includes('%%EOF')) return fail('NOT_A_VALID_FILE');", '', INSPECT_FILE, UPLOAD_TESTS],
  [
    'CSV with control characters accepted',
    'if (/[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F]/.test(text))',
    'if (false)',
    INSPECT_FILE,
    UPLOAD_TESTS,
  ],
  ['CSV that is not UTF-8 accepted', 'fatal: true', 'fatal: false', INSPECT_FILE, UPLOAD_TESTS],
  ['CSV that is really another known file type accepted', "if (other) return fail('TYPE_MISMATCH');", '', INSPECT_FILE, UPLOAD_TESTS],
  [
    'unknown file type accepted',
    "return fail('TYPE_MISMATCH'); // anything else",
    'return { ok: true, type: declaredType, output: buffer, reencoded: false }; // anything else',
    INSPECT_FILE,
    UPLOAD_TESTS,
  ],
  [
    'malware answer treated as clean',
    "if (found) return done(resolve, { result: 'INFECTED', signature: found[1].slice(0, 100) });",
    "if (found) return done(resolve, { result: 'CLEAN' });",
    SCANNER_FILE,
    UPLOAD_TESTS,
  ],
  [
    'unknown scanner answer treated as clean',
    "return done(reject, new ScannerUnavailableError('SCANNER_BAD_ANSWER'));\n        });",
    "return done(resolve, { result: 'CLEAN' });\n        });",
    SCANNER_FILE,
    UPLOAD_TESTS,
  ],
  [
    'scanner outage publishes the file',
    'scan = await scanner.scan(buffer);',
    "scan = await scanner.scan(buffer).catch(() => ({ result: 'NOT_SCANNED' }));",
    ASSET_SERVICE_FILE,
    UPLOAD_TESTS,
  ],
  ['infected file published', "if (scan.result === 'INFECTED') {", 'if (false) {', ASSET_SERVICE_FILE, UPLOAD_TESTS],
  ['upload token not checked for the bytes', 'if (!tokenOk(asset, token)) throw badToken();', '', ASSET_SERVICE_FILE, UPLOAD_TESTS],
  [
    'upload token not checked for complete',
    'if (!tokenOk(asset, body.uploadToken)) throw badToken();',
    '',
    ASSET_SERVICE_FILE,
    UPLOAD_TESTS,
  ],
  ['any upload token accepted', 'constantTimeEqual(sha256Hex(token), asset.tokenHash)', 'true', ASSET_SERVICE_FILE, UPLOAD_TESTS],
  [
    'declared Content-Type of the bytes not compared',
    'if (mediaType !== asset.declaredType)',
    'if (false)',
    ASSET_SERVICE_FILE,
    UPLOAD_TESTS,
  ],
  ['too-large Content-Length read anyway', 'if (contentLength > asset.maxBytes) {', 'if (false) {', ASSET_SERVICE_FILE, UPLOAD_TESTS],
  [
    'Content-Length that differs from the declared size accepted',
    'if (contentLength !== asset.declaredSize) {',
    'if (false) {',
    ASSET_SERVICE_FILE,
    UPLOAD_TESTS,
  ],
  [
    'received size that differs from the declared size accepted',
    'if (stored.bytes !== asset.declaredSize) {',
    'if (false) {',
    ASSET_SERVICE_FILE,
    UPLOAD_TESTS,
  ],
  [
    'byte cap not passed to storage',
    'storage.receive(stream, { maxBytes: asset.maxBytes })',
    'storage.receive(stream, { maxBytes: Infinity })',
    ASSET_SERVICE_FILE,
    UPLOAD_TESTS,
  ],
  [
    'bytes can be sent again after they were received',
    "if (asset.status !== 'PENDING_UPLOAD')\n        throw new ApiError(409, 'UPLOAD_ALREADY_RECEIVED'",
    "if (false)\n        throw new ApiError(409, 'UPLOAD_ALREADY_RECEIVED'",
    ASSET_SERVICE_FILE,
    UPLOAD_TESTS,
  ],
  ['expired upload address still accepts bytes', 'if (asset.expiresAt <= now) throw gone();', '', ASSET_SERVICE_FILE, UPLOAD_TESTS],
  [
    'checksum not compared',
    'if (String(body.checksumSha256).toLowerCase() !== claimed.receivedSha256) {',
    'if (false) {',
    ASSET_SERVICE_FILE,
    UPLOAD_TESTS,
  ],
  [
    'two complete calls can both claim the same upload',
    "{ _id: asset._id, $or: [{ status: 'UPLOADED' }, { status: 'SCANNING', scanLockUntil: { $lte: now } }] },",
    '{ _id: asset._id },',
    ASSET_SERVICE_FILE,
    UPLOAD_TESTS,
  ],
  [
    'rejected upload keeps its bytes',
    "if (key) await storage.remove('quarantine', key).catch(() => {});",
    '',
    ASSET_SERVICE_FILE,
    UPLOAD_TESTS,
  ],
  [
    'file name extension may disagree with the file type',
    'if (!TYPE_EXTENSIONS[type].includes(name.extension)) return',
    'if (false) return',
    UPLOAD_POLICY_FILE,
    UPLOAD_POLICY_TESTS,
  ],
  ['file type allow-list ignored', 'if (!rules.types.includes(type)) return', 'if (false) return', UPLOAD_POLICY_FILE, UPLOAD_POLICY_TESTS],
  [
    'declared size not checked against the cap',
    'if (sizeBytes > maxBytes) return',
    'if (false) return',
    UPLOAD_POLICY_FILE,
    UPLOAD_POLICY_TESTS,
  ],
  ['path characters kept in file names', '.replace(/[\\\\/:*?"<>|', '.replace(/[:*?"<>|', UPLOAD_POLICY_FILE, UPLOAD_POLICY_TESTS],
  ['control and direction characters kept in file names', '[\\p{C}\\p{Zl}\\p{Zp}]', '[]', UPLOAD_POLICY_FILE, UPLOAD_POLICY_TESTS],
  ['leading dots kept in file names', ".replace(/^[.\\s_]+/, '')", ".replace(/^[\\s_]+/, '')", UPLOAD_POLICY_FILE, UPLOAD_POLICY_TESTS],
  ['size cap setting may exceed the ceiling', 'n < 1024 || n > UPLOAD_CEILING_BYTES', 'n < 1024', UPLOAD_POLICY_FILE, UPLOAD_POLICY_TESTS],
  [
    'picture pixel limit removed',
    'export const MAX_IMAGE_PIXELS = 40_000_000;',
    'export const MAX_IMAGE_PIXELS = 4_000_000_000;',
    UPLOAD_POLICY_FILE,
    UPLOAD_POLICY_TESTS,
  ],
  [
    'abandoned uploads are not closed',
    "const stuck = { status: { $in: ['UPLOADED', 'SCANNING'] }, updatedAt: { $lt: cutoff } };",
    'const stuck = { status: { $in: [] }, updatedAt: { $lt: cutoff } };',
    JOBS_FILE,
    UPLOAD_TESTS,
  ],
  [
    'clean-up leaves bytes of closed uploads',
    "if (before.quarantineKey) await storage.remove('quarantine', before.quarantineKey);",
    '',
    JOBS_FILE,
    UPLOAD_TESTS,
  ],
  ['wrong body media type accepted', 'if (!rule.mediaTypes.length || !req.is(rule.mediaTypes))', 'if (false)', ROUTER_FILE, ROUTER_TESTS],
];

const files = [...new Set([FILE, ...MUTANTS.map((m) => m[3]).filter(Boolean)])];
const originals = Object.fromEntries(files.map((f) => [f, fs.readFileSync(f, 'utf8')]));
let survived = 0;
const rows = [];
try {
  for (const [name, from, to, file = FILE, tests = TESTS] of MUTANTS) {
    const original = originals[file];
    if (!original.includes(from)) throw new Error(`mutation target not found (${file} changed?): ${name}`);
    fs.writeFileSync(file, original.replace(from, to));
    // A mutant that makes a test hang (not fail) is also caught: the run is stopped after two minutes.
    const r = spawnSync(process.execPath, ['--test', ...tests], { encoding: 'utf8', timeout: 120_000, killSignal: 'SIGKILL' });
    fs.writeFileSync(file, original);
    const killed = r.status !== 0;
    if (!killed) survived++;
    rows.push(`${killed ? 'KILLED  ' : 'SURVIVED'}  ${name}`);
  }
} finally {
  for (const f of files) fs.writeFileSync(f, originals[f]);
}
console.log(rows.join('\n'));
console.log(`\n${MUTANTS.length - survived}/${MUTANTS.length} mutants killed, ${survived} survived`);
const clean = spawnSync(process.execPath, ['--test', ...TESTS, ...PUBLIC_TESTS, ...UNIQ_TESTS, ...AUTH_TESTS, ...ROUTER_TESTS], {
  encoding: 'utf8',
});
console.log(`unmutated sources: tests ${clean.status === 0 ? 'pass' : 'FAIL'}`);
process.exit(survived === 0 && clean.status === 0 ? 0 : 1);
