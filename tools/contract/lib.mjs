import fs from 'node:fs';
import { parse } from 'yaml';

export const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];
export const CSV_HEADER = [
  'method',
  'path',
  'operationId',
  'tag',
  'summary',
  'requestSchema',
  'successResponseSchema',
  'auth',
  'eligibleRoles',
];

export function loadYaml(p) {
  return parse(fs.readFileSync(p, 'utf8'));
}

export function listOperations(doc) {
  const ops = [];
  for (const [p, item] of Object.entries(doc.paths || {})) {
    for (const k of Object.keys(item)) {
      if (!METHODS.includes(k)) continue;
      ops.push({ method: k, path: p, op: item[k], item });
    }
  }
  return ops;
}

function ser(v, lvl) {
  const pad = '  '.repeat(lvl),
    pad1 = '  '.repeat(lvl + 1);
  if (v instanceof Map) {
    if (v.size === 0) return '{}';
    return '{\n' + [...v].map(([k, x]) => `${pad1}${JSON.stringify(String(k))}: ${ser(x, lvl + 1)}`).join(',\n') + '\n' + pad + '}';
  }
  if (Array.isArray(v)) {
    if (v.length === 0) return '[]';
    return '[\n' + v.map((x) => pad1 + ser(x, lvl + 1)).join(',\n') + '\n' + pad + ']';
  }
  return JSON.stringify(v === undefined ? null : v);
}
export function buildJson(yamlText) {
  return ser(parse(yamlText, { mapAsMap: true }), 0);
}

export function authLabel(op, doc) {
  const sec = op.security ?? doc.security ?? [];
  if (!sec.length) return 'Public / one-time token';
  const names = sec.flatMap((s) => Object.keys(s));
  if (names.includes('bearerAuth')) return 'Bearer token';
  if (names.includes('adminSession')) return 'Admin session cookie';
  if (names.includes('handoffSession')) return 'Hand-off session token';
  return names.join(' | ');
}

const refName = (r) => (r && r.$ref ? r.$ref.split('/').pop() : '');
function reqSchema(op) {
  const c = op.requestBody?.content;
  if (!c) return '';
  const first = Object.values(c)[0];
  return refName(first?.schema);
}
function okSchema(op) {
  for (const [code, r] of Object.entries(op.responses || {})) {
    if (/^2/.test(code)) {
      const c = r.content;
      if (c) return refName(Object.values(c)[0]?.schema);
      return '';
    }
  }
  return '';
}
const cell = (s) => {
  s = String(s ?? '');
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

export function buildCsv(doc) {
  const rows = [CSV_HEADER.join(',')];
  for (const { method, path, op } of listOperations(doc)) {
    rows.push(
      [
        method.toUpperCase(),
        path,
        op.operationId,
        (op.tags || [])[0] || '',
        op.summary || '',
        reqSchema(op),
        okSchema(op),
        authLabel(op, doc),
        (op['x-required-roles'] || []).join(','),
      ]
        .map(cell)
        .join(','),
    );
  }
  return '﻿' + rows.join('\r\n') + '\r\n';
}

export function structuralChecks(doc) {
  const errors = [],
    ops = listOperations(doc),
    seen = new Set();
  for (const { method, path, op, item } of ops) {
    if (!op.operationId) errors.push(`missing operationId: ${method} ${path}`);
    else if (seen.has(op.operationId)) errors.push(`duplicate operationId: ${op.operationId}`);
    else seen.add(op.operationId);
    const declared = new Set([...(item.parameters || []), ...(op.parameters || [])].filter((p) => p.in === 'path').map((p) => p.name));
    for (const m of path.matchAll(/\{([^}]+)\}/g))
      if (!declared.has(m[1])) errors.push(`undeclared path param {${m[1]}}: ${method} ${path}`);
  }
  const targets = new Set();
  (function walk(n) {
    if (Array.isArray(n)) return n.forEach(walk);
    if (n && typeof n === 'object') {
      for (const [k, v] of Object.entries(n)) {
        if (k === '$ref' && typeof v === 'string') {
          targets.add(v);
          if (!v.startsWith('#/')) {
            errors.push(`non-local $ref: ${v}`);
            continue;
          }
          let cur = doc;
          for (const seg of v.slice(2).split('/')) cur = cur?.[seg.replace(/~1/g, '/').replace(/~0/g, '~')];
          if (cur === undefined) errors.push(`unresolved $ref: ${v}`);
        } else walk(v);
      }
    }
  })(doc);
  return {
    errors,
    counts: {
      paths: Object.keys(doc.paths || {}).length,
      operations: ops.length,
      schemas: Object.keys(doc.components?.schemas || {}).length,
      refs: targets.size,
    },
  };
}
