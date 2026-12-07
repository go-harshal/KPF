import fs from 'node:fs';
import { buildJson, buildCsv, loadYaml } from './lib.mjs';
import { YAML_PATH, JSON_PATH, INDEX_PATH } from './config.mjs';
const write = process.argv.includes('--write');
const text = fs.readFileSync(YAML_PATH, 'utf8');
const json = buildJson(text),
  csv = buildCsv(loadYaml(YAML_PATH));
if (write) {
  fs.writeFileSync(JSON_PATH, json);
  fs.writeFileSync(INDEX_PATH, csv);
  console.log('written', JSON_PATH, INDEX_PATH);
} else console.log(`dry-run: json ${json.length} bytes, csv ${csv.length} bytes (use --write to regenerate)`);
