// Sends deliberately malformed requests to every contract operation, signed in as the scan's Super Admin: odd identifiers, odd query
// values, and each body field replaced in turn. ZAP does not try values such as "constructor" in place of a name from a list, which is
// how a server error was found here (D-0332). Run by dast.sh inside the API container; api-log-check.mjs fails on any 500 it causes.
import { randomInt, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

const root = process.env.DAST_ROOT ?? '/app';
const spec = JSON.parse(readFileSync(`${root}/03_api_contract/KPF_OpenAPI_3.1.1_Complete_Contract_v1.1.json`, 'utf8'));
const base = 'http://127.0.0.1:3000/api/v1';
const token = process.env.TOKEN; // without it the requests are a stranger's
const only = new RegExp(process.env.ONLY ?? '^/');

const ref = (x) =>
  x?.$ref
    ? ref(
        x.$ref
          .slice(2)
          .split('/')
          .reduce((o, k) => o[k], spec),
      )
    : x;
const LONG = 'a'.repeat(3000);
const ID = '000000000000000000000000';
const ODD = ['', 'x', null, true, -1, 0, 1e308, Number.MAX_SAFE_INTEGER + 2, [], {}, [null], [{}], { $gt: '' }, LONG, '\u0000'].concat([
  '__proto__',
  'constructor',
  'toString',
  '2026-13-45',
  ID,
  ['x', 'x'],
]);
const IDS = [ID, 'x', '%00', '__proto__', 'constructor', 'a'.repeat(300), '1'];
const QUERIES = ['', 'x', '-1', '1e308', '%00', '2026-13-45', LONG, ID, 'constructor', '__proto__'];

/** A value of roughly the right shape, so that the request gets past the first check and the odd field is the only thing wrong. */
function plausible(schema, depth = 0) {
  const s = ref(schema) ?? {};
  if (s.allOf) return Object.assign({}, ...s.allOf.map((part) => plausible(part, depth)));
  if (s.oneOf || s.anyOf) return plausible((s.oneOf ?? s.anyOf)[0], depth);
  if (s.enum) return s.enum[0];
  if (s.const !== undefined) return s.const;
  const type = Array.isArray(s.type) ? s.type[0] : s.type;
  if (type === 'object' || s.properties) {
    return depth > 4 ? {} : Object.fromEntries(Object.entries(s.properties ?? {}).map(([k, v]) => [k, plausible(v, depth + 1)]));
  }
  if (type === 'array') return depth > 4 ? [] : [plausible(s.items, depth + 1)];
  if (type === 'integer' || type === 'number') return 1;
  if (type === 'boolean') return true;
  if (s.format === 'date') return '2026-12-23';
  if (s.format === 'date-time') return '2026-12-23T00:00:00Z';
  if (s.format === 'email') return 'a@b.in';
  return 'abcdefgh1234';
}

let sent = 0;
async function send(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
      'if-match': '"1"',
      // sent straight to the API, which trusts one proxy hop: a new address each time, so that the per-address limits do not stop
      // the request before it reaches the code being tried
      'x-forwarded-for': `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`,
    },
    body,
  });
  await res.arrayBuffer();
  sent += 1;
}

for (const [path, item] of Object.entries(spec.paths)) {
  if (!only.test(path)) continue;
  if (token && (path.startsWith('/auth/') || path.startsWith('/me/sessions'))) continue; // would end the session in use
  for (const [verb, operation] of Object.entries(item)) {
    if (!['get', 'post', 'put', 'patch', 'delete'].includes(verb)) continue;
    const method = verb.toUpperCase();
    const urls = IDS.map((id) => base + path.replace(/\{[^}]+\}/g, id));
    const url = urls[0];
    for (const u of path.includes('{') ? urls : [url]) await send(method, u, method === 'GET' ? undefined : '{}');
    if (method === 'GET') {
      const params = [...(item.parameters ?? []), ...(operation.parameters ?? [])].map(ref);
      for (const name of new Set([...params.filter((p) => p.in === 'query').map((p) => p.name), 'limit', 'cursor', 'q'])) {
        for (const value of QUERIES) await send(method, `${url}?${name}=${value}`);
        await send(method, `${url}?${name}=1&${name}=2`);
        await send(method, `${url}?${name}[a]=1`);
      }
      continue;
    }
    for (const raw of ['null', '[]', '"x"', '1', '{', 'true']) await send(method, url, raw);
    const schema = operation.requestBody && ref(operation.requestBody).content?.['application/json']?.schema;
    if (!schema) continue;
    const good = plausible(schema);
    await send(method, url, JSON.stringify(good));
    for (const [key, value] of Object.entries(good)) {
      for (const odd of ODD) await send(method, url, JSON.stringify({ ...good, [key]: odd }));
      const inner = Array.isArray(value) ? value[0] : value;
      if (!inner || typeof inner !== 'object') continue;
      for (const name of Object.keys(inner)) {
        for (const odd of ODD) {
          const changed = { ...inner, [name]: odd };
          await send(method, url, JSON.stringify({ ...good, [key]: Array.isArray(value) ? [changed] : changed }));
        }
      }
    }
  }
}
console.log(`malformed requests sent: ${sent}`);
