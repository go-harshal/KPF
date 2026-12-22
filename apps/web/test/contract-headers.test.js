// Every change the portal sends to an operation whose contract requires Idempotency-Key or If-Match must send that header.
// Calls whose path is a variable are not seen by this scan; the end-to-end journey covers the screens that build paths that way.
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const contract = JSON.parse(
  await readFile(new URL('../../../03_api_contract/KPF_OpenAPI_3.1.1_Complete_Contract_v1.1.json', import.meta.url), 'utf8'),
);
const HEADERS = { IdempotencyKey: 'idempotencyKey', IfMatch: 'ifMatch' };
const CREATE_WITHOUT_VERSION = new Set(['POST /admin/inventory/adjustments', 'POST /admin/inventory/stock-counts']);

const operations = [];
for (const [path, item] of Object.entries(contract.paths))
  for (const [method, op] of Object.entries(item)) {
    const needs = (op.parameters ?? [])
      .map((p) => p.$ref?.split('/').pop())
      .filter((n) => HEADERS[n] && contract.components.parameters[n].required);
    if (needs.length > 0)
      operations.push({ method: method.toUpperCase(), path, needs, match: new RegExp(`^${path.replace(/\{[^}]+\}/g, '[^/]+')}$`) });
  }

/** The text of the call that starts at `from`, up to its closing bracket. */
function callText(source, from) {
  let depth = 0;
  for (let i = source.indexOf('(', from); i < source.length; i += 1) {
    if (source[i] === '(') depth += 1;
    if (source[i] === ')') depth -= 1;
    if (depth === 0) return source.slice(from, i + 1);
  }
  return source.slice(from);
}

/** [{ method, path, text }] for every apiSend(...) and public call(...) with a literal path. */
function calls(source) {
  const out = [];
  for (const m of source.matchAll(/\b(apiSend|call)\(/g)) {
    const text = callText(source, m.index);
    const literal =
      m[1] === 'apiSend'
        ? /^apiSend\(\s*'([A-Z]+)',\s*(['`])(\/[^'`]*)\2/.exec(text)
        : /^call\(\s*(['`])\/bff\/(handoff\/[^'`]*)\1/.exec(text);
    if (!literal) continue;
    const path = m[1] === 'apiSend' ? literal[3] : `/${literal[2]}`;
    const method = m[1] === 'apiSend' ? literal[1] : (/method:\s*'([A-Z]+)'/.exec(text)?.[1] ?? 'POST');
    out.push({ method, path: path.replace(/\$\{[^}]*\}/g, 'x').split('?')[0], text });
  }
  return out;
}

test('every portal change sends the headers its contract operation requires', async () => {
  const dir = new URL('components/', root);
  const missing = [];
  let checked = 0;
  for (const name of await readdir(dir)) {
    if (!name.endsWith('.js')) continue;
    for (const c of calls(await readFile(new URL(name, dir), 'utf8'))) {
      const op = operations.find((o) => o.method === c.method && o.match.test(c.path));
      if (!op) continue;
      checked += 1;
      for (const need of op.needs) {
        // The contract asks for If-Match on two requests that create a new record. There is no version to send and the API does not
        // read the header there (D-0241).
        if (need === 'IfMatch' && CREATE_WITHOUT_VERSION.has(`${c.method} ${op.path}`)) continue;
        if (!c.text.includes(HEADERS[need])) missing.push(`${name}: ${c.method} ${c.path} without ${need}`);
      }
    }
  }
  assert.ok(checked > 10, `the scan found only ${checked} calls`);
  assert.deepEqual(missing, []);
});
