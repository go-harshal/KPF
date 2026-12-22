// Every regular expression written in the shipped code is checked for catastrophic backtracking (ReDoS, PRD 21.2).
// Fails on a vulnerable pattern, and on one the checker could not decide, so nothing is passed over silently.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'espree';
import { check } from 'recheck';

const ROOTS = ['apps/api/src', 'apps/web/app', 'apps/web/components', 'apps/web/lib', 'apps/mobile/src', 'packages/shared/src'];
// Reviewed: slow only as the square of the length, on input that is short by rule or written by this code, so it cannot be used
// to stall the server. A new pattern, or a changed one, is not on the list and fails the check until it has been reviewed.
const REVIEWED = new Map([
  [String.raw`/^[^\s@]+@[^\s@]+\.[^\s@]+$/`, 'forms on the person’s own device, and the API environment file'],
  [String.raw`/\{([^}]+)\}/g`, 'route templates from our own contract'],
  [String.raw`/\{[^}]+\}/g`, 'route templates from our own contract'],
  [String.raw`/([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g`, 'log text is cut to 500 characters first'],
  [String.raw`/0+$/`, 'decimals made by the code, or quantities already held to 12 + 6 digits'],
  [String.raw`/\0+$/`, 'the reply of our own virus scanner'],
  [String.raw`/\.?0+$/`, 'numbers on the person’s own device'],
  [String.raw`/\/+$/`, 'the API address from the app’s own configuration'],
  [String.raw`/[0-9!@#$%^&*]+$/`, 'passwords, which the contract limits in length'],
  [String.raw`/=+$/`, 'our own base32 secrets'],
  [String.raw`/[\s._]+$/`, 'file names, at most 255 characters by the contract'],
]);

const files = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? files(full) : /\.(js|jsx|mjs)$/.test(e.name) ? [full] : [];
  });

function* literals(node) {
  if (Array.isArray(node)) for (const n of node) yield* literals(n);
  else if (node && typeof node === 'object') {
    if (node.type === 'Literal' && node.regex) yield node;
    for (const value of Object.values(node)) if (value && typeof value === 'object') yield* literals(value);
  }
}

const found = new Map();
let count = 0;
for (const file of ROOTS.flatMap(files)) {
  const tree = parse(readFileSync(file, 'utf8'), { ecmaVersion: 'latest', sourceType: 'module', ecmaFeatures: { jsx: true }, loc: true });
  for (const n of literals(tree)) {
    count += 1;
    const key = `/${n.regex.pattern}/${n.regex.flags}`;
    if (!found.has(key)) found.set(key, { ...n.regex, at: [] });
    found.get(key).at.push(`${file}:${n.loc.start.line}`);
  }
}

const bad = [];
for (const [key, { pattern, flags, at }] of found) {
  const result = await check(pattern, flags, { timeout: 30000 });
  if (result.status !== 'safe' && !REVIEWED.has(key))
    bad.push(`${key}  [${at.join(', ')}]: ${result.status} ${result.complexity?.type ?? result.error?.kind ?? ''}`);
}
const stale = [...REVIEWED.keys()].filter((k) => !found.has(k));
console.log(`${count} regular expressions, ${found.size} distinct, ${REVIEWED.size - stale.length} reviewed, ${bad.length} not cleared`);
for (const k of stale) console.log(`no longer in the code, remove from the reviewed list: ${k}`);
if (bad.length > 0) {
  console.error(bad.join('\n'));
  process.exit(1);
}
