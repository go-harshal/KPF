import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
// .next is Next.js build output (git-ignored). Next 16 writes helper .ts files into .next/types even for JS-only apps.
// They are never committed, so they are skipped in the walk; tracked files are checked separately below via git.
const SKIP = new Set(['node_modules', '.git', 'evidence', '.next']);
const TS_FILE = /\.(ts|tsx|mts|cts)$/;
const BAD_DEPS = /^(typescript|ts-node|tsx|ts-jest|tsup|@swc\/core|@types\/.+)$/;
export function scan(root) {
  const errs = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (SKIP.has(e.name)) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) {
        walk(p);
        continue;
      }
      if (TS_FILE.test(e.name)) errs.push(`TypeScript file: ${p}`);
      if (/^tsconfig.*\.json$/.test(e.name)) errs.push(`tsconfig: ${p}`);
      if (e.name === 'package.json') {
        const j = JSON.parse(fs.readFileSync(p, 'utf8'));
        for (const sec of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'])
          for (const k of Object.keys(j[sec] || {})) if (BAD_DEPS.test(k)) errs.push(`TypeScript dependency ${k} in ${p}`);
      }
    }
  })(root);
  // Belt and braces: a TypeScript file must never be tracked by git, even inside a skipped directory (e.g. force-added).
  try {
    const tracked = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n');
    for (const f of tracked)
      if (TS_FILE.test(f) && !errs.some((e) => e.endsWith(path.join(root, f)))) errs.push(`Tracked TypeScript file: ${f}`);
  } catch {
    // not a git checkout (or git unavailable): the directory walk above is the only check
  }
  return errs;
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const errs = scan(process.argv[2] || '.');
  if (errs.length) {
    errs.forEach((e) => console.error('FAIL: ' + e));
    process.exit(1);
  }
  console.log('PASS: no TypeScript files, configs or dependencies');
}
