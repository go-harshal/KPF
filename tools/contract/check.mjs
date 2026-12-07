import fs from 'node:fs';
import { buildJson, buildCsv, loadYaml, structuralChecks } from './lib.mjs';
import { YAML_PATH, JSON_PATH, INDEX_PATH } from './config.mjs';
const doc = loadYaml(YAML_PATH);
const { errors, counts } = structuralChecks(doc);
const same = (p, s) => fs.readFileSync(p, 'utf8') === s;
if (!same(JSON_PATH, buildJson(fs.readFileSync(YAML_PATH, 'utf8'))))
  errors.push('JSON mirror is not byte-identical to YAML-generated output');
if (!same(INDEX_PATH, buildCsv(doc))) errors.push('CSV index is not byte-identical to YAML-generated output');
const ext = ['x-permission-action', 'x-record-scope', 'x-field-policy', 'x-idempotency-required', 'x-audit-event'];
const ops = Object.values(doc.paths).flatMap((i) =>
  Object.entries(i)
    .filter(([k]) => ['get', 'put', 'post', 'delete', 'patch', 'options', 'head', 'trace'].includes(k))
    .map(([, o]) => o),
);
console.log(`paths=${counts.paths} operations=${counts.operations} schemas=${counts.schemas} refs=${counts.refs}`);
console.log('x- extension counts: ' + ext.map((e) => `${e}=${ops.filter((o) => e in o).length}/${ops.length}`).join(' '));
if (errors.length) {
  errors.forEach((e) => console.error('FAIL: ' + e));
  process.exit(1);
}
console.log('PASS: structure ok; JSON mirror and CSV index byte-identical to YAML');
