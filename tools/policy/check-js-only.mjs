import fs from 'node:fs';
import path from 'node:path';
const SKIP = new Set(['node_modules', '.git', 'evidence']);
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
      if (/\.(ts|tsx|mts|cts)$/.test(e.name)) errs.push(`TypeScript file: ${p}`);
      if (/^tsconfig.*\.json$/.test(e.name)) errs.push(`tsconfig: ${p}`);
      if (e.name === 'package.json') {
        const j = JSON.parse(fs.readFileSync(p, 'utf8'));
        for (const sec of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'])
          for (const k of Object.keys(j[sec] || {})) if (BAD_DEPS.test(k)) errs.push(`TypeScript dependency ${k} in ${p}`);
      }
    }
  })(root);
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
