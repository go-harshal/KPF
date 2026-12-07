import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { structuralChecks, buildCsv } from '../contract/lib.mjs';
import { check } from '../policy/check-test-matrix.mjs';
import { scan } from '../policy/check-js-only.mjs';

const H = 'test_id,requirement_id,module,scenario,expected_result,test_type,status,evidence_path\n';
const base = () => ({
  openapi: '3.1.1',
  paths: { '/a/{id}': { get: { operationId: 'x', parameters: [{ name: 'id', in: 'path' }], responses: { 200: { description: 'ok' } } } } },
  components: { schemas: { S: {} } },
});

test('structure: clean doc passes', () => assert.deepEqual(structuralChecks(base()).errors, []));
test('structure: detects duplicate operationId, undeclared param, unresolved ref', () => {
  const d = base();
  d.paths['/b/{k}'] = {
    get: { operationId: 'x', responses: { 200: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Nope' } } } } } },
  };
  const e = structuralChecks(d).errors.join('|');
  assert.match(e, /duplicate operationId/);
  assert.match(e, /undeclared path param/);
  assert.match(e, /unresolved \$ref/);
});
test('csv: BOM + CRLF + quoting', () => {
  const c = buildCsv(base());
  assert.ok(c.startsWith('﻿method,'));
  assert.ok(c.endsWith('\r\n'));
});
test('matrix gate: PASS needs evidence; duplicate and bad status caught', () => {
  const r = check(H + 'A,r,m,s,e,t,PASS,\nA,r,m,s,e,t,MAYBE,\n');
  const e = r.errs.join('|');
  assert.match(e, /PASS without evidence/);
  assert.match(e, /duplicate test_id/);
  assert.match(e, /invalid status/);
});
test('matrix gate: missing evidence file caught, existing accepted', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kpf-'));
  assert.match(check(H + 'A,r,m,s,e,t,PASS,evidence/x.txt\n', d).errs.join(), /missing/);
  fs.mkdirSync(path.join(d, 'evidence'));
  fs.writeFileSync(path.join(d, 'evidence/x.txt'), 'ok');
  assert.deepEqual(check(H + 'A,r,m,s,e,t,PASS,evidence/x.txt\n', d).errs, []);
});
test('js-only: flags .ts, tsconfig and TS deps', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kpf-'));
  fs.writeFileSync(path.join(d, 'a.ts'), '');
  fs.writeFileSync(path.join(d, 'tsconfig.json'), '{}');
  fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ devDependencies: { typescript: '1', '@types/node': '1' } }));
  assert.equal(scan(d).length, 4);
});
test('js-only: ignores generated .next output but flags a tracked TS file inside it', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'kpf-'));
  fs.mkdirSync(path.join(d, '.next/types'), { recursive: true });
  fs.writeFileSync(path.join(d, '.next/types/validator.ts'), '');
  assert.deepEqual(scan(d), []);
  execFileSync('git', ['init', '-q'], { cwd: d });
  execFileSync('git', ['add', '-f', '.next/types/validator.ts'], { cwd: d });
  assert.match(scan(d).join(), /Tracked TypeScript file: \.next\/types\/validator\.ts/);
});
